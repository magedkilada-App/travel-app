// Text understanding without any AI or network: date parsing, quick-add
// guessing and Apple Notes import. Everything here is a best guess shown to
// the user as a preview before it is saved.
const Parse = (() => {
  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const MON_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
  const pad = (n) => String(n).padStart(2, '0');
  const iso = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
  const monIdx = (s) => MONTHS.indexOf(s.slice(0, 3).toLowerCase()) + 1;
  const valid = (y, m, d) => { const t = new Date(y, m - 1, d); return t.getFullYear() === y && t.getMonth() === m - 1 && t.getDate() === d; };

  // Year omitted → the next time that date comes round (or within the last 60 days).
  let ctxYear = null; // set while importing a note that names its year
  function guessYear(m, d, ref = new Date()) {
    if (ctxYear) return ctxYear;
    const y = ref.getFullYear();
    const cand = new Date(y, m - 1, d);
    return (ref - cand) / 864e5 > 60 ? y + 1 : y;
  }
  function fullYear(y) { y = Number(y); return y < 100 ? 2000 + y : y; }

  // Returns [{iso, index}] for every date found in the text, in order.
  function dates(text) {
    const out = [];
    const push = (y, m, d, index) => { if (valid(y, m, d)) out.push({ iso: iso(y, m, d), index }); };
    let m;
    const s = String(text);
    // 2026-05-12
    const r1 = /\b(20\d\d)-(\d{1,2})-(\d{1,2})\b/g;
    while ((m = r1.exec(s))) push(+m[1], +m[2], +m[3], m.index);
    // 12–18 May 2026  |  12 May 2026  |  12 May
    const r2 = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?(?:\\s*(?:-|–|—|to)\\s*(\\d{1,2})(?:st|nd|rd|th)?)?\\s+(?:of\\s+)?${MON_RE}\\.?,?(?:\\s+(\\d{4}))?\\b`, 'gi');
    while ((m = r2.exec(s))) {
      const mo = monIdx(m[3]);
      const y = m[4] ? +m[4] : guessYear(mo, +m[1]);
      push(y, mo, +m[1], m.index);
      if (m[2]) push(y, mo, +m[2], m.index + 1);
    }
    // May 12, 2026  |  May 12–18  |  May 12
    const r3 = new RegExp(`\\b${MON_RE}\\.?\\s+(\\d{1,2})(?![:.]\\d)(?:st|nd|rd|th)?(?:\\s*(?:-|–|—|to)\\s*(\\d{1,2})(?:st|nd|rd|th)?)?,?(?:\\s+(\\d{4}))?\\b`, 'gi');
    while ((m = r3.exec(s))) {
      const mo = monIdx(m[1]);
      const y = m[4] ? +m[4] : guessYear(mo, +m[2]);
      push(y, mo, +m[2], m.index);
      if (m[3]) push(y, mo, +m[3], m.index + 1);
    }
    // 12/05/2026 or 12.05.26 — read as day/month (Egyptian / European order)
    const r4 = /\b(\d{1,2})[/.](\d{1,2})[/.](\d{2,4})\b/g;
    while ((m = r4.exec(s))) push(fullYear(m[3]), +m[2], +m[1], m.index);
    // de-duplicate overlapping matches at the same spot
    const seen = new Set();
    return out.sort((a, b) => a.index - b.index).filter((d) => { const k = d.iso + '@' + Math.floor(d.index / 3); if (seen.has(k)) return false; seen.add(k); return true; });
  }

  function time(text) {
    let m = /(?<![\d/.])([01]?\d|2[0-3])[:.h]([0-5]\d)(?![./]\d)\s*(am|pm)?\b/i.exec(text);
    let h, min, ap;
    if (m) { h = +m[1]; min = +m[2]; ap = (m[3] || '').toLowerCase(); }
    else {
      m = /\b(1[0-2]|0?[1-9])\s*(am|pm)\b/i.exec(text);
      if (!m) return '';
      h = +m[1]; min = 0; ap = m[2].toLowerCase();
    }
    if (ap === 'pm' && h < 12) h += 12;
    if (ap === 'am' && h === 12) h = 0;
    return `${pad(h)}:${pad(min)}`;
  }

  const CUR_SYM = { '$': 'USD', '€': 'EUR', '£': 'GBP', 'E£': 'EGP', 'LE': 'EGP', '¥': 'JPY' };
  const CODES = 'USD|EUR|GBP|EGP|AED|SAR|QAR|KWD|TRY|CHF|JPY|CAD|AUD|THB|MAD|JOD';
  function money(text) {
    let m = new RegExp(`(E£|\\$|€|£|¥)\\s?(\\d[\\d,]*(?:\\.\\d+)?)`).exec(text);
    if (m) return { amount: parseFloat(m[2].replace(/,/g, '')), currency: CUR_SYM[m[1]] };
    m = new RegExp(`(\\d[\\d,]*(?:\\.\\d+)?)\\s?(${CODES}|LE|egp|usd|eur|gbp|aed|sar|try|€|\\$|£)\\b`, 'i').exec(text + ' ');
    if (m) { const c = m[2].toUpperCase(); return { amount: parseFloat(m[1].replace(/,/g, '')), currency: CUR_SYM[c] || CUR_SYM[m[2]] || c }; }
    m = new RegExp(`\\b(${CODES})\\s?(\\d[\\d,]*(?:\\.\\d+)?)`, 'i').exec(text);
    if (m) return { amount: parseFloat(m[2].replace(/,/g, '')), currency: m[1].toUpperCase() };
    return null;
  }

  const DAY_RE = /^(day\s*\d+\b|(mon|tues?|wed(nes)?|thu(rs)?|fri|sat(ur)?|sun)(day)?\b)/i;
  const BOOKING_RE = /\b(flight|flt|airline|boarding|hotel|airbnb|hostel|resort|booking|reservation|reserved|conf(?:irmation)?|pnr|record locator|ticket|train|rail|car rental|rental car|hertz|avis|sixt|ferry|cruise|check-?in)\b/i;
  const FLIGHT_NO_RE = /\b([A-Z]{2}|[A-Z]\d|\d[A-Z])\s?(\d{2,4})\b/;
  function confCode(text) {
    let m = /\b(?:conf(?:irmation)?|booking|reservation|pnr|record locator|ref(?:erence)?|code)\s*(?:no\.?|number|#|code)?\s*[:#-]?\s*([A-Z0-9]{5,12})\b/i.exec(text);
    if (m && /\d|^[A-Z]{6}$/.test(m[1].toUpperCase())) return m[1].toUpperCase();
    if (m && m[1].length === 6) return m[1].toUpperCase();
    m = /\b([A-Z0-9]{6})\b/.exec(text);
    // an unlabelled 6-character code only counts if it doesn't look like a flight number (TK7880, MS0045)
    if (m && /[A-Z]/.test(m[1]) && /\d/.test(m[1]) && !/^([A-Z]{2}|[A-Z]\d|\d[A-Z])\d{2,4}$/.test(m[1])) return m[1];
    return '';
  }
  function bookingType(text) {
    const t = text.toLowerCase();
    if (/hotel|airbnb|hostel|resort|check-?in|room|stay/.test(t)) return 'hotel';
    if (/taxi|uber|careem|\bcab\b|transfer/.test(t)) return 'taxi';
    if (/flight|flt|airline|boarding|airport/.test(t) || FLIGHT_NO_RE.test(text) && /\b(to|from|→|-)\b/.test(t)) return 'flight';
    if (/train|rail/.test(t)) return 'train';
    if (/car rental|rental car|hertz|avis|sixt|europcar/.test(t)) return 'car';
    if (/\bbus\b|coach/.test(t)) return 'bus';
    if (/ferry|cruise|boat/.test(t)) return 'ferry';
    if (/tour|ticket|museum|show|concert|restaurant|dinner|table/.test(t)) return 'activity';
    return 'other';
  }
  function booking(text) {
    const d = dates(text)[0];
    const conf = confCode(text);
    let title = text;
    if (conf) title = title.replace(new RegExp(`\\b(?:conf(?:irmation)?|booking|reservation|pnr|record locator|ref(?:erence)?|code)?\\s*(?:no\\.?|number|#|code)?\\s*[:#-]?\\s*${conf}\\b`, 'i'), '');
    title = title.replace(/\s+/g, ' ').replace(/[\s,;:–-]+$/, '').trim() || text.trim();
    return { type: bookingType(text), title, conf, date: d ? d.iso : '', time: time(text), place: '', details: '', link: (text.match(/https?:\/\/\S+/) || [''])[0] };
  }

  const TRANSPORT_RE = /\b(flights?|flt|airline|boarding|airport|trains?|rail|taxi|uber|careem|cab|transfer|ferry|boat|bus|coach|car rental|rental car|hertz|avis|sixt|europcar|metro|tram)\b/i;
  const HOUSING_RE = /\b(hotel|airbnb|hostel|resort|apartment|villa|guest ?house|check-?in|check-?out|accommodation|stay(ing)? at)\b/i;
  const FOOD_RE = /\b(restaurant|dinner|lunch|breakfast|brunch|caf[eé]|coffee|bistro|trattoria|osteria|pizzeria|gelato|bakery|table for|food|eat)\b/i;
  const TODO_RE = /^(to ?do|call|email|book|renew|print|check|remember to|need to)\b/i;
  const PACK_RE = /^(pack|bring|don'?t forget( to)? (pack|bring))\b/i;
  const SHOP_RE = /^(buy|get a gift|souvenir|gift for)\b|\b(souvenirs?|gifts? for)\b/i;

  // Quick-add: which section does this line most likely belong to?
  // → transport | housing | activities | food | todo | expense | note
  function guess(text) {
    const t = text.trim();
    if (!t) return 'note';
    if (PACK_RE.test(t)) return 'packing';
    if (SHOP_RE.test(t)) return 'shopping';
    if (TODO_RE.test(t)) return 'todo';
    const hasConf = !!confCode(t) && /\b(conf|pnr|booking|ref|reservation)/i.test(t);
    if (money(t) && !hasConf) return 'expense';
    if (TRANSPORT_RE.test(t)) return 'transport';
    if (HOUSING_RE.test(t)) return 'housing';
    if (FOOD_RE.test(t)) return 'food';
    if (BOOKING_RE.test(t) || hasConf || time(t) || DAY_RE.test(t) || dates(t).length) return 'activities';
    return 'note';
  }
  // Which section a booking/plan line belongs to (used when folding old data in)
  function section(text, type) {
    if (type === 'hotel') return 'housing';
    if (['flight', 'train', 'car', 'ferry', 'taxi', 'bus'].includes(type)) return 'transport';
    if (FOOD_RE.test(text)) return 'food';
    if (HOUSING_RE.test(text)) return 'housing';
    if (TRANSPORT_RE.test(text) && !/\b(tour|museum|ticket)\b/i.test(text)) return 'transport';
    return 'activities';
  }
  function fromTo(text) {
    const m = /(?:^|\s)([A-Z][\p{L}.-]+(?:\s[A-Z][\p{L}.-]+)?)\s*(?:→|->|–|-|\bto\b)\s*([A-Z][\p{L}.-]+(?:\s[A-Z][\p{L}.-]+)?)/u.exec(text);
    return m ? { from: m[1], to: m[2] } : { from: '', to: '' };
  }

  const CHECK_RE = /^\s*(?:[☐☑✓✔✗▢□■◦○●]|\[\s?[xX✓]?\s?\]|-\s\[\s?[xX]?\s?\])\s*/;
  const BULLET_RE = /^\s*(?:[-*•–]|\d+[.)])\s+/;
  // A heading is '# Words', 'Words:' or 'WORDS' — a plain single word is a list item.
  const HEADING_RE = /^\s*(?:#+\s*([A-Za-z][A-Za-z &/]{1,30})|([A-Za-z][A-Za-z &/]{1,30}):|([A-Z][A-Z &/]{2,30}))\s*$/;

  // Apple Notes → trip draft
  function note(text) {
    const y = /\b(20\d\d)\b/.exec(text);
    ctxYear = y ? +y[1] : null;
    try { return noteInner(text); } finally { ctxYear = null; }
  }
  function noteInner(text) {
    const lines = String(text).replace(/\r/g, '').split('\n');
    const first = lines.find((l) => l.trim()) || 'Imported trip';
    const name = first.replace(/^#+\s*/, '').replace(CHECK_RE, '').trim().slice(0, 80);
    const all = dates(text).map((d) => d.iso).sort();
    let start = all[0] || '', end = all[all.length - 1] || '';
    if (start && end && (Date.parse(end) - Date.parse(start)) / 864e5 > 60) end = all.find((x) => (Date.parse(x) - Date.parse(start)) / 864e5 <= 60 && x > start) || start;
    const out = { name, destination: '', start, end, plan: [], bookings: [], packing: [], expenses: [] };
    let section = '', dayCtx = '';
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i];
      if (raw === first && i === lines.indexOf(first)) continue;
      const line = raw.trim();
      if (!line) { if (section === 'packing') section = ''; continue; }
      const h = HEADING_RE.exec(line);
      if (h && !CHECK_RE.test(line) && !BULLET_RE.test(line)) {
        const w = (h[1] || h[2] || h[3]).toLowerCase();
        section = /pack|bring|luggage|checklist|to ?buy/.test(w) ? 'packing'
          : /flight|hotel|booking|reservation|transport|stay/.test(w) ? 'bookings'
          : /itinerary|plan|schedule|program/.test(w) ? 'plan'
          : /budget|expense|cost|spent/.test(w) ? 'expenses' : '';
        continue;
      }
      const clean = line.replace(CHECK_RE, '').replace(BULLET_RE, '').trim();
      if (!clean) continue;
      const isCheck = CHECK_RE.test(line);
      const done = /[☑✓✔■]|\[[xX✓]\]/.test(line.slice(0, 6));
      const lineDates = dates(clean);
      const dayHeader = DAY_RE.test(clean) || (lineDates.length && lineDates[0].index < 3 && clean.length < 40 && !BOOKING_RE.test(clean));
      if (dayHeader && !isCheck) {
        if (lineDates.length) dayCtx = lineDates[0].iso;
        else {
          const n = /day\s*(\d+)/i.exec(clean);
          if (n && start) { const d = new Date(start + 'T00:00'); d.setDate(d.getDate() + +n[1] - 1); dayCtx = iso(d.getFullYear(), d.getMonth() + 1, d.getDate()); }
        }
        const rest = clean.replace(/^(day\s*\d+|[a-z]+day)\s*[:\-–,]?\s*/i, '');
        if (rest && rest !== clean && rest.length > 3 && !dates(rest).length) out.plan.push({ date: dayCtx, time: time(rest), text: rest });
        section = 'plan';
        continue;
      }
      if (section === 'packing' || isCheck) { out.packing.push({ text: clean, cat: '', done }); continue; }
      if (section === 'bookings' || BOOKING_RE.test(clean)) { out.bookings.push(booking(clean)); continue; }
      if (section === 'expenses' && money(clean)) { const mo = money(clean); out.expenses.push({ amount: mo.amount, currency: mo.currency, text: clean, date: lineDates[0]?.iso || dayCtx || start }); continue; }
      if (section === 'plan' || dayCtx || time(clean)) { out.plan.push({ date: lineDates[0]?.iso || dayCtx || '', time: time(clean), text: clean }); continue; }
    }
    return out;
  }

  return { dates, time, money, booking, bookingType, confCode, guess, section, fromTo, note, iso };
})();
