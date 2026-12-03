// Reading a booking from the text of a screenshot (what the on-device reader returns). Run: node test/read-booking.js
const fs = require('fs'), vm = require('vm'), path = require('path');
const ctx = vm.createContext({ console });
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'importer.js'), 'utf8') + '\nthis.Parse = Parse; this.Extract = Extract;', ctx);
const { Extract } = ctx;
let bad = 0;
const check = (name, text, start, want) => {
  const got = Extract.bookings(text, start);
  const errs = [];
  if (want.length !== got.length) errs.push(`${got.length} bookings, wanted ${want.length}`);
  want.forEach((w, i) => { const g = got[i]; if (!g) return; for (const [k, v] of Object.entries(w)) { const a = k === 'sec' ? g.sec : g.data[k]; if (v instanceof RegExp ? !v.test(a || '') : a !== v) errs.push(`${k}: ${JSON.stringify(a)} wanted ${v}`); } });
  console.log(errs.length ? 'BAD' : 'ok ', '-', name, errs.join(' | ')); if (errs.length) { bad++; console.log(JSON.stringify(got)); }
};
const T = '2026-12-14';
check('Google reservation card, as read from the picture', `< Booking
17 Your reservation
DEC Thu - 20:00 CET - Party of 2
OL CY, 77 |
Blue Anchor Seafood Restaurant
4.5 % % (249)
Italian Restaurant
. 78 X
CALL MODIFY CANCEL
18%% Harbour St, Old Town,
Sample Island, Sampleland
Cancellation Policy
If you can't make it to your reservation, please
cancel your reservation in advance.
In partnership with bookings
google.com`, T, [{ sec: 'food', title: 'Blue Anchor Seafood Restaurant', date: '2026-12-17', time: '20:00', place: '18 Harbour St, Old Town, Sample Island, Sampleland', details: 'Table for 2', conf: '' }]);
check('a January date on a New Year trip is in the next year', '2 Your reservation\nJAN Sat · 19:30 · Party of 4\nCasa 45\n4.4 ***** (3,120)\nItalian Restaurant\n4 Market Rd, Centre, Sampleland', T, [{ title: 'Casa 45', date: '2027-01-02', time: '19:30', place: '4 Market Rd, Centre, Sampleland', details: 'Table for 4' }]);
check('OpenTable confirmation', `Reservation confirmed
Da Mario al 29
Table for 2 people
Sat, Dec 26 at 7:30 PM
Confirmation #2110045678
Via dei Fiori 29, Rome, 00100`, T, [{ sec: 'food', title: 'Da Mario al 29', date: '2026-12-26', time: '19:30', conf: '2110045678', details: 'Table for 2', place: /^Via dei Fiori 29, Rome/ }]);
check('sentence style', `You're all set! Your table at Songbird is confirmed\nSunday 27 December 2026, 8:15pm\n3 guests\n154-158 Mill Street, Riverside`, T, [{ sec: 'food', title: 'Songbird', date: '2026-12-27', time: '20:15', details: 'Table for 3', place: '154-158 Mill Street, Riverside' }]);
check('tour booking', `Your booking is confirmed\nCastle Tour and Gardens\n4.6 ***** (812)\nTue 22 Dec 2026 10:00\n2 adults\nBooking reference: TUR482913`, T, [{ sec: 'activities', title: 'Castle Tour and Gardens', date: '2026-12-22', time: '10:00', conf: 'TUR482913' }]);
check('restaurant letter with a table', `Dear Guest,\nThank you for choosing Green Garden Restaurant.\nYour reservation is confirmed.\nDate: 18 Dec 2026\nTime: 19:00\nGuests: 2\nTel +00 555 0100 20`, T, [{ sec: 'food', title: /Green Garden Restaurant/, date: '2026-12-18', time: '19:00' }]);
check('e-ticket', `Booking reference: ABC123\nLH123 Rome (FCO) → London (LHR)\n2 Jan 2027 20:15 - 22:15`, T, [{ sec: 'transport', date: '2027-01-02', time: '20:15', conf: 'ABC123' }]);
check('hotel', `Hotel Sample Palace\nConfirmation number: 73920183\nCheck-in: 14 Dec 2026 15:00\nCheck-out: 2 Jan 2027 12:00`, T, [{ sec: 'housing', date: '2026-12-14', endDate: '2027-01-02', conf: '73920183' }]);
check('passport page gives nothing', `PASSPORT\nSurname DOE\nNationality EGYPTIAN\nDate of birth 01 JAN 1980\nP<EGYDOE<<JOHN<<<<<<<<<<<<<<`, T, []);
check('a photo of something else gives nothing', `OL CY\nWelcome\n| 77`, T, []);
check('a screen titled Booking with no details gives nothing', `Booking\nPlease wait`, T, []);
process.exit(bad ? 1 : 0);
