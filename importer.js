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
  let ctxYear = null, ctxMonth = 0; // set while importing a note that names its year
  function guessYear(m, d, ref = new Date()) {
    // a New Year trip: "29 Dec 2026 … 2 Jan" means 2 Jan 2027
    if (ctxYear) return ctxYear + (ctxMonth && ctxMonth - m > 6 ? 1 : ctxMonth && m - ctxMonth > 6 ? -1 : 0);
    const y = ref.getFullYear();
    const cand = new Date(y, m - 1, d);
    return (ref - cand) / 864e5 > 60 ? y + 1 : y;
  }
  // Read text that belongs to a known trip: a date without a year is in that trip's year
  function forTrip(start, fn) {
    if (!start) return fn();
    const was = [ctxYear, ctxMonth];
    [ctxYear, ctxMonth] = [+start.slice(0, 4), +start.slice(5, 7)];
    try { return fn(); } finally { [ctxYear, ctxMonth] = was; }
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
    // 12–18 May 2026  |  12 May 2026  |  12 May  |  e-tickets: 25Dec(Fri), 20Aug2026
    const r2 = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?(?:\\s*(?:-|–|—|to)\\s*(\\d{1,2})(?:st|nd|rd|th)?)?(?:\\s+(?:of\\s+)?|(?=[A-Za-z]{3}(?:\\d{4}|\\()))${MON_RE}\\.?,?(?:\\s*(\\d{4}))?(?![a-z])`, 'gi');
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
    // 25DEC26 / 25DEC (airline tickets)
    const r5b = /\b(\d{1,2})(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)(\d{2}|\d{4})?\b/g;
    while ((m = r5b.exec(s))) { const mo = monIdx(m[2]); push(m[3] ? fullYear(m[3]) : guessYear(mo, +m[1]), mo, +m[1], m.index); }
    // de-duplicate overlapping matches at the same spot
    const seen = new Set();
    return out.sort((a, b) => a.index - b.index).filter((d) => { const k = d.iso + '@' + Math.floor(d.index / 3); if (seen.has(k)) return false; seen.add(k); return true; });
  }

  // A number followed by a unit ("9.26 km", "12.50 €", "1.30 hours") is a distance, price or length, not a clock time.
  function time(text) {
    let m = /(?<![\d/.])([01]?\d|2[0-3])[:.h]([0-5]\d)(?![./]\d)(?!\s*(?:(?:kms?|km\/h|mi|miles?|m|metres?|meters?|ft|feet|kg|g|lbs?|hours?|hrs?|mins?|eur|euros?)\b|[%°€$£]))\s*(am|pm)?\b/i.exec(text);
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
  const CODES = 'USD|EUR|GBP|EGP|AED|SAR|QAR|KWD|BHD|OMR|TRY|CHF|JPY|CAD|AUD|NZD|THB|MAD|JOD|HKD|SGD|CNY|INR|KRW|MYR|IDR|TWD|PHP|VND';
  function money(text) {
    let m = new RegExp(`(E£|\\$|€|£|¥)\\s?(\\d[\\d,]*(?:\\.\\d+)?)`).exec(text);
    if (m) return { amount: parseFloat(m[2].replace(/,/g, '')), currency: CUR_SYM[m[1]] };
    m = new RegExp(`(\\d[\\d,]*(?:\\.\\d+)?)\\s?(${CODES}|LE|€|\\$|£)(?![A-Za-z])`, 'i').exec(text + ' ');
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
  // The place's name inside a confirmation email: "… your visit at Tai Woo Seafood Restaurant."
  const VENUE_WORD = '(?:restaurant|seafood|bistro|brasserie|caf[eé]|cafe|steakhouse|trattoria|osteria|izakaya|kitchen|grill|dining|ristorante|tavern|teahouse|dim sum)';
  function venue(text) {
    // whole capitalised names that contain a venue word, e.g. "Tai Woo Seafood Restaurant"
    const re = new RegExp(`((?:[A-Z][\\p{L}&'’-]*[ \\t]+){0,5}[A-Z][\\p{L}&'’-]*)`, 'gu');
    const vw = new RegExp(`\\b${VENUE_WORD}\\b`, 'i');
    const counts = new Map();
    for (const r of String(text).matchAll(re)) {
      let n = r[1].replace(/^(?:Dear|Our|The|At|Welcome to|Thank you for|Your)\s+/, '').trim();
      if (!vw.test(n) || n.split(/\s+/).length < 2 || /^(Seafood|Restaurant|Dining|Kitchen)$/i.test(n)) continue;
      counts.set(n, (counts.get(n) || 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)[0]?.[0] || '';
  }
  function booking(text) {
    const d = dates(text)[0];
    const conf = confCode(text);
    let title = text;
    if (conf) title = title.replace(new RegExp(`\\b(?:conf(?:irmation)?|booking|reservation|pnr|record locator|ref(?:erence)?|code)?\\s*(?:no\\.?|number|#|code)?\\s*[:#-]?\\s*${conf}\\b`, 'i'), '');
    title = title.replace(/\s+/g, ' ').replace(/[\s,;:–-]+$/, '').trim() || text.trim();
    // A pasted email is not a title: use the place's name, else its first short line
    if (title.length > 80) title = venue(text) || (text.split('\n').map((l) => l.trim()).find((l) => l && l.length <= 80 && !/^(dear|hi|hello)\b/i.test(l)) || title).slice(0, 80);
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
  // "Tue 29 Dec 2026: Dragon's Back hike" → "Dragon's Back hike"
  const LEAD_DATE = new RegExp(`^(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\\.?,?\\s+)?(?:20\\d\\d-\\d{1,2}-\\d{1,2}|\\d{1,2}[/.]\\d{1,2}[/.]\\d{2,4}|\\d{1,2}(?:st|nd|rd|th)?(?:\\s*(?:-|–|—|to)\\s*\\d{1,2}(?:st|nd|rd|th)?)?\\s+(?:of\\s+)?${MON_RE}\\.?,?(?:\\s+\\d{4}\\b)?|${MON_RE}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?\\b,?(?:\\s+\\d{4}\\b)?)[\\s:,.()–—-]*`, 'i');
  const afterDate = (l) => { const x = l.replace(LEAD_DATE, '').trim(); return x !== l && /\p{L}{3}/u.test(x) && !/^\(?(mon|tues?|wednes|thurs?|fri|satur|sun)(day)?\)?$/i.test(x) && !dates(x).length ? x : ''; };
  function note(text) {
    const y = /\b(20\d\d)\b/.exec(text), was = [ctxYear, ctxMonth];
    if (!y && ctxYear) return noteInner(text);
    ctxYear = y ? +y[1] : null;
    const near = y && (new RegExp(`\\b${MON_RE}\\b[^\\n]{0,10}$`, 'i').exec(text.slice(0, y.index)) || [])[1], num = y && /^20\d\d-(\d{1,2})-\d/.exec(text.slice(y.index));
    ctxMonth = near ? monIdx(near) : num ? +num[1] : 0;
    try { return noteInner(text); } finally { [ctxYear, ctxMonth] = was; }
  }
  function noteInner(text) {
    const lines = String(text).replace(/\r/g, '').split('\n');
    const first = lines.find((l) => l.trim()) || 'Imported trip';
    const name = first.replace(/^#+\s*/, '').replace(CHECK_RE, '').trim().slice(0, 80);
    const all = dates(text).map((d) => d.iso).sort();
    let start = all[0] || '', end = all[all.length - 1] || '';
    if (start && end && (Date.parse(end) - Date.parse(start)) / 864e5 > 60) end = all.find((x) => (Date.parse(x) - Date.parse(start)) / 864e5 <= 60 && x > start) || start;
    const out = { name, destination: '', start, end, plan: [], bookings: [], packing: [], expenses: [], unsorted: [] };
    let section = '', dayCtx = '';
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i];
      if (raw === first && i === lines.indexOf(first) && !afterDate(raw.trim())) continue;
      const line = raw.trim();
      if (!line) { if (section === 'packing') section = ''; continue; }
      const h = HEADING_RE.exec(line) || /^(flights?|hotels?|bookings?|reservations?|itinerary|plan|schedule|packing(?: list)?|to ?buy|budget|expenses|costs|notes|to ?do)$/i.exec(line) && [line, line];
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
        const what = afterDate(clean);
        if (what) { out.plan.push({ date: dayCtx, time: time(what), text: what }); section = 'plan'; continue; }
        const rest = clean.replace(/^(day\s*\d+|[a-z]+day)\s*[:\-–,]?\s*/i, '');
        if (rest && rest !== clean && rest.length > 3 && !dates(rest).length) out.plan.push({ date: dayCtx, time: time(rest), text: rest });
        section = 'plan';
        continue;
      }
      if (section === 'packing' || isCheck) { out.packing.push({ text: clean, cat: '', done }); continue; }
      if (section === 'bookings' || (BOOKING_RE.test(clean) && section !== 'plan' && (!dayCtx || lineDates.length))) { if (lineDates.length && /\p{L}{3}/u.test(clean.replace(/\b[A-Z0-9]{5,}\b/g, ''))) out.bookings.push(booking(clean)); else out.unsorted.push(clean); continue; }
      if (section === 'expenses' && money(clean)) { const mo = money(clean); out.expenses.push({ amount: mo.amount, currency: mo.currency, text: clean, date: lineDates[0]?.iso || dayCtx || start }); continue; }
      if (section === 'plan' || dayCtx || time(clean)) { out.plan.push({ date: lineDates[0]?.iso || dayCtx || '', time: time(clean), text: clean }); continue; }
      out.unsorted.push(clean);
    }
    return out;
  }

  return { forTrip, MON_RE, dates, time, money, venue, booking, bookingType, confCode, guess, section, fromTo, note, afterDate, iso, HEADING_RE };
})();

