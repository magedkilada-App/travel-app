/* Expenses (who paid / split / balances / settle up) and the currency converter.
   One exchange-rate source for both: open.er-api.com (Exchange Rate API, free, attribution required). */
'use strict';
const Money = (() => {
  // Country (ISO 3166 alpha-2) → currency, for defaulting the converter to the destination's money
  const CC_CUR = { EG: 'EGP', US: 'USD', GB: 'GBP', IE: 'EUR', FR: 'EUR', DE: 'EUR', IT: 'EUR', ES: 'EUR', PT: 'EUR', NL: 'EUR', BE: 'EUR', AT: 'EUR', GR: 'EUR', FI: 'EUR', LU: 'EUR', MT: 'EUR', CY: 'EUR', SK: 'EUR', SI: 'EUR', EE: 'EUR', LV: 'EUR', LT: 'EUR', HR: 'EUR', MC: 'EUR', VA: 'EUR', SM: 'EUR', ME: 'EUR',
    AE: 'AED', SA: 'SAR', QA: 'QAR', KW: 'KWD', BH: 'BHD', OM: 'OMR', JO: 'JOD', LB: 'LBP', TR: 'TRY', CH: 'CHF', LI: 'CHF', JP: 'JPY', CN: 'CNY', HK: 'HKD', IN: 'INR', CA: 'CAD', AU: 'AUD', NZ: 'NZD', TH: 'THB', MA: 'MAD', TN: 'TND', GE: 'GEL',
    SE: 'SEK', NO: 'NOK', DK: 'DKK', IS: 'ISK', CZ: 'CZK', HU: 'HUF', PL: 'PLN', RO: 'RON', BG: 'BGN', RS: 'RSD', AL: 'ALL', SG: 'SGD', MY: 'MYR', ID: 'IDR', KR: 'KRW', ZA: 'ZAR', MX: 'MXN', BR: 'BRL', AR: 'ARS', CL: 'CLP', PE: 'PEN', CO: 'COP',
    KE: 'KES', TZ: 'TZS', NG: 'NGN', GH: 'GHS', ET: 'ETB', SD: 'SDG', LK: 'LKR', MV: 'MVR', VN: 'VND', PH: 'PHP', PK: 'PKR', IL: 'ILS', AZ: 'AZN', AM: 'AMD', UZ: 'UZS', KZ: 'KZT', RU: 'RUB', UA: 'UAH' };
  let rates = null;   // { rates: {USD:1,...}, date, next, fetched }

  async function loadRates(force) {
    rates = rates || await DB.meta('rates') || null;
    const fresh = rates && Date.now() - rates.fetched < 6 * 3600e3;
    if ((fresh && !force) || !navigator.onLine) return rates;
    try {
      const r = await fetch('https://open.er-api.com/v6/latest/USD', { cache: 'no-store' });
      const j = await r.json();
      if (j.result === 'success') {
        rates = { rates: j.rates, date: j.time_last_update_unix * 1000, next: j.time_next_update_unix * 1000, fetched: Date.now() };
        await DB.meta('rates', rates);
        const s = route().sec;
        if ((s === 'expenses' || s === 'currency') && !$('.sheet-bg') && !document.activeElement?.closest?.('.conv')) render();
      }
    } catch { /* offline: keep the cached rates */ }
    return rates;
  }
  function convert(amount, from, to) {
    if (from === to) return amount;
    if (!rates || !rates.rates[from] || !rates.rates[to]) return null;
    return amount / rates.rates[from] * rates.rates[to];
  }
  const knownCurrencies = () => [...new Set([...CURRENCIES, ...(rates ? Object.keys(rates.rates).sort() : [])])];
  const stale = () => !rates || Date.now() - (rates.date || rates.fetched) > 48 * 3600e3;
  function ratesLine() {
    if (!rates) return `<p class="hint">No exchange rates on this device yet — they download the first time you are online.</p>`;
    const when = new Date(rates.date || rates.fetched).toLocaleString(I18N.locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    return `<p class="hint">${stale() ? '⚠️ ' : ''}Indicative mid-market rates as of ${esc(when)}${stale() ? ' — may be out of date; they refresh when you are online' : ''}. Banks, cards and exchange offices use their own rates and fees. <a href="https://www.exchangerate-api.com" target="_blank" rel="noopener">Rates By Exchange Rate API</a>.</p>`;
  }

  function localCurrency(t) {
    if (!t) return '';
    const d = t.data, now = todayISO();
    const dest = destOn(d, inTrip(d, now) ? now : d.start || now) || d.destinations[0];
    if (dest?.cc && CC_CUR[dest.cc]) return CC_CUR[dest.cc];
    const ex = d.expenses.filter((e) => e.currency !== settings.home);
    return ex.length ? ex[ex.length - 1].currency : '';
  }
  function bareAmount(t) { const m = /(?:^|\s)(\d+(?:[.,]\d{1,2})?)(?![\d%:.,])/.exec(t); return m ? parseFloat(m[1].replace(',', '.')) : null; }
  function guessCat(t) {
    t = String(t || '').toLowerCase();
    if (/taxi|uber|careem|bus|metro|train|fuel|gas|petrol|parking|toll|flight|ferry/.test(t)) return 'transport';
    if (/hotel|airbnb|hostel|room/.test(t)) return 'lodging';
    if (/lunch|dinner|breakfast|coffee|cafe|restaurant|food|drink|water|snack|gelato/.test(t)) return 'food';
    if (/museum|tour|ticket|entry|show|park/.test(t)) return 'activities';
    if (/shop|gift|souvenir|clothes|mall/.test(t)) return 'shopping';
    return 'other';
  }
  const catOf = (c) => EXP_CATS.find((x) => x[0] === c) || EXP_CATS[5];

  // ------------------------------------------------------------ balances
  // Each expense with a payer: payer paid it all; the people it was for owe their share.
  // All in the home currency at today's cached rates (the same rates as the converter).
  function balances(t) {
    const home = settings.home, members = tripMembers(t.id);
    const ids = members.map((m) => m.user_id);
    const paid = {}, share = {};
    let skipped = 0, noPayer = 0;
    const add = (o, k, v) => { o[k] = (o[k] || 0) + v; };
    for (const e of t.data.expenses) {
      if (!e.payer) { noPayer++; continue; }
      const total = convert(+e.amount || 0, e.currency, home);
      if (total == null) { skipped++; continue; }
      add(paid, e.payer, total);
      const among = e.split?.among?.length ? e.split.among : ids.length ? ids : [e.payer];
      if (e.split?.mode === 'custom' && e.split.shares) {
        let sum = 0;
        for (const [u, v] of Object.entries(e.split.shares)) { const c = convert(+v || 0, e.currency, home) || 0; add(share, u, c); sum += c; }
        if (Math.abs(sum - total) > 0.01) add(share, e.payer, total - sum);   // any remainder stays with the payer
      } else among.forEach((u) => add(share, u, total / among.length));
    }
    const net = {};
    for (const u of new Set([...ids, ...Object.keys(paid), ...Object.keys(share)])) net[u] = (paid[u] || 0) - (share[u] || 0);
    for (const s of t.data.settlements) { const v = convert(+s.amount || 0, s.currency || home, home) || 0; net[s.from] = (net[s.from] || 0) + v; net[s.to] = (net[s.to] || 0) - v; }
    // fewest transfers: repeatedly match the largest debtor with the largest creditor
    const debt = Object.entries(net).filter(([, v]) => v < -0.005).map(([u, v]) => [u, -v]).sort((a, b) => b[1] - a[1]);
    const cred = Object.entries(net).filter(([, v]) => v > 0.005).sort((a, b) => b[1] - a[1]);
    const transfers = [];
    while (debt.length && cred.length) {
      const d = debt[0], c = cred[0], v = Math.min(d[1], c[1]);
      if (v >= 0.01) transfers.push({ from: d[0], to: c[0], amount: Math.round(v * 100) / 100 });
      d[1] -= v; c[1] -= v;
      if (d[1] < 0.005) debt.shift(); if (c[1] < 0.005) cred.shift();
      debt.sort((a, b) => b[1] - a[1]); cred.sort((a, b) => b[1] - a[1]);
    }
    return { paid, share, net, transfers, skipped, noPayer };
  }
  const nameOf = (t, u) => { const m = tripMembers(t.id).find((x) => x.user_id === u); return m ? memberName(m) + (u === Sync.state.userId ? ' (me)' : '') : 'Former member'; };

  // ------------------------------------------------------------ Expenses view
  VIEWS.expenses = (t) => {
    const ex = [...t.data.expenses].sort((a, b) => (b.date || '').localeCompare(a.date || '') || 0);
    const home = settings.home, perCur = {}, perCat = {};
    let total = 0, unknown = false;
    ex.forEach((e) => { perCur[e.currency] = (perCur[e.currency] || 0) + (+e.amount || 0); });
    ex.forEach((e) => { const v = convert(+e.amount || 0, e.currency, home); if (v == null) unknown = true; else { total += v; perCat[e.cat || 'other'] = (perCat[e.cat || 'other'] || 0) + v; } });
    const max = Math.max(1, ...Object.values(perCat));
    const multi = Object.keys(perCur).some((c) => c !== home);
    const group = tripMembers(t.id).length > 1;
    const byDay = {};
    ex.forEach((e) => { (byDay[e.date || ''] = byDay[e.date || ''] || []).push(e); });
    return `<div class="group" style="padding:14px 16px">
        <div class="sub">Total spent${multi ? ' (approx.)' : ''}</div><div class="total">${fmtMoney(total, home)}</div>
        ${multi ? `<div class="small muted">${Object.entries(perCur).map(([c, v]) => fmtMoney(v, c)).join(' · ')}</div>` : ''}
        ${unknown ? '<div class="small" style="color:var(--orange)">Some amounts could not be converted yet — exchange rates download when online.</div>' : ''}
        ${Object.keys(perCat).length ? `<div style="margin-top:10px">${Object.entries(perCat).sort((a, b) => b[1] - a[1]).map(([c, v]) => `<div class="bar-row"><span class="l"><span>${catOf(c)[1]}</span><span>${catOf(c)[2]}</span></span><span class="b"><i style="width:${100 * v / max}%"></i></span><span class="v">${fmtMoney(v, home)}</span></div>`).join('')}</div>` : ''}
      </div>
      ${group ? balancesCard(t) : ''}
      ${Object.keys(byDay).sort().reverse().map((day) => `<h2 class="section">${day ? esc(fmtDay(day)) : 'No date'}</h2><div class="group">${byDay[day].map((e) => expenseRow(t, e, group)).join('')}</div>`).join('')}
      <div class="group" style="margin-top:12px"><button class="row add" data-act="add-expense" data-id="${t.id}">＋ Add expense</button>
        ${ex.length ? `<button class="row add" data-act="reuse-expense" data-id="${t.id}">↻ Add again from an earlier expense</button>` : ''}</div>
      ${ratesLine()}
      <p class="hint">Totals are in your home currency (${esc(home)}) — change it in Settings. This is a tally only; no money is moved.</p>`;
  };
  function expenseRow(t, e, group) {
    const home = settings.home, conv = e.currency !== home ? convert(+e.amount, e.currency, home) : null;
    const who = group && e.payer ? `${nameOf(t, e.payer)} paid${e.split?.among?.length && e.split.among.length < tripMembers(t.id).length ? ` · for ${e.split.among.map((u) => nameOf(t, u).replace(' (me)', '')).join(', ')}` : ''}` : e.by ? `added by ${e.by}` : '';
    return `<button class="row" data-act="edit-expense" data-id="${t.id}" data-item="${e.id}">
      <span class="lead">${catOf(e.cat)[1]}</span><div class="grow"><div class="title">${esc(e.text || catOf(e.cat)[2])}</div>${who ? `<div class="meta">${esc(who)}</div>` : ''}</div>
      <div style="text-align:right"><div class="amt">${fmtMoney(e.amount, e.currency)}</div>${conv != null ? `<div class="meta">≈ ${fmtMoney(conv, home)}</div>` : ''}</div></button>`;
  }
  function balancesCard(t) {
    const b = balances(t), home = settings.home;
    const people = Object.keys(b.net).filter((u) => (b.paid[u] || 0) + (b.share[u] || 0) > 0.004);
    if (!people.length) return `<p class="hint">Pick who paid on an expense to see who owes whom.</p>`;
    return `<h2 class="section">Balances</h2><div class="group">
      ${people.map((u) => `<div class="row" style="cursor:default"><div class="grow"><div class="title">${esc(nameOf(t, u))}</div><div class="meta">paid ${fmtMoney(b.paid[u] || 0, home)} · share ${fmtMoney(b.share[u] || 0, home)}</div></div>
        <div class="amt" style="color:${b.net[u] > 0.005 ? 'var(--green)' : b.net[u] < -0.005 ? 'var(--red)' : 'var(--label2)'}">${b.net[u] > 0.005 ? 'gets back ' : b.net[u] < -0.005 ? 'owes ' : ''}${fmtMoney(Math.abs(b.net[u]), home)}</div></div>`).join('')}
      </div>
      <h2 class="section">To settle up</h2><div class="group">
      ${b.transfers.length ? b.transfers.map((x) => `<div class="row" style="cursor:default"><div class="grow"><div class="title">${esc(nameOf(t, x.from))} → ${esc(nameOf(t, x.to))}</div><div class="meta">${fmtMoney(x.amount, home)}</div></div>
        <button class="copy-btn" data-act="settle" data-id="${t.id}" data-from="${x.from}" data-to="${x.to}" data-amount="${x.amount}">Mark settled</button></div>`).join('')
        : '<div class="row" style="cursor:default"><div class="grow muted">✓ Everyone is square.</div></div>'}
      ${t.data.settlements.length ? `<button class="row center small" data-act="settlements" data-id="${t.id}">${t.data.settlements.length} settled payment${t.data.settlements.length === 1 ? '' : 's'} · view or undo</button>` : ''}
      </div>
      ${b.skipped ? `<p class="hint">${b.skipped} expense${b.skipped === 1 ? ' is' : 's are'} left out until exchange rates download.</p>` : ''}
      ${b.noPayer ? `<p class="hint">${b.noPayer} expense${b.noPayer === 1 ? ' has' : 's have'} no payer and ${b.noPayer === 1 ? 'is' : 'are'} only in the total.</p>` : ''}`;
  }

  function expenseForm(tripId, item, prefill) {
    const t = getTrip(tripId);
    const members = tripMembers(tripId);
    const group = members.length > 1;
    const lastCur = t.data.expenses.length ? t.data.expenses[t.data.expenses.length - 1].currency : localCurrency(t) || settings.home;
    const e = structuredClone(item || Object.assign({ amount: '', currency: lastCur, cat: 'food', date: defaultDate(t.data) || t.data.start || todayISO(), text: '', payer: group ? Sync.state.userId : '', split: null }, prefill || {}));
    const ids = members.map((m) => m.user_id);
    let among = e.split?.among?.length ? [...e.split.among] : [...ids];
    let mode = e.split?.mode || 'equal';
    const shares = { ...(e.split?.shares || {}) };
    const curs = [...new Set([e.currency, settings.home, ...knownCurrencies()])];
    const splitHTML = () => `<div class="chips" id="among">${members.map((m) => `<button type="button" class="chip ${among.includes(m.user_id) ? 'on' : ''}" data-u="${m.user_id}">${esc(memberName(m))}</button>`).join('')}</div>
      <div class="seg" style="margin:4px 0 8px"><a href="javascript:void 0" data-mode="equal" class="${mode === 'equal' ? 'on' : ''}">Split equally</a><a href="javascript:void 0" data-mode="custom" class="${mode === 'custom' ? 'on' : ''}">Custom amounts</a></div>
      ${mode === 'custom' ? `<div class="group">${members.filter((m) => among.includes(m.user_id)).map((m) => fld(esc(memberName(m)), `<input data-share="${m.user_id}" type="number" inputmode="decimal" step="0.01" min="0" value="${esc(shares[m.user_id] ?? '')}" placeholder="0.00">`)).join('')}</div><p class="hint" id="share-sum"></p>` : ''}`;
    sheet({
      title: item ? 'Edit expense' : 'New expense',
      body: `<div class="group">${fld('Amount', inp('amount', e.amount, 'type="number" inputmode="decimal" step="0.01" min="0" placeholder="0.00" autofocus required'))}
        ${fld('Currency', sel('currency', curs.map((c) => [c, c]), e.currency))}
        ${fld('What for', inp('text', e.text, 'placeholder="e.g. Taxi to hotel"'))}
        ${fld('Category', sel('cat', EXP_CATS.map(([k, i, l]) => [k, `${i} ${l}`]), e.cat || 'other'))}
        ${fld('Date', inp('date', e.date, 'type="date"'))}</div>
        <p class="hint" id="conv-hint"></p>
        ${group ? `<h2 class="section">Who paid</h2><div class="group">${fld('Paid by', sel('payer', [['', 'Nobody in particular'], ...members.map((m) => [m.user_id, memberName(m) + (m.user_id === Sync.state.userId ? ' (me)' : '')])], e.payer || ''))}</div>
          <h2 class="section">For whom</h2><div id="split">${splitHTML()}</div>` : ''}
        ${item?.by ? `<p class="hint">Added by ${esc(item.by)}</p>` : ''}`,
      onOpen(form) {
        const hint = () => {
          const a = parseFloat(String(form.elements.amount.value).replace(',', '.')), c = form.elements.currency.value;
          const v = a >= 0 && c !== settings.home ? convert(a, c, settings.home) : null;
          $('#conv-hint', form).textContent = v != null ? `≈ ${fmtMoney(v, settings.home)} at today’s indicative rate` : '';
          const s = $('#share-sum', form);
          if (s) { const sum = Object.entries(shares).filter(([u]) => among.includes(u)).reduce((x, [, y]) => x + (+y || 0), 0); s.textContent = a >= 0 ? `Shares add up to ${sum.toFixed(2)} of ${a.toFixed(2)}${Math.abs(sum - a) > 0.01 ? ' — the rest stays with the payer' : ' ✓'}` : ''; }
        };
        form.addEventListener('input', (ev) => { if (ev.target.dataset.share) shares[ev.target.dataset.share] = ev.target.value; hint(); });
        form.addEventListener('change', hint);
        hint();
        const box = $('#split', form);
        box?.addEventListener('click', (ev) => {
          const c = ev.target.closest('[data-u]'), m = ev.target.closest('[data-mode]');
          if (c) { const u = c.dataset.u; among = among.includes(u) ? among.filter((x) => x !== u) : [...among, u]; }
          else if (m) { ev.preventDefault(); mode = m.dataset.mode; }
          else return;
          box.innerHTML = splitHTML(); hint();
        });
      },
      async onSave(v) {
        const amt = parseFloat(String(v.amount).replace(',', '.'));
        if (!(amt >= 0)) { toast('Enter an amount'); return false; }
        if (group && v.payer && !among.length) { toast('Pick at least one person it was for'); return false; }
        const it = { id: item?.id || uid(), amount: amt, currency: v.currency, cat: v.cat, date: v.date, text: v.text.trim(), by: item?.by || (isShared(tripId) ? myName() : '') };
        if (group) {
          it.payer = v.payer || '';
          const everyone = among.length === ids.length && ids.every((u) => among.includes(u));
          it.split = it.payer ? { mode, among: everyone && mode === 'equal' ? [] : among, shares: mode === 'custom' ? Object.fromEntries(among.map((u) => [u, +shares[u] || 0])) : undefined } : null;
        } else { if (e.payer) it.payer = e.payer; if (e.split) it.split = e.split; }
        if (prefill?.fromShopping) it.fromShopping = prefill.fromShopping;
        if (prefill?.fromItem) it.fromItem = prefill.fromItem;
        await updateTrip(tripId, (d) => {
          if (item) d.expenses = d.expenses.map((x) => x.id === item.id ? it : x); else d.expenses.push(it);
          if (prefill?.fromShopping) { const s = d.shopping.find((x) => x.id === prefill.fromShopping); if (s) s.expenseId = it.id; }
          if (prefill?.fromItem) { const s = d[prefill.fromItem.sec]?.find((x) => x.id === prefill.fromItem.id); if (s) s.expenseId = it.id; }
        });
        render();
      },
      onDelete: item ? async () => { await updateTrip(tripId, (d) => { d.expenses = d.expenses.filter((x) => x.id !== item.id); [...SEC_KEYS, 'shopping'].forEach((k) => d[k].forEach((s) => { if (s.expenseId === item.id) delete s.expenseId; })); }); render(); } : null,
    });
  }
  function reusePicker(tripId) {
    const t = getTrip(tripId);
    const seen = new Set();
    const list = [...t.data.expenses].reverse().filter((e) => { const k = (e.text || '') + e.amount + e.currency; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 40);
    sheet({
      title: 'Add again',
      body: `<div class="group">${list.map((e) => `<button type="button" class="row" data-reuse="${e.id}"><span class="lead">${catOf(e.cat)[1]}</span><div class="grow"><div class="title">${esc(e.text || catOf(e.cat)[2])}</div><div class="meta">${esc(fmtDay(e.date))}</div></div><span class="amt">${fmtMoney(e.amount, e.currency)}</span></button>`).join('')}</div><p class="hint">Opens a copy dated today for you to check and save.</p>`,
      onOpen(form, close) {
        form.addEventListener('click', (ev) => {
          const b = ev.target.closest('[data-reuse]'); if (!b) return;
          const e = t.data.expenses.find((x) => x.id === b.dataset.reuse);
          close();
          expenseForm(tripId, null, { amount: e.amount, currency: e.currency, cat: e.cat, text: e.text, payer: e.payer || (tripMembers(tripId).length > 1 ? Sync.state.userId : ''), split: e.split || null, date: defaultDate(t.data) || todayISO() });
        });
      },
    });
  }
  function quickExpense(tripId, text) {
    const t = getTrip(tripId);
    const m = Parse.money(text);
    const amount = m ? m.amount : bareAmount(text);
    const label = text.replace(/(E£|\$|€|£|¥)\s?\d[\d,]*(\.\d+)?/, '').replace(/\d[\d,]*(\.\d+)?\s?([A-Za-z]{3}|LE)?\b/, '').replace(/\s{2,}/g, ' ').trim();
    expenseForm(tripId, null, { amount: amount ?? '', currency: m?.currency || localCurrency(t) || settings.home, cat: guessCat(text), text: label || text, date: Parse.dates(text)[0]?.iso || defaultDate(t.data) || todayISO() });
  }
  function fromShopping(tripId, itemId) {
    const t = getTrip(tripId), s = t.data.shopping.find((x) => x.id === itemId);
    if (!s) return;
    const group = tripMembers(tripId).length > 1;
    expenseForm(tripId, null, { amount: s.price || '', currency: s.currency || localCurrency(t) || settings.home, cat: 'shopping', text: s.text + (s.forWhom ? ` (for ${s.forWhom})` : ''), date: todayISO(), payer: group ? (s.buyer || Sync.state.userId) : '', fromShopping: s.id });
  }
  function settlementsSheet(tripId) {
    const t = getTrip(tripId);
    sheet({
      title: 'Settled payments',
      body: `<div class="group">${t.data.settlements.map((s) => `<div class="row"><div class="grow"><div class="title">${esc(nameOf(t, s.from))} → ${esc(nameOf(t, s.to))}</div><div class="meta">${fmtMoney(s.amount, s.currency || settings.home)} · ${esc(fmtDay(s.date))}${s.by ? ' · marked by ' + esc(s.by) : ''}</div></div><button type="button" class="copy-btn" style="color:var(--red)" data-undo="${s.id}">Undo</button></div>`).join('')}</div>`,
      onOpen(form, close) {
        form.addEventListener('click', async (ev) => {
          const b = ev.target.closest('[data-undo]'); if (!b) return;
          await updateTrip(tripId, (d) => { d.settlements = d.settlements.filter((x) => x.id !== b.dataset.undo); });
          close(); render();
        });
      },
    });
  }

  // ------------------------------------------------------------ Currency converter
  const convState = (t) => {
    settings.conv = settings.conv || {};
    const s = settings.conv[t.id] || {};
    return { amt: s.amt ?? 100, from: s.from || localCurrency(t) || (settings.home === 'EUR' ? 'USD' : 'EUR'), to: s.to || settings.home };
  };
  VIEWS.currency = (t) => {
    const s = convState(t), curs = knownCurrencies();
    const opts = (v) => curs.map((c) => `<option ${c === v ? 'selected' : ''}>${c}</option>`).join('');
    return `<div class="conv">
      <div class="group">
        <div class="field"><input id="cv-amt" type="number" inputmode="decimal" step="any" min="0" value="${esc(s.amt)}" style="text-align:left;font-size:28px;font-weight:600" aria-label="Amount"><select id="cv-from" aria-label="From currency">${opts(s.from)}</select></div>
        <div class="field" style="justify-content:center;min-height:40px"><button class="copy-btn" id="cv-swap" aria-label="Swap currencies">⇅ Swap</button></div>
        <div class="field"><div id="cv-out" class="grow" style="font-size:28px;font-weight:700;font-variant-numeric:tabular-nums"></div><select id="cv-to" aria-label="To currency">${opts(s.to)}</select></div>
      </div>
      <div class="chips">${[1, 10, 50, 100, 500, 1000].map((n) => `<button class="chip" data-q="${n}">${n}</button>`).join('')}</div>
      <div class="group" id="cv-table" style="margin-top:8px"></div>
    </div>
    ${ratesLine()}
    <div class="toolbar"><button class="btn" data-act="refresh-rates">Refresh rates</button></div>
    <p class="hint">Starts with this trip’s local currency and your home currency (${esc(settings.home)}). Uses the same rates as Expenses.</p>`;
  };
  AFTER.currency = (t) => {
    const amt = $('#cv-amt'), from = $('#cv-from'), to = $('#cv-to'), out = $('#cv-out'), table = $('#cv-table');
    const paint = () => {
      const a = parseFloat(amt.value) || 0;
      const v = convert(a, from.value, to.value);
      out.textContent = v == null ? '—' : fmtMoney(v, to.value);
      const unit = convert(1, from.value, to.value), back = convert(1, to.value, from.value);
      table.innerHTML = v == null ? '<div class="row muted small" style="cursor:default">No rate for this pair yet.</div>'
        : `<div class="row" style="cursor:default"><div class="grow small muted">1 ${from.value} = ${unit.toFixed(unit < 0.1 ? 5 : 3)} ${to.value}</div><div class="small muted">1 ${to.value} = ${back.toFixed(back < 0.1 ? 5 : 3)} ${from.value}</div></div>
          ${[5, 20, 200, 2000].map((n) => `<div class="row" style="cursor:default;min-height:40px"><div class="grow">${fmtMoney(n, from.value)}</div><div class="amt">${fmtMoney(convert(n, from.value, to.value), to.value)}</div></div>`).join('')}`;
      settings.conv = settings.conv || {}; settings.conv[t.id] = { amt: amt.value, from: from.value, to: to.value }; saveSettings();
    };
    amt.addEventListener('input', paint); from.addEventListener('change', paint); to.addEventListener('change', paint);
    $('#cv-swap').addEventListener('click', () => { const f = from.value; from.value = to.value; to.value = f; paint(); });
    $$('.conv [data-q]').forEach((b) => b.addEventListener('click', () => { amt.value = b.dataset.q; paint(); }));
    paint();
  };

  Object.assign(ACTIONS, {
    'add-expense': (el) => expenseForm(el.dataset.id),
    'edit-expense': (el) => expenseForm(el.dataset.id, getTrip(el.dataset.id).data.expenses.find((x) => x.id === el.dataset.item)),
    'reuse-expense': (el) => reusePicker(el.dataset.id),
    settle: async (el) => {
      const t = getTrip(el.dataset.id), { from, to, amount } = el.dataset;
      if (!confirm(`Mark that ${nameOf(t, from)} paid ${nameOf(t, to)} ${fmtMoney(+amount, settings.home)}? This only updates the tally.`)) return;
      await updateTrip(t.id, (d) => d.settlements.push({ id: uid(), from, to, amount: +amount, currency: settings.home, date: todayISO(), by: myName() }));
      render(); toast('Marked as settled');
    },
    settlements: (el) => settlementsSheet(el.dataset.id),
    'refresh-rates': async () => { toast('Getting rates…'); await loadRates(true); render(); },
  });

  function totalLine(t) {
    const ex = t.data.expenses; if (!ex.length) return '';
    const cur = new Set(ex.map((e) => e.currency));
    if (cur.size === 1) return 'Total ' + fmtMoney(ex.reduce((a, e) => a + (+e.amount || 0), 0), [...cur][0]);
    let sum = 0; for (const e of ex) { const v = convert(+e.amount || 0, e.currency, settings.home); if (v == null) return plural(ex.length, 'expense'); sum += v; }
    return 'Total ≈ ' + fmtMoney(sum, settings.home);
  }
  function rateLine(t) {
    const from = convState(t).from, to = convState(t).to, v = convert(1, from, to);
    return v == null ? `${from} → ${to}` : `1 ${from} = ${v.toFixed(v < 0.1 ? 4 : 2)} ${to}`;
  }
  return { totalLine, rateLine, loadRates, convert, localCurrency, bareAmount, guessCat, quickExpense, fromShopping, expenseForm, ccCurrency: (cc) => CC_CUR[cc] || '' };
})();