// Booking text → structured items. Reads blocks of lines (an e-ticket, a hotel confirmation, an insurance
// certificate…) rather than single lines, so a reference number is attached to its flight or hotel instead of
// becoming an item of its own. Anything not understood is returned in `unsorted`, never guessed into a section.
const Extract = (() => {
  const NOT_IATA = new Set(['USD', 'EUR', 'GBP', 'EGP', 'HKD', 'THB', 'AED', 'SAR', 'TRY', 'JPY', 'CNY', 'SGD', 'PIN', 'PNR', 'AXA', 'THE', 'AND', 'FOR', 'VAT', 'TAX', 'ETA', 'ETD', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN', 'JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC', 'ROP', 'QR', 'NEO']);
  const FLIGHT_RE = /\b([A-Z][A-Z0-9]|[0-9][A-Z])\s?(\d{1,4})\b(?![:.]\d)/g;
  const HOTEL_RE = /\b(hotel|resort|inn|suites?|hostel|m[eé]ridien|marriott|hilton|hyatt|sheraton|westin|intercontinental|novotel|ibis|mandarin oriental|peninsula|four seasons|ritz|kempinski|park lane|autograph collection|airbnb|serviced apartment)\b/i;
  const FOOD_RE = /\b(restaurant|seafood|dining|bistro|caf[eé]|steakhouse|brasserie|trattoria|osteria|izakaya|dim sum)\b/i;
  const CONF_RE = /\b(?:confirmation|conf|booking|reservation|record locator|pnr|reference|ref)\.?\s*(?:number|no\.?|#|code|id|reference|ref)?\s*[:#]?\s*([A-Z0-9][A-Z0-9-]{4,14})\b/i;
  const AIRLINES = { MS: 'EgyptAir', TK: 'Turkish Airlines', TG: 'Thai Airways', EK: 'Emirates', QR: 'Qatar Airways', EY: 'Etihad', CX: 'Cathay Pacific', SQ: 'Singapore Airlines', LH: 'Lufthansa', BA: 'British Airways', AF: 'Air France', KL: 'KLM', SV: 'Saudia', RJ: 'Royal Jordanian', FZ: 'flydubai', G9: 'Air Arabia', NE: 'Nesma', SM: 'Air Cairo', UO: 'HK Express', HX: 'Hong Kong Airlines', FD: 'Thai AirAsia', AK: 'AirAsia', EI: 'Aer Lingus', AZ: 'ITA Airways', OS: 'Austrian', LX: 'Swiss', PC: 'Pegasus', A3: 'Aegean', W6: 'Wizz Air', FR: 'Ryanair', U2: 'easyJet' };
  const CITY = { CAI: 'Cairo', HRG: 'Hurghada', SSH: 'Sharm El Sheikh', LXR: 'Luxor', ASW: 'Aswan', HBE: 'Alexandria', IST: 'Istanbul', SAW: 'Istanbul Sabiha', HKG: 'Hong Kong', BKK: 'Bangkok', DMK: 'Bangkok Don Mueang', HKT: 'Phuket', DXB: 'Dubai', AUH: 'Abu Dhabi', DOH: 'Doha', RUH: 'Riyadh', JED: 'Jeddah', AMM: 'Amman', BEY: 'Beirut', LHR: 'London Heathrow', LGW: 'London Gatwick', CDG: 'Paris', FCO: 'Rome', MXP: 'Milan', FRA: 'Frankfurt', MUC: 'Munich', AMS: 'Amsterdam', ZRH: 'Zurich', VIE: 'Vienna', ATH: 'Athens', MAD: 'Madrid', BCN: 'Barcelona', JFK: 'New York JFK', SIN: 'Singapore', KUL: 'Kuala Lumpur', NRT: 'Tokyo Narita', HND: 'Tokyo Haneda', ICN: 'Seoul', PEK: 'Beijing', PVG: 'Shanghai', TPE: 'Taipei', MNL: 'Manila', DEL: 'Delhi', BOM: 'Mumbai', SYD: 'Sydney', MFM: 'Macau', CNX: 'Chiang Mai' };
  const TICKET_PREFIX = { '077': 'EgyptAir', '235': 'Turkish Airlines', '217': 'Thai Airways', '176': 'Emirates', '157': 'Qatar Airways', '607': 'Etihad', '160': 'Cathay Pacific', '618': 'Singapore Airlines', '220': 'Lufthansa', '125': 'British Airways', '057': 'Air France', '074': 'KLM', '065': 'Saudia', '512': 'Royal Jordanian' };
  const times = (t) => { const out = []; const re = /(?<![\d/.])([01]?\d|2[0-3])[:.h]([0-5]\d)(?![./]\d)(?!\s*(?:(?:kms?|km\/h|mi|miles?|m|metres?|meters?|ft|feet|kg|g|lbs?|hours?|hrs?|mins?|eur|euros?)\b|[%°€$£]))\s*(am|pm)?/gi; let m; while ((m = re.exec(t))) { let h = +m[1]; const ap = (m[3] || '').toLowerCase(); if (ap === 'pm' && h < 12) h += 12; if (ap === 'am' && h === 12) h = 0; out.push(`${String(h).padStart(2, '0')}:${m[2]}`); } return out; };
  const conf = (t) => {   // "Reservation confirmed … Confirmation #2110045678": the first one that really is a reference
    const re = new RegExp(CONF_RE.source, 'gi'); let m;
    while ((m = re.exec(t))) { if (/\d/.test(m[1]) || /^[A-Z]{6}$/.test(m[1])) return m[1].toUpperCase(); re.lastIndex = m.index + 4; }
    return '';
  };
  const plusDay = (iso) => { const d = new Date(iso + 'T12:00'); d.setDate(d.getDate() + 1); return d.toISOString().slice(0, 10); };
  const isAircraft = (code, num) => /^[AB]\d$/.test(code) && num.length === 2 || /^[AEB]\d$/.test(code) && num.length === 3;
  const tidy = (s) => s.replace(/\s+/g, ' ').replace(/^[\s:•\-–*]+|[\s:,;–-]+$/g, '').trim();

  function flightCandidates(line) {
    const out = []; let m; FLIGHT_RE.lastIndex = 0;
    while ((m = FLIGHT_RE.exec(line))) {
      const [, code, num] = m;
      if (!/[A-Z]/.test(code) || /^T\d$/.test(code) || isAircraft(code, num)) continue;
      if (/^(EU|UK|US|NO|PM|AM|IN|OK|TV|ID|PO|HK|MR|DR|MS|PC)$/.test(code) && !AIRLINES[code] && !/flight|flt/i.test(line)) continue;
      out.push({ code, num, no: code + num.replace(/^0+(?=\d)/, ''), index: m.index });
    }
    return out;
  }
  // "…near national hotel, Hurghada": a hotel named only to say where something else is (an airline's
  // issuing office on an e-ticket), not a stay
  function landmark(prev, line) {
    const m = HOTEL_RE.exec(line), before = `${prev} ${line.slice(0, m.index)}`;
    // "…near national" / "hotel, Hurghada": the near-phrase runs straight into the hotel word (a line break at most),
    // not "Your stay near the old town" above a hotel's name
    const lead = m.index === 0 ? `${prev} ` : line.slice(0, m.index);
    return /\b(?:near|nr\.?|opposite|opp\.?|next to|beside|behind|close to|across from|in front of)(?:\s+(?:the|a))?(?:\s+[\p{L}'’-]+)?\s*$/iu.test(lead)
      || /\b(?:issuing office|sales office|agent info|ticket office)\b/i.test(before) && /\b(?:ticket|e-?ticket|flight)\b/i.test(`${prev} ${line}`);
  }
  // Airports printed by name ("HURGHADA HURGHADA INTL.  CAIRO CAIRO INTL  MS45"), on the flight's own line
  const NAME_CODE = { suvarnabhumi: 'BKK', 'hong kong': 'HKG', 'don mueang': 'DMK', 'sabiha': 'SAW', 'heathrow': 'LHR', 'gatwick': 'LGW', 'charles de gaulle': 'CDG' };
  function routeByName(line) {
    const names = { ...Object.fromEntries(Object.entries(CITY).map(([c, n]) => [n.toLowerCase(), c]).reverse()), ...NAME_CODE };
    const keys = Object.keys(names).sort((a, b) => b.length - a.length);
    const re = new RegExp(`\\b(${keys.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')).join('|')})\\b`, 'gi');
    const codes = [];
    for (const m of line.matchAll(re)) { const c = names[m[1].toLowerCase().replace(/\s+/g, ' ')]; if (c && codes[codes.length - 1] !== c) codes.push(c); }
    const nm = (c) => `${CITY[c] || c} (${c})`;
    return codes.length === 2 ? codes.map(nm) : null;
  }
  function route(text) {
    const named = [...text.matchAll(/([\p{L}][\p{L} .'’-]{1,40}?)\s*\(([A-Z]{3})\)/gu)].filter((m) => !NOT_IATA.has(m[2]));
    if (named.length >= 2) return [`${tidy(named[0][1])} (${named[0][2]})`, `${tidy(named[1][1])} (${named[1][2]})`];
    const pair = /\b([A-Z]{3})\s*(?:→|->|—|–|-|to|\/)\s*([A-Z]{3})\b/.exec(text);
    const nm = (c) => CITY[c] ? `${CITY[c]} (${c})` : c;
    if (pair && !NOT_IATA.has(pair[1]) && !NOT_IATA.has(pair[2])) return [nm(pair[1]), nm(pair[2])];
    // airline apps: "HKG 23:50 → IST 06:15", or each code with its time on lines of its own
    const timed = [...text.matchAll(/\b([A-Z]{3})\b(?=\s*\n?\s*(?:[01]?\d|2[0-3])[:.][0-5]\d)|(?:[01]?\d|2[0-3])[:.][0-5]\d\s*\n?\s*\b([A-Z]{3})\b/g)]
      .map((m) => m[1] || m[2]).filter((c, i, all) => CITY[c] && all.indexOf(c) === i);   // known airports only: not DEP / ARR / GMT
    if (timed.length >= 2) return timed.slice(0, 2).map(nm);
    const codes = [...text.matchAll(/\(([A-Z]{3})\)/g)].map((m) => m[1]).filter((c) => !NOT_IATA.has(c));
    if (codes.length >= 2) return codes.slice(0, 2).map(nm);
    return null;
  }

  // A shopping list inside (or instead of) a trip note: from its heading ("Shopping list", "To buy:") to the
  // next dated line or other heading. Taken out first, so prices and shop names are not read as expenses or
  // restaurants. Sub-headings ("For Zara:") become groups.
  const SHOP_HEAD = /^(?:(?:my|our|\p{L}+['’]s)\s+)?(shopping(?:\s+list)?|to[ -]?buy|things to buy|gifts?(?:\s+(?:list|to buy))|souvenirs(?:\s+(?:list|to buy))?)(?:\s*[-–(].{0,40}|\s+for\s+.{1,30})?\s*:?$/iu;
  const OTHER_HEAD = /^(flights?|hotels?|bookings?|reservations?|restaurants?|transport(?:ation)?|itinerary|plan|schedule|program(?:me)?|pack(?:ing)?(?: list)?|to ?do(?: list)?|budget|expenses|costs|notes|insurance|documents|contacts|activities)\s*:?$/i;
  const MARK = /^\s*(?:[☐☑✓✔✗▢□■◦○●]|\[\s?[xX✓]?\s?\]|-\s\[\s?[xX]?\s?\]|[-*•–]|\d+[.)](?=\s))\s*/;
  const bare = (l) => l.replace(/^\s*#+\s*/, '').replace(/^[\p{Extended_Pictographic}\uFE0F\u200D\s]+/u, '').trim();
  function shopping(text) {
    const ls = String(text).replace(/\r/g, '').split('\n'), rest = [], items = [];
    const firstLine = ls.findIndex((l) => l.trim());
    let on = false, cat = '', numbered = false;
    const next = (i) => ls.slice(i + 1).find((x) => x.trim()) || '';
    ls.forEach((raw, i) => {
      const l = bare(raw), marked = MARK.test(raw), m = !marked && (SHOP_HEAD.exec(l) || (i === firstLine && l.length < 120 && /\bshopping list\b/i.test(l)));
      // the single word "Shopping" can also be an afternoon's plan: it starts a list only at the top, with a colon, or above bullets
      if (m && (/\s|:$/.test(l) || i === firstLine || MARK.test(next(i)))) { on = true; cat = ''; numbered = false; return; }
      if (!on) { rest.push(raw); return; }
      if (!l) return;
      const d = !marked && Parse.dates(l)[0];
      if ((!marked && OTHER_HEAD.test(l)) || (d && d.index < 12)) { on = false; rest.push(raw); return; }
      if (marked) numbered = true;
      // a short line right above a bullet or number is a group, with or without a colon
      if (!marked && (/^\s*#/.test(raw) || /^[^:]{2,40}:$/.test(l) || (l.length <= 40 && !/[.!?]$/.test(l) && MARK.test(next(i))))) { cat = l.replace(/:$/, ''); return; }
      if (!marked && numbered) { rest.push(raw); return; }   // a remark between or after the items is not something to buy
      const t = raw.replace(MARK, '').trim();
      if (t) items.push({ sec: 'shopping', data: { text: t, cat, done: /^\s*(?:-\s)?(?:[☑✓✔■]|\[\s?[xX✓])/.test(raw) } });
    });
    return { items, rest: rest.join('\n') };
  }

  // A calendar-leaf date is printed over two lines ("28 Your reservation" / "DEC Mon · 20:00"): bring it together
  const MON3 = '(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|SEPT|OCT|NOV|DEC)';
  const LEAF_DAY = /^[^\p{L}\d]{0,4}([0-3]?\d)(?:(?=\s+\p{L})|[^\p{L}\d]*$)/u;
  const LEAF_MON = new RegExp(`^[^\\p{L}\\d]{0,4}(?:${MON3}\\b(?![\\s.]*\\d{1,2}\\b(?![:.]\\d))|${Parse.MON_RE}[^\\p{L}\\d]*$)`, 'u');
  const LEAF_ALONE = new RegExp(`^[^\\p{L}\\d]{0,4}${Parse.MON_RE}[^\\p{L}\\d]*$`, 'iu');
  function joinLeafDates(text) {
    const ls = String(text).split('\n');
    for (let i = 0; i < ls.length - 1; i++) {
      const d = LEAF_DAY.exec(ls[i]), m = d && (LEAF_MON.exec(ls[i + 1]) || LEAF_ALONE.exec(ls[i + 1]));
      if (m && +d[1] >= 1 && +d[1] <= 31) {          // day over month
        const mon = m[1] || m[2];
        ls[i + 1] = `${d[1]} ${mon} ${ls[i + 1].slice(m.index + m[0].length)}`.trim(); ls[i] = ls[i].slice(d[0].length).trim(); continue;
      }
      const mo = LEAF_ALONE.exec(ls[i]), dd = mo && LEAF_DAY.exec(ls[i + 1]);   // month over day
      if (dd && +dd[1] >= 1 && +dd[1] <= 31) { ls[i + 1] = `${dd[1]} ${mo[1]} ${ls[i + 1].slice(dd[0].length)}`.trim(); ls[i] = ''; }
    }
    return ls.join('\n');
  }

  // One reservation shown on one screen (Google, OpenTable, inline, a confirmation page): when, for how many,
  // the place's name and its address. Only when the page is clearly about a single booking.
  const CARD_SIGN = /\b(?:party of \d|(?:table|reservation|booking) for \d|your (?:reservation|booking|table)|(?:reservation|booking|table)\s+(?:is\s+)?(?:confirmed|details|at\b|with\b)|you['’]re (?:all set|booked|confirmed|going))/i;
  const CUISINE = /^(?:(?:the|a|an)\s+)?(?:(?:cantonese|chinese|dim sum|seafood|italian|french|japanese|sushi|thai|indian|korean|vietnamese|mexican|spanish|greek|turkish|lebanese|egyptian|american|british|mediterranean|middle eastern|asian|european|vegetarian|vegan|halal|steak|barbecue|bbq|hot ?pot|noodle|ramen|pizza|fine dining|family|fast food|buffet|fusion|contemporary|modern|western|hong kong style)\s*)+(?:restaurant|cuisine|food|dining|cafe|café|bistro)?$/iu;
  const STREET = /\b(?:st|street|rd|road|ave|avenue|lane|ln|blvd|boulevard|drive|dr|square|sq|plaza|terrace|way|quay|pier|highway|hwy|soi|rue|via|calle|stra(?:ß|ss)e|sharia|building|tower|mall|centre|center|\d+\/F)\b/i;
  const STREET_EU = /(?:straße|strasse|str\.|gasse|platz|allee|ulica|utca)(?=[\s,.\d]|$)|(?:^|\s)(?:út|tér|körút|krt\.)(?=[\s,.\d]|$)/iu;
  const isStreet = (l) => STREET.test(l) || STREET_EU.test(l);
  // a hotel's address line: "Address: …", a street with a house number (either order), or "…, 1010 Vienna" (postcode, city)
  const ADDR_LABEL = /^\s*(?:hotel\s+|property\s+)?(?:address|location)\s*[:：]\s*/i;
  const addressLine = (l) => l.length < 140 && !CONF_RE.test(l) && !/check[\s-]?(?:in|out)|cancel|policy|price|total|guests?\b|room\b/i.test(l) && (
    ADDR_LABEL.test(l) || (isStreet(l) && /\d/.test(l) && /\p{L}{3}/u.test(l)) || /\d.*\bterminal\b/i.test(l)
    || /,\s*(?:hong kong|egypt|cairo|thailand|bangkok|turkey|istanbul)\b/i.test(l) || /,\s*(?:[A-Z]{1,2}-)?\d{4,5}\s+\p{Lu}\p{L}+/u.test(l));
  const NOT_NAME = /\b(?:reservation|booking|booked|cancel|cancellation|modify|call|directions|policy|party of|confirmed|confirmation|details|guests?|people|table for|partnership|website|menu|share|add to|calendar|calender|dear|thank|see you|your|you|please|hosted|occasion|request|phone|e?mail|www|https?|google|opentable|resy|\.com)\b/i;
  // ---- what the picture reader returns → lines to understand
  // A house number may be followed by a character the reader does not know ("18號", "12-а"): it comes back as
  // extra digits and signs ("185%", "18%%"). The width tells how many real digits there are, but that is only a
  // good guess, so both readings are kept for the person to choose from.
  function houseNumber(raw, w, h) {
    const m = /^(\d{1,5})[^\p{L}\d\s,.:;\/()&'’-]+$/u.exec(raw); if (!m) return null;
    const n = Math.min(m[1].length, Math.max(1, Math.round((w - h) / (0.56 * h)))), pick = h > 0 ? m[1].slice(0, n) : m[1];
    return { pick, alts: [...new Set([pick, m[1]])] };
  }
  // lines: [{ words: [{ text, confidence, bbox: {x0,y0,x1,y1} }], bbox }]. Scraps read off photos, maps and icons
  // are left out; a wide gap becomes a tab, so a map beside an address does not run into it.
  function readLines(lines) {
    const out = [], doubts = [];
    for (const l of lines) {
      const hs = l.words.map((x) => x.bbox.y1 - x.bbox.y0).sort((a, b) => a - b), h = hs[hs.length >> 1] || 1;
      let s = '', prev = null;
      l.words.forEach((x, i) => {
        const gap = prev ? x.bbox.x0 - prev.x1 : 0, far = gap > 1.6 * h, next = l.words[i + 1];
        const street = /^\d/.test(x.text) && next && next.confidence >= 80 && /^\p{Lu}\p{L}/u.test(next.text) && next.bbox.x0 - x.bbox.x1 < h;   // a number right before a word: kept even when unsure
        const inside = prev && gap < h && /^\p{L}{3,}[,.]?$/u.test(x.text);      // an ordinary word in the middle of a line
        if (!street && !inside && (x.confidence < 30 || (far && x.confidence < 50))) return;
        let t = x.text;
        if (street) {
          // sure: read without trouble. Its line is still shown beside the address, since a misread digit can look sure
          const d = houseNumber(t, x.bbox.x1 - x.bbox.x0, x.bbox.y1 - x.bbox.y0) || (/^\d{1,5}$/.test(t) ? { pick: t, alts: [t], sure: x.confidence >= 60 } : null);
          if (d) { t = d.pick; doubts.push({ ...d, next: next.text, box: l.bbox }); }
        }
        s += (prev ? (far ? '\t' : ' ') : '') + t; prev = x.bbox;
      });
      if (/[\p{L}\d]/u.test(s)) out.push(s);
    }
    return { clean: out.join('\n'), doubts };
  }
  // Takes grey bands and shadows out of a photographed page (px: RGBA, changed in place): every spot is measured
  // against the paper around it. false, with nothing changed, when no part of the page is shaded or it is dark.
  function evenOut(px, w, h) {
    const tile = Math.max(8, Math.round(Math.max(w, h) / 40)), tw = Math.ceil(w / tile), th = Math.ceil(h / tile);
    const gray = new Uint8Array(w * h), paper = new Float32Array(tw * th), hist = new Uint32Array(256);
    for (let i = 0; i < gray.length; i++) gray[i] = (px[i * 4] * 77 + px[i * 4 + 1] * 150 + px[i * 4 + 2] * 29) >> 8;
    for (let ty = 0; ty < th; ty++) for (let tx = 0; tx < tw; tx++) {
      hist.fill(0); let n = 0, c = 0, v = 255;
      for (let y = ty * tile; y < Math.min(h, (ty + 1) * tile); y++) for (let x = tx * tile; x < Math.min(w, (tx + 1) * tile); x++) { hist[gray[y * w + x]]++; n++; }
      for (; v > 0; v--) { c += hist[v]; if (c >= n * 0.3) break; }
      paper[ty * tw + tx] = Math.max(v, 30);
    }
    const sorted = [...paper].sort((a, b) => a - b), page = sorted[Math.floor(sorted.length * 0.75)];
    if (page < 110 || sorted.filter((v) => v < page * 0.85).length < sorted.length * 0.03) return false;
    const at = (v, n) => { const f = Math.min(n - 1, Math.max(0, (v + 0.5) / tile - 0.5)), a = Math.floor(f); return [a, Math.min(n - 1, a + 1), f - a]; };
    const cols = Array.from({ length: w }, (_, x) => at(x, tw));
    for (let y = 0; y < h; y++) {
      const [y0, y1, b] = at(y, th);
      for (let x = 0; x < w; x++) {
        const [x0, x1, a] = cols[x];
        const p = (paper[y0 * tw + x0] * (1 - a) + paper[y0 * tw + x1] * a) * (1 - b) + (paper[y1 * tw + x0] * (1 - a) + paper[y1 * tw + x1] * a) * b;
        const i = (y * w + x) * 4; px[i] = px[i + 1] = px[i + 2] = Math.max(0, Math.min(255, 255 * (gray[y * w + x] / p - 0.3) / 0.55));
      }
    }
    return true;
  }
  // Two addresses that are the same street: 'same', or 'number' when only the house number differs
  function sameAddress(a, b) {
    const p = (s) => ({ n: (/(?:^|[\s,])(\d+)/.exec(s || '') || [])[1] || '', w: [...new Set(String(s || '').toLowerCase().replace(/\bstreet\b/g, 'st').replace(/\broad\b/g, 'rd').replace(/\bavenue\b/g, 'ave').match(/\p{L}[\p{L}\p{M}'’-]*/gu) || [])].filter((x) => !/^[號号]$/.test(x)) });
    const x = p(a), y = p(b), [s, l] = x.w.length <= y.w.length ? [x.w, y.w] : [y.w, x.w];
    if (!x.n || !y.n || s.length < 2 || !s.every((w) => l.includes(w))) return '';
    return x.n === y.n ? 'same' : 'number';
  }
  const WDAY = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  function card(raw) {
    const text = joinLeafDates(raw), ls = text.split('\n').map((l) => l.trim());
    if (!CARD_SIGN.test(text) || ls.filter(Boolean).length > 60) return null;
    const days = [...new Set(Parse.dates(text).map((d) => d.iso))];
    if (days.length !== 1 || /check[\s-]?in\b[^\n]*\n?[^]*check[\s-]?out/i.test(text)) return null;
    for (const l of ls) if (flightCandidates(l).length && route(text)) return null;
    const di = ls.findIndex((l) => Parse.dates(l).length);
    // the time is the one next to the date, not the restaurant's opening hours
    let time = ''; for (const k of [di, di + 1, di - 1, di + 2, di - 2]) { time = time || (ls[k] ? Parse.time(ls[k].replace(/(\d)\s*([ap])\.m\.?/gi, '$1 $2m')) : ''); }
    if (!time) { const ts = [...new Set(times(text))]; time = ts.length === 1 ? ts[0] : Parse.time(text); }
    const pm = /\b(?:party of|table for|reservation for|booking for|party size:?|(?:no\.? of |number of )?(?:guests?|people|pax):)\s*(\d{1,2})\b/i.exec(text) || /(?<![:.\d])\b(\d{1,2})[ \t]*(?:people|persons?|guests?|diners?|pax|adults?|covers)\b/i.exec(text);
    const party = pm ? pm[1] : '';
    const food = FOOD_RE.test(text) || /\b(?:party of|table|dinner|lunch|brunch|dine|diners?|dietary)\b/i.test(text);
    const nice = (l) => tidy((l || '').replace(/^[^\p{L}\d]+|[^\p{L}\d)!.'’]+$/gu, ''));
    const seg = (l) => (l || '').split('\t').sort((a, b) => b.length - a.length)[0];   // beside a wide gap there is something else
    const nameLike = (l) => { const n = nice(seg(l)); return n.length >= 3 && n.length <= 70 && /\p{L}{3}/u.test(n) && !/\d{5}|\+\d/.test(n) && !NOT_NAME.test(n) && !CUISINE.test(n) && !Parse.dates(n).length && !Parse.time(n) && !(STREET.test(n) && /\d|,/.test(n)) && n !== n.toUpperCase().replace(/[^A-Z ]/g, '') ? n : ''; };
    // the name: above the star rating, else "reservation at X", else a name with "Restaurant" / "Bistro"… in it
    let title = '';
    const ri = ls.findIndex((l) => /^\D{0,3}[1-5][.,]\d\b.*[\d)]$/.test(l) && l.length < 40 && !Parse.money(l) && !Parse.time(l));
    for (let k = ri - 1; ri > 0 && k >= Math.max(0, ri - 2) && !title; k--) title = nameLike(ls[k]);
    if (!title) { const at = /\b(?:reservation|booking|booked|table|confirmed|set|going|visit|dinner|lunch)\s+(?:is\s+(?:confirmed\s+)?)?(?:at|with|to)\s+((?:the\s+)?[\p{Lu}\d][^\n,.!]{1,60}?)(?=\s+(?:on|for|is|has|at)\b|[\n,.!]|$)/u.exec(text); title = at ? nice(at[1]) : ''; }
    if (!title) title = Parse.venue(ls.filter((l) => !CUISINE.test(nice(l))).join('\n'));
    if (!title) title = ls.map(nameLike).find((n) => n && /^[\p{Lu}\d]/u.test(n) && n.split(/\s+/).length <= 7) || '';
    if (!title) return null;
    // the address: a line with a street in it, with the line below when it goes on
    let place = '';
    const ai = ls.findIndex((l, k) => k !== di && isStreet(l) && (/\d/.test(l) && /\p{L}{3}/u.test(l) || /,/.test(l)) && l.length < 140 && nice(l) !== title && !/policy|cancel|please|will be|you /i.test(l));
    if (ai >= 0) {
      const clean = (l) => (l.split('\t').find((x) => isStreet(x) && x.length > 5) || seg(l)).replace(/(\d)\s*[號号]\s*/g, '$1 ').replace(/(\d)[^\p{L}\d\s,.\/#&'’()-]+/gu, '$1').replace(/^[^\p{L}\d]+/u, '').replace(/^(?:address|location|where)\s*[:：]?\s*/i, '').replace(/^\w\s+(?=\d{1,4}\s+\p{Lu})/u, '').trim();
      place = clean(ls[ai]);
      const nx = ls[ai + 1] || '';
      if (nx && nx.length < 80 && !NOT_NAME.test(nx) && !Parse.time(nx) && !/\+?\d[\d\s-]{7,}/.test(nx) && (/,$/.test(place) || /^[\p{Lu}][\p{L} ]+,\s*\p{Lu}/u.test(nx))) place = `${place.replace(/,?$/, ',')} ${clean(nx)}`;
      place = place.replace(/\s+/g, ' ').replace(/[\s,;]+$/, '');
    }
    const phone = (/(\+\d[\d\s()-]{7,}\d)/.exec(text) || [])[1] || '';
    const wd = new RegExp(`\\b(${WDAY.join('|')})(?:s|sday|nesday|rs|rsday|urday|day)?\\b`, 'i').exec([ls[di], ls[di - 1], ls[di + 1]].join(' '));
    const warn = wd && WDAY[new Date(days[0] + 'T12:00').getDay()] !== wd[1].toLowerCase() ? wd[0] : '';
    return { sec: food ? 'food' : 'activities', warnDay: warn, data: { title: title.slice(0, 80), date: days[0], time, place, conf: conf(text.replace(/reservation for \d+/gi, '')), link: '',
      details: [party && (food ? `Table for ${party}` : `${party} people`), phone && 'Tel ' + phone.trim()].filter(Boolean).join(' · ') } };
  }
  // Passport / ID / visa page rather than a booking: never turned into anything
  const personal = (text) => /[A-Z0-9<]{6,}<<[A-Z0-9<]{3,}/.test(text) || [/\bnationality\b/i, /\b(?:date|place) of birth\b/i, /\bpassport\s*(?:no|number|#)/i, /\b(?:surname|given names?)\b/i, /\bdate of (?:issue|expiry)\b/i, /\b(?:identity card|residence permit|type of visa)\b/i].filter((r) => r.test(text)).length >= 2;
  // ---- an event, museum or attraction ticket: what, when, where, the seat and the order number
  const RESELLER = /^\W*(?:klook|kkday|get\s?your\s?guide|viator|ticketmaster|eventbrite|tiqets|headout|cityline|urbtix|hk ?ticketing|ticketek|stubhub|viagogo|see tickets|axs|eventim|thai ?ticket ?major|tazkarti|ticketsmarche|platinumlist)(?:\.com)?\W*$/i;
  const VENUE = /\b(?:hall|theat(?:re|er)|stadium|arena|museum|cent(?:re|er)|park|opera house|auditorium|gallery|palace|gardens?|temple|tower|zoo|aquarium|pavilion|colosseum|coliseum|cathedral|castle|playhouse|cinema|club|observatory)\b/i;
  const SEAT = /\b(?:section|sec|row|seats?|gate|block|stand|stalls|balcony|circle|zone|tier|level)\b\.?\s*[:#]?\s*(?:[A-Z]{0,2}\d+|[A-Z]{1,2}\b)/i;
  const QTY = /\b(\d{1,2})\s*(?:x|×)?\s*(adults?|child(?:ren)?|seniors?|students?|tickets?|persons?|people|pax|guests?)\b/i;
  const NOT_EVENT = /\b(?:registration|e-?tickets?|tickets?|admission|admit|general entry|entry time|order|receipt|booking|booked|reservation|confirm(?:ed|ation)|voucher|reference|barcode|qr|scan|print|valid|terms|conditions|refund\w*|non-?transferable|price|total|paid|fee|tax|name|holder|customer|purchased?|issued?|doors?|thank|please|your|you|www|https?|e?mail|phone|tel|visit date|details|payment|visa|mastercard|adults?|child(?:ren)?|seniors?|students?)\b|\.com\b|@/i;
  const EVENT_SIGN = /\b(?:e-?tickets?|tickets?|admission|admit one|entry (?:time|pass)|visit date|performance|seat)\b/i;
  const orderNo = (text) => { const m = /\b(?:order|booking|ticket|reservation|reference|ref|confirmation|voucher|barcode)\b\.?(?:\s*(?:number|no\.?|id|code|ref(?:erence)?|#))?(?:[ \t]*[:#№]\s*|[ \t]*)(?=[A-Z0-9/-]*\d)([A-Z0-9][A-Z0-9/-]{4,24})\b/gi;
    for (const x of text.matchAll(m)) if (!Parse.dates(x[1]).length && !/^\d{1,2}[/-]\d{1,2}/.test(x[1])) return x[1].toUpperCase(); return ''; };
  function event(text, asked) {
    const ls = text.split('\n').map((l) => l.trim()).filter(Boolean);
    if (!ls.length || ls.length > 80 || (!asked && (!EVENT_SIGN.test(text) || /\b(?:passenger|boarding|airlines?|airways|flight|check[\s-]?out|train|railway|ferry|passport)\b/i.test(text)))) return null;
    const paper = /\b(?:order(?:ed)? (?:date|on)|issued?|purchased?|booked on|booking date|printed|valid until|expir\w*)\b/i;   // the day it was bought
    const dayLines = ls.map((l, k) => [k, paper.test(l) ? [] : Parse.dates(l).map((d) => d.iso)]).filter(([, d]) => d.length);
    if (!dayLines.length || (!asked && new Set(dayLines.flatMap(([, d]) => d)).size > 2)) return null;
    const main = dayLines.find(([k]) => /\b(?:date|visit|show|performance|event|when)\b/i.test(ls[k])) || dayLines[0], date = main[1][0];
    const early = /\b(?:doors?|gates? open|opening hours|open(?:s|ing)?|clos\w+|printed|issued)\b/i;
    const order = [main[0], ...ls.map((_, k) => k).sort((a, b) => Math.abs(a - main[0]) - Math.abs(b - main[0]))];
    const tAt = order.find((k) => !early.test(ls[k]) && !paper.test(ls[k]) && Parse.time(ls[k])), time = tAt === undefined ? '' : Parse.time(ls[tAt]);
    const doors = ls.find((l) => /\b(?:doors?|gates?) open|\bdoors\b/i.test(l) && Parse.time(l));
    const cells = ls.flatMap((l, k) => l.split('\t').map((c) => ({ k, t: tidy(c.replace(/^[^\p{L}\d]+|[^\p{L}\d)!?.'’]+$/gu, '')) })));
    const label = (re) => { const c = cells.find((x) => re.test(x.t)); return c ? tidy(c.t.replace(re, '')) : ''; };
    const good = cells.filter(({ t }) => t.length >= 3 && t.length <= 80 && /\p{L}{3}/u.test(t) && !NOT_EVENT.test(t) && !RESELLER.test(t) && !SEAT.test(t) && !Parse.dates(t).length && !Parse.time(t) && !Parse.money(t) && !/\d{6}/.test(t)
      && !/^(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?\b/i.test(t));
    const isAddr = (t) => addressLine(t) && !VENUE.test(t.split(',')[0]);
    const named = label(/^(?:event|show|performance|attraction|activity|tour|exhibition)\s*[:：]\s*/i), at = label(/^(?:venue|location|where|meeting point|place|address)\s*[:：]\s*/i);
    const what = good.filter(({ t }) => !isAddr(t) && !/^(?:venue|location|where|meeting point|place|address)\s*[:：]/i.test(t)), titles = what.filter(({ t }) => !VENUE.test(t));
    const hall = what.find(({ t }) => VENUE.test(t));
    let title = named || titles[0]?.t || hall?.t || '';
    // "Sample Orchestra" / "New Year Concert": the two lines of a title
    if (!named && titles[1] && titles[1].k === titles[0].k + 1 && `${title} ${titles[1].t}`.length <= 70) title += (/\s/.test(titles[1].t) ? ' · ' : ' ') + titles[1].t;
    if (!title) return null;
    const street = good.find(({ t }) => isAddr(t))?.t || '';
    const place = at || [hall && !title.includes(hall.t) ? hall.t : '', street].filter(Boolean).join(', ');
    const seat = ls.filter((l) => SEAT.test(l) && !paper.test(l)).map((l) => tidy(l.replace(/\t/g, ' '))).slice(0, 2).join(' · '), qty = QTY.exec(text);
    return { sec: 'activities', data: { title: title.slice(0, 80), date, time, place, conf: orderNo(text), link: '',
      details: [seat, qty && `${qty[1]} × ${qty[2].toLowerCase()}`, doors && `Doors ${Parse.time(doors)}`].filter(Boolean).join(' · ') } };
  }

  // "Pick-up … Drop-off", "Check-in … Checkout": the lines that belong to each, one under the other or in two columns
  function legs(ls, a, b) {
    if (a !== b) { const cut = (x, y) => ls.slice(x, Math.min(y > x ? y : ls.length, x + 6)); return [cut(a, b), cut(b, a)]; }
    const rows = [ls[a], ...ls.slice(a + 1, a + 7)], col = (n) => rows.map((r) => r.split('\t')[n] || '').filter(Boolean);
    if (Parse.dates(col(1).join('\n')).length) return [col(0), col(1)];
    const all = rows.join('\n'), d = Parse.dates(all), t = times(all.replace(/(\d)\s*([ap])\.m\.?/gi, '$1 $2m')); return [[d[0]?.iso || '', t[0] || ''], [d[1]?.iso || '', t[1] || '']];
  }
  const day = (r) => Parse.dates(r.join('\n'))[0]?.iso || '', hour = (r) => r.map((l) => Parse.time(l)).find(Boolean) || '';

  // ---- a place to stay whose name does not say "hotel": Airbnb, an apartment, a villa, a guesthouse
  const HOMES = /\b(airbnb|vrbo|homeaway|plum guide)\b/i, FLAT = /\b(?:apartments?|flat|studio|condo(?:minium)?|villa|entire (?:home|place|unit|rental unit)|loft|townhouse|house|cottage|chalet|g[iî]te|riad|homestay)\b/i;
  const NOT_STAY = /\b(?:reservation|booking|booked|confirm\w*|check[\s-]?(?:in|out)|guests?|adults?|nights?|itinerary|total|price|paid|payment|cancel\w*|policy|message|directions|contact|phone|e?mail|thank|dear|hi|hello|your?|you['’]re|code|rules|show|details|manage|view|hosted by|host|wi-?fi|www|https?|map|entire|amount|receipt)\b|\.com\b|@/i;
  function stay(text) {
    const ls = text.split('\n').map((l) => l.trim()).filter(Boolean), IN = /\bcheck[\s-]?in\b|\barriv(?:al|ing)\b/i, OUT = /\bcheck[\s-]?out\b|\bdepart(?:ure|ing)\b/i;
    const a = ls.findIndex((l) => IN.test(l)), b = ls.findIndex((l) => OUT.test(l)); if (a < 0 || b < 0 || ls.length > 100) return null;
    const [one, two] = legs(ls, a, b), date = day(one), endDate = day(two); if (!date || !endDate || endDate <= date) return null;
    const cells = ls.flatMap((l) => l.split('\t')).map((c) => tidy(c.replace(/^[^\p{L}\d]+|[^\p{L}\d)!'’]+$/gu, '')));
    const label = (re) => { const c = cells.find((x) => re.test(x)); return c ? tidy(c.replace(re, '')) : ''; };
    const name = label(/^(?:property|listing|accommodation|apartment|place|host(?:el)? name)\s*[:：]\s*/i)
      || cells.find((c) => c.length >= 3 && c.length <= 80 && /\p{L}{3}/u.test(c) && !NOT_STAY.test(c) && !HOMES.test(c) && !addressLine(c) && !Parse.dates(c).length && !Parse.time(c) && !Parse.money(c) && !/\d{5}/.test(c)
        && !/^(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?\b/i.test(c)) || '';
    const via = HOMES.exec(text), addr = cells.find((c) => addressLine(c) && c !== name), host = cells.find((c) => /\bhosted by\b/i.test(c)), guests = /(\d+)\s*(guests?|adults?)/i.exec(text);
    if (!name && !via) return null;
    const brand = via && via[1][0].toUpperCase() + via[1].slice(1).toLowerCase();
    return { sec: 'housing', data: { type: via || FLAT.test(text) ? 'apartment' : 'hotel', title: (name || `${brand} stay`).slice(0, 80), place: addr ? tidy(addr.replace(ADDR_LABEL, '')) : '', date, time: hour(one), endDate, endTime: hour(two), conf: conf(text) || orderNo(text), link: '',
      details: [host && tidy(host), guests && guests[0], via && `Booked via ${brand}`].filter(Boolean).join(' · ') } };
  }

  // ---- a rental car: company, where and when it is picked up and brought back
  const RENTAL = /\b(hertz|avis|sixt|europcar|enterprise|budget|alamo|national|thrifty|dollar|keddy|rentalcars|discover ?cars|localiza)\b/i;
  function rental(text, asked) {
    if (!asked && !RENTAL.test(text) && !/\b(?:car rental|rental car|car hire|rent[\s-]a[\s-]car)\b/i.test(text)) return null;
    const ls = text.split('\n').map((l) => l.trim()).filter(Boolean), IN = /\b(?:pick[\s-]?up|collection)\b/i, OUT = /\b(?:drop[\s-]?off|return)\b/i;
    const a = ls.findIndex((l) => IN.test(l)), b = ls.findIndex((l) => OUT.test(l)); if (a < 0 || b < 0) return null;
    const bare2 = (c) => tidy(c.replace(/^.*?\b(?:pick[\s-]?up|collection|drop[\s-]?off|return)\b\s*(?:location|date|time|at|and|&|\s)*[:：]?\s*/i, ''));
    const spot = (cs) => cs.map(bare2).find((c) => c.length > 4 && /\p{L}{3}/u.test(c) && !Parse.dates(c).length && !Parse.time(c) && !/\b(?:similar|confirmation|reservation|total|price|driver|name|class|group)\b|^(?:date|time|location)$/i.test(c)) || '';
    const [one, two] = legs(ls, a, b);
    const date = day(one); if (!date) return null;
    const co = RENTAL.exec(text), place = spot(one), drop = spot(two), car = ls.find((l) => /\bor similar\b/i.test(l));
    return { sec: 'car', data: { type: 'rental', title: co ? co[1][0].toUpperCase() + co[1].slice(1).toLowerCase() : 'Car rental', conf: conf(text) || orderNo(text), place, date, time: hour(one), endDate: day(two), endTime: hour(two),
      dropPlace: drop && drop !== place ? drop : '', car: car ? tidy(car.replace(/^(?:car|vehicle)(?: (?:type|class))?\s*[:：]\s*/i, '')) : '', link: '', details: '' } };
  }
  // Booking.com prints a stay as a little calendar: "CHECK-IN CHECK-OUT ROOMS NIGHTS" / "26 30 1 4" / "DECEMBER DECEMBER"
  function stayTable(text) {
    const ls = text.split('\n');
    for (let i = 0; i < ls.length - 2; i++) {
      if (!/check[\s-]?in\b.*check[\s-]?out\b/i.test(ls[i]) || /\d/.test(ls[i])) continue;
      const n = [i + 1, i + 2].find((k) => /^\W*\d{1,2}\s+\d{1,2}\b/.test(ls[k] || '')); if (!n) continue;
      const months = new RegExp(`${Parse.MON_RE}\\W+${Parse.MON_RE}`, 'i'), k = [n + 1, n + 2].find((x) => months.test(ls[x] || '')); if (!k) continue;
      const d = ls[n].match(/\d{1,2}/g), mo = months.exec(ls[k]);
      ls.splice(i, k - i + 1, `Check-in: ${d[0]} ${mo[1]}`, `Check-out: ${d[1]} ${mo[2]}`);
    }
    return ls.join('\n').replace(/\b(\d{3,4})\.(\d{3})\.(\d{3})\b/g, '$1$2$3');
  }

  // Bookings on one picture, for a known trip (its dates give a missing year). sec: the section it was added in, if any
  const BOOK_SECS = ['transport', 'car', 'housing', 'activities', 'food'];
  function bookings(text, tripStart, sec = '') {
    if (personal(text)) return [];
    text = stayTable(text).split('\n').filter((l) => !RESELLER.test(l)).join('\n');
    return Parse.forTrip(tripStart, () => {
      const hire = rental(text, sec === 'car'); if (hire) return [hire];
      // Airbnb and the like, or a stay with no hotel word in its name
      const home = HOMES.test(text) || !HOTEL_RE.test(text) ? !/\b(?:passenger|flight|boarding|property\s*:)/i.test(text) && stay(text) : null; if (home) return [home];
      const c = card(text);
      if (c) return [c];
      const out = run(text).items.filter((x) => BOOK_SECS.includes(x.sec) && !x.off && (x.data.title || '').trim() && (x.data.date || x.data.conf)
        && !/^(?:your |my )?(?:booking|reservation|confirmation|ticket)s?(?: details| confirmed)?$/i.test(x.data.title.trim()));
      const stays = out.filter((x) => x.sec === 'housing'); stays.forEach((x) => { if (FLAT.test(x.data.title)) x.data.type = 'apartment'; }); if (stays.length === 1 && !stays[0].data.conf) stays[0].data.conf = conf(text);
      if (out.length) return out;
      const ev = event(text, sec === 'activities'); return ev ? [ev] : [];
    });
  }

  function run(text) {
    // a single reservation card, unless it is a "Date: / Time: / Guests:" letter, which is read below
    const one = !/^\s*(?:reservation |booking |dining )?date\b/im.test(text) && card(text);
    if (one) return { name: '', start: one.data.date, end: one.data.date, items: [one], unsorted: [] };
    const shop = shopping(text);
    const lines = shop.rest.split('\n');
    const used = new Set();
    const items = [...shop.items];
    const take = (a, b) => { for (let k = a; k <= b; k++) used.add(k); };
    const win = (i, n) => { const end = Math.min(lines.length - 1, i + n); return { a: i, b: end, text: lines.slice(i, end + 1).join('\n') }; };
    // a labelled reference above this line (shared by every flight on one e-ticket)
    const confAbove = (i) => { for (let k = i - 1; k >= Math.max(0, i - 25); k--) { if (HOTEL_RE.test(lines[k]) && !landmark(lines[k - 1] || '', lines[k]) || /insurance|policy/i.test(lines[k])) break; const c = conf(lines[k]); if (c) return c; } return ''; };

    // ---- flights
    const seen = new Set();
    for (let i = 0; i < lines.length; i++) {
      for (const f of flightCandidates(lines[i])) {
        // window: this line and the next few, up to the next flight number
        let b = i;
        // a single blank line (a picture's text has them between blocks) does not end the flight; two do
        for (let k = i + 1; k < Math.min(lines.length, i + 8); k++) { if (!lines[k].trim()) { if (!lines[k + 1]?.trim()) break; continue; } if (flightCandidates(lines[k]).some((g) => g.no !== f.no) || HOTEL_RE.test(lines[k])) break; b = k; }
        let a = i; if (i > 0 && lines[i - 1].trim() && !flightCandidates(lines[i - 1]).length && !used.has(i - 1)) a = i - 1;
        const w = lines.slice(a, b + 1).join('\n');
        const r = route(w) || routeByName(lines[i]), ts = times(w);
        // the line above can hold the day the ticket was issued ("Agent Info …  Date: 12Dec2026"): not the flight's
        const own = Parse.dates(lines.slice(i, b + 1).join('\n')).map((d) => d.iso);
        const issued = a < i && (own.length > 1 || /\b(?:agent info|issu(?:ed?|ing)|ticket n(?:o|umber)|booking date)\b/i.test(lines[a]));
        const ds = issued ? own : Parse.dates(w).map((d) => d.iso);
        // airline apps put the date on its own line a little above, past a blank line ("25 Dec 2026", "", "Cairo to Dubai EK0922")
        if (!ds.length) for (let k = a - 1; k >= Math.max(0, a - 4); k--) {
          if (!lines[k].trim()) continue;
          if (used.has(k) || flightCandidates(lines[k]).length || lines[k].length > 40) break;
          const d = Parse.dates(lines[k]); if (d.length) { ds.push(d[0].iso); break; }
        }
        if (!r || !(ds.length || ts.length)) continue;
        const key = f.no + (ds[0] || '');
        if (seen.has(key)) { take(a, b); continue; }
        seen.add(key);
        const tm = [...w.matchAll(/\b(?:terminal:?\s?|T)(\d[A-Z]?)\b/gi)];
        // a ticket table read row by row: "INTL.  Terminal: 3" (the To column) comes before "Terminal: 2" (From, on
        // the next line). The one that starts its line is the departure.
        const atStart = (m) => !w.slice(w.lastIndexOf('\n', m.index - 1) + 1, m.index).trim();
        if (tm.length === 2 && w.slice(tm[0].index, tm[1].index).includes('\n') && !atStart(tm[0]) && atStart(tm[1])) tm.reverse();
        const terms = tm.map((m) => 'T' + m[1]);
        const airline = AIRLINES[f.code] || (w.match(new RegExp(Object.values(AIRLINES).map((x) => x.replace(/ /g, '\\s')).join('|'), 'i')) || [])[0] || '';
        const op = /operated by\s+(\p{L}[\p{L}-]*(?:\s(?!Boeing|Airbus|Embraer|on\b)\p{L}[\p{L}-]*)?)/iu.exec(w);
        const craft = /\b(?:Airbus\s+A?\d{3}(?:neo|-\d+)?|Boeing\s+\d{3}(?:-\d+)?|A3\d\d(?:neo)?|B?7[3-8]7(?:-\d+)?)\b/i.exec(w);
        const cls = /\b(premium economy|economy|business|first class)\b/i.exec(w);
        const bag = /\b(\d\s?(?:x|×|pc)\s?\d{2}\s?kg|\d{2}\s?kg)\b/i.exec(w);
        const city = (x) => x.replace(/\s*\([A-Z]{3}\)$/, '');
        const dep = ds[0] || '', t1 = ts[0] || '', t2 = ts[1] || '';
        let arr = ds[1] && ds[1] !== dep && ds[1] > dep ? ds[1] : dep;
        if (dep && arr === dep && t1 && t2 && t2 < t1) arr = plusDay(dep);
        items.push({ sec: 'transport', data: {
          type: 'flight', title: `${f.no} ${city(r[0])} → ${city(r[1])}`, from: r[0], to: r[1], date: dep, time: t1, endDate: t2 ? arr : '', endTime: t2,
          conf: conf(w) || confAbove(i), place: terms.length > 1 ? `Dep ${terms[0]} · Arr ${terms[1]}` : terms[0] || '', gate: '', link: '',
          details: [airline, op && 'Operated by ' + tidy(op[1]), craft && craft[0], cls && cls[0][0].toUpperCase() + cls[0].slice(1).toLowerCase(), bag && bag[0]].filter(Boolean).join(' · '),
        } });
        take(a, b);
      }
    }

    // ---- a stay laid out as a form (Agoda, Booking.com, Expedia): "Property :", "Arrival :", "Departure :" labels,
    // their values beside them or on the line below (a picture is read in rows, so two columns get mixed)
    {
      const PROP = /^\s*(?:property|hotel(?: name)?|accommodation)\s*[:：]\s*(.*)$/i;
      const IN = /\b(?:arrival|check[\s-]?in)(?: date)?\s*[:：]/i, OUT = /\b(?:departure|check[\s-]?out)(?: date)?\s*[:：]/i;
      const pi = lines.findIndex((l, k) => !used.has(k) && PROP.test(l)), ai = lines.findIndex((l, k) => !used.has(k) && IN.test(l));
      if (pi >= 0 && ai >= 0) {
        const cells = (l) => l.split('\t').map((s) => s.trim()).filter(Boolean);
        let name = cells(PROP.exec(lines[pi])[1]).join(' ');
        // a name that goes on to the next line: "(Grande" … "Centre Point Lumphini Bangkok)"
        for (let k = pi + 1; k < Math.min(lines.length, pi + 3) && /\([^)]*$/.test(name); k++) name += ' ' + (cells(lines[k]).pop() || '');
        const par = /\(([^()]*\p{Lu}[^()]*)\)/u.exec(name);   // the name in Latin letters after the local one
        if (par) name = par[1];
        name = tidy(name.replace(/[()]/g, ''));
        const near = (i) => lines.slice(i, i + 3).flatMap((l) => Parse.dates(l).map((d) => d.iso));
        const di = lines.findIndex((l) => OUT.test(l)), ds = near(ai), din = ds[0] || '';
        const dout = (di === ai ? ds[1] : di >= 0 ? near(di).find((x) => x > din) : '') || ds.find((x) => x > din) || '';
        if (name.length > 2 && din && /\p{L}{3}/u.test(name)) {
          const all = lines.join('\n'), ad = lines.findIndex((l) => /^\s*address\s*[:：]/i.test(l));
          // the address up to the first part the reader could not make out
          const parts = ad >= 0 ? cells(lines[ad].replace(/^\s*address\s*[:：]\s*/i, '')).join(' ').split(/,\s*/) : [];
          const place = parts.slice(0, (parts.findIndex((p) => !/^[\p{L}\d][\p{L}\d .'’-]{3,}$/u.test(p.trim())) + 1 || parts.length + 1) - 1).join(', ');
          const room = lines.find((l) => /\b(room|suite|king|queen|twin|double)\b/i.test(l) && !/check|number of|^\s*room type\s*[:：]?\s*$/i.test(l));
          const via = /\b(agoda|booking\.com|expedia|hotels\.com|trip\.com|airbnb)\b/i.exec(all);
          items.push({ sec: 'housing', data: {
            type: 'hotel', title: name.slice(0, 80), place, date: din, time: '', endDate: dout, endTime: '', conf: conf(all), link: '',
            details: [room && tidy(cells(room).filter((c) => /\b(room|suite|king|queen|twin|double)\b/i.test(c)).join(' ')), via && `Booked via ${via[1][0].toUpperCase()}${via[1].slice(1)}`].filter(Boolean).join(' · '),
          } });
          take(pi, pi); take(ai, ai + 2); if (di >= 0) take(di, di + 2);
        }
      }
    }

    // ---- hotels
    for (let i = 0; i < lines.length; i++) {
      if (used.has(i) || !HOTEL_RE.test(lines[i]) || lines[i].length > 90 || /check[\s-]?(in|out)/i.test(lines[i]) || /^\s*([-*•–]|\d+[.)])\s/.test(lines[i])) continue;
      if (landmark(lines[i - 1] || '', lines[i])) continue;
      const a = i; let b = i;
      for (let k = i + 1; k < Math.min(lines.length, i + 12); k++) {
        if (used.has(k) || flightCandidates(lines[k]).length || (HOTEL_RE.test(lines[k]) && !/check|confirm|booking/i.test(lines[k]) && k > i + 1) || FOOD_RE.test(lines[k])) break;
        if (!lines[k].trim()) { if (!/check|confirm|booking|room|guest|address|price|total|pin|night|stay/i.test(lines[k + 1] || '')) break; continue; }
        b = k;
      }
      const w = lines.slice(a, b + 1).join('\n');
      const ci = lines.slice(a + 1, b + 1).find((l) => /check[\s-]?in|arriv/i.test(l)), co = lines.slice(a + 1, b + 1).find((l) => /check[\s-]?out|depart/i.test(l));
      const all = Parse.dates(w).map((d) => d.iso);
      const din = (ci && Parse.dates(ci)[0]?.iso) || all[0] || '', dout = (co && Parse.dates(co)[0]?.iso) || all.find((x) => x > din) || '';
      const c = conf(w);
      if (!c && !ci) continue;
      const addr = lines.slice(a + 1, b + 1).find(addressLine);
      const room = lines.slice(a + 1, b + 1).find((l) => /\b(room|suite|king|queen|twin|double)\b/i.test(l) && !/check/i.test(l));
      const guests = /(\d+)\s*(guests?|adults?|people)/i.exec(w), price = Parse.money(w);
      items.push({ sec: 'housing', data: {
        type: 'hotel', title: tidy(lines[i].replace(/^(hotel|property|accommodation)\s*[:\-]\s*/i, '')).slice(0, 80), place: addr ? tidy(addr.replace(ADDR_LABEL, '')) : '',
        date: din, time: ci ? times(ci)[0] || '' : '', endDate: dout, endTime: co ? times(co)[0] || '' : '', conf: c, link: '',
        details: [room && tidy(room), guests && !(room && room.includes(guests[0])) && guests[0], price && `${price.currency} ${price.amount.toLocaleString('en', { maximumFractionDigits: 2 })}`, /booking\.com/i.test(w) && 'Booked via Booking.com'].filter(Boolean).join(' · '),
      } });
      take(a, b);
    }

    // ---- restaurant confirmation emails: the name is in the letter, the details in a
    // "Date: / Time: / Guests:" table (Mail copies each cell on its own line or after a tab)
    const LABEL = (w) => new RegExp(`^\\s*(?:${w})\\b\\s*[:：]?\\s*(.*)$`, 'i');
    const valueAt = (k, re) => { const m = re.exec(lines[k] || ''); if (!m) return null; const v = m[1].replace(/^[|¦\s]+|[|¦\s]+$/g, ''), nx = (lines[k + 1] || '').replace(/^[|¦\s]+|[|¦\s]+$/g, ''); return v ? { v, a: k, b: k } : nx ? { v: nx, a: k, b: k + 1 } : null; };
    for (let i = 0; i < lines.length; i++) {
      if (used.has(i)) continue;
      const dv = valueAt(i, LABEL('(?:reservation |booking |dining )?date'));
      const d = dv && Parse.dates(dv.v)[0]?.iso;
      if (!d) continue;
      const around = lines.slice(Math.max(0, i - 20), i + 12).join('\n');
      if (!FOOD_RE.test(around) || HOTEL_RE.test(around) && !/\b(restaurant|dining|table)\b/i.test(around)) continue;
      const span = [dv.a, dv.b];
      let t = '', party = '';
      for (let k = Math.max(0, i - 6); k < Math.min(lines.length, i + 8); k++) {
        const tv = !t && valueAt(k, LABEL('(?:reservation |arrival )?time'));
        if (tv && times(tv.v)[0]) { t = times(tv.v)[0]; span.push(tv.a, tv.b); }
        const gv = !party && valueAt(k, LABEL('(?:numbers? of |no\\.? of )?(?:guests?|people|persons|pax|party size|covers|diners)'));
        if (gv && /\d/.test(gv.v)) { party = gv.v.replace(/\s+/g, ' '); span.push(gv.a, gv.b); }
        const nv = valueAt(k, LABEL('name'));
        if (nv && k < i) span.push(nv.a, nv.b);
      }
      const phone = (/(\+\d[\d\s-]{7,}\d)/.exec(around) || [])[1] || '', mail = ((/[\w.+-]+ ?@ ?[\w-]+(?:\.[\w-]+)+/.exec(around) || [])[0] || '').replace(/ /g, '');
      items.push({ sec: 'food', data: {
        title: (Parse.venue(around) || Parse.venue(lines.join('\n')) || 'Restaurant reservation').slice(0, 80), date: d, time: t, place: '', conf: conf(around), link: '',
        details: [party && 'Table for ' + party, phone && 'Tel ' + phone.trim(), mail].filter(Boolean).join(' · '),
      } });
      take(Math.min(...span), Math.max(...span));
    }

    // ---- restaurant reservations
    for (let i = 0; i < lines.length; i++) {
      if (used.has(i) || !FOOD_RE.test(lines[i]) || lines[i].length > 90) continue;
      const a = i; let b = i;
      for (let k = i + 1; k < Math.min(lines.length, i + 4) && lines[k].trim() && !flightCandidates(lines[k]).length && !HOTEL_RE.test(lines[k]) && !FOOD_RE.test(lines[k])
        && !(Parse.dates(lines[i]).length && Parse.dates(lines[k]).length) && !Parse.afterDate(lines[k].trim()); k++) b = k;   // the next day's plan is not part of this table
      const w = lines.slice(a, b + 1).join('\n');
      const d = Parse.dates(w)[0]?.iso || '';
      if (!d) continue;
      const more = lines.slice(a + 1, b + 1).map(tidy).filter(Boolean).join(' · ');
      const party = /(?:table for|for|party of)\s*(\d{1,2})\s*(people|persons|guests|pax)?/i.exec(w);
      items.push({ sec: 'food', data: { title: tidy(Parse.afterDate(tidy(lines[i])) || lines[i]).slice(0, 80), date: d, time: times(w)[0] || '', place: '', conf: conf(w), link: '', details: more || (party ? `Table for ${party[1]}` : '') } });
      take(a, b);
    }

    // ---- travel insurance
    if (/insurance/i.test(text) && /policy/i.test(text)) {
      const pi = lines.findIndex((l) => /policy\s*(?:no\.?|number|#)/i.test(l));
      const pol = pi >= 0 ? (/policy\s*(?:no\.?|number|#)?\s*[:#]?\s*([A-Z0-9][A-Z0-9-]{5,})/i.exec(lines[pi] + ' ' + (lines[pi + 1] || '')) || [])[1] || '' : '';
      const ii = lines.findIndex((l) => /insurance/i.test(l) && l.length < 80);
      const period = lines.findIndex((l) => /(period|cover|valid|effective|insured from|from)/i.test(l) && Parse.dates(l).length >= 2);
      const pd = period >= 0 ? Parse.dates(lines[period]).map((d) => d.iso) : [];
      const limits = []; let medical = '', phone = '';
      lines.forEach((l, k) => {
        if (used.has(k)) return;
        const mo = Parse.money(l);
        if (mo && /medical/i.test(l) && !medical) { medical = `${mo.currency} ${mo.amount.toLocaleString('en')}`; used.add(k); }
        else if (mo && /(evacuat|repatriat|death|disab|liabilit|baggage|cancel|delay)/i.test(l)) { limits.push(tidy(l)); used.add(k); }
        const ph = /(\+\d[\d\s-]{7,}\d)/.exec(l);
        if (ph && /(phone|tel|call|contact|assist|office|hotline)/i.test(l)) { phone = /24|emergency|assist|hotline/i.test(l) ? ph[1] : phone; if (!/24|emergency|assist|hotline/i.test(l)) limits.push('Office phone: ' + ph[1]); used.add(k); }
      });
      if (pol || ii >= 0) {
        [pi, ii, period].forEach((k) => k >= 0 && used.add(k));
        const plan = ii >= 0 && lines[ii + 1] && ii + 1 !== pi && ii + 1 !== period && lines[ii + 1].trim().length < 60 && /\p{L}{3}/u.test(lines[ii + 1]) && !Parse.money(lines[ii + 1]) ? (used.add(ii + 1), ' — ' + tidy(lines[ii + 1])) : '';
        items.push({ sec: 'health', data: { htype: 'travel', insurer: ii >= 0 ? tidy(lines[ii]) + plan : '', policy: pol, from: pd[0] || '', to: pd[1] || '', people: '', phone, medical, cancel: '', baggage: '', fileId: '', claim: limits.join('\n') }, private: true });
      }
    }

    // ---- loyalty numbers, e-tickets, PINs → private Documents items
    lines.forEach((l, k) => {
      let m = /(miles\s*&\s*smiles|royal orchid plus|skywards|flying blue|privilege club|executive club|asia miles|krisflyer|frequent fl[yi]er|loyalty|membership)\b[^\n]*?\b([A-Z]{0,3}\d{6,12})\b/i.exec(l);
      if (m) { items.push({ sec: 'doc', data: { text: m[1].replace(/\b\w/g, (c) => c.toUpperCase()).replace(/&\s*/, '&'), number: m[2] }, private: true }); used.add(k); return; }
      m = /\b(?:e-?ticket|ticket)\s*(?:number|no\.?|#)?\s*[:#]?\s*(\d{3}[ -]?\d{10}|\d{13}|\d{3}[ -]\d{10})\b/i.exec(l);
      if (m) { const al = (l.match(new RegExp(Object.values(AIRLINES).join('|'), 'i')) || [])[0] || TICKET_PREFIX[m[1].slice(0, 3)]; items.push({ sec: 'doc', data: { text: `${al ? al + ' ' : ''}e-ticket`, number: m[1] }, private: true }); used.add(k); return; }
      m = /\bPIN(?:\s*code)?\s*[:#]?\s*(\d{4,6})\b/.exec(l);
      if (m) { items.push({ sec: 'doc', data: { text: /booking\.com/i.test(text) ? 'Booking.com PIN' : 'PIN', number: m[1] }, private: true }); used.add(k); }
    });

    // ---- totals → expenses (off by default, so nothing is counted twice)
    lines.forEach((l, k) => {
      if (used.has(k) || !/\b(total|amount paid|grand total|you paid|fare)\b/i.test(l)) return;
      const mo = Parse.money(l); if (!mo) return;
      items.push({ sec: 'expense', data: { amount: mo.amount, currency: mo.currency, text: tidy(l).slice(0, 80) }, off: true }); used.add(k);
    });

    // ---- the rest: day plans, packing and lists as before; unclear lines are kept for a note
    const rest = lines.map((l, k) => used.has(k) ? '' : l).join('\n');
    const plain = rest.trim() ? Parse.note(rest) : { plan: [], bookings: [], packing: [], expenses: [], unsorted: [] };
    for (const x of plain.bookings) items.push({ sec: Parse.section(x.title, x.type), data: { ...x, type: x.type === 'activity' ? undefined : x.type } });
    for (const x of plain.plan) items.push({ sec: 'plan', data: x });
    for (const x of plain.packing) items.push({ sec: 'packing', data: x });
    for (const x of plain.expenses) items.push({ sec: 'expense', data: x, off: true });
    const first = lines.find((l) => l.trim()) || '';
    const name = first && !/^\s*(dear|hi|hello|good (morning|afternoon|evening))\b/i.test(first) && !flightCandidates(first).length && !CONF_RE.test(first) && first.length < 60 && !HOTEL_RE.test(first) ? tidy(first.replace(/^#+\s*/, '')) : '';
    const ds = items.flatMap((x) => [x.data.date, x.data.endDate]).concat([plain.start, plain.end]).filter((d) => /^\d{4}-/.test(d || '')).sort();
    const unsorted = [...(plain.name && plain.name !== 'Imported trip' && rest.trim() ? [plain.name] : []), ...plain.unsorted].filter((l) => l !== name && /\p{L}{2}/u.test(l));
    return { name, start: ds[0] || plain.start || '', end: ds[ds.length - 1] || plain.end || '', items, unsorted };
  }
  return { run, times, bookings, personal, houseNumber, readLines, sameAddress, evenOut };
})();
