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
check('airline app: the date sits above a blank line', `Booking reference: QHDXAB\nOUTBOUND\n\n25 Dec 2026\n\nCairo to Dubai EK0922\n\nCAI 03 hours 45 minutes DXB\n\n16:30 22:15\n\nTerminal 2 Terminal 3`, T, [{ sec: 'transport', title: 'EK922 Cairo → Dubai', date: '2026-12-25', time: '16:30', endTime: '22:15', conf: 'QHDXAB' }]);
check('ticket table read row by row: the terminal that starts its line is the departure', `Booking ref : 7MWPKK\nHURGHADA HURGHADA\tCAIRO CAIRO INTL\tSM33\t15:35\t17:15\nINTL.\tTerminal: 3\t19Feb2027\t19Feb2027\nTerminal: 2\nClass: Y`, T, [{ sec: 'transport', title: 'SM33 Hurghada → Cairo', date: '2027-02-19', time: '15:35', endTime: '17:15', place: 'Dep T2 · Arr T3' }]);
check('the day the ticket was issued, on the line above the first flight, is not the flight date', `Booking ref: 7MWPKK\tSample sales office\nAgent Info: 1234AB\tDate: 02Dec2026\nHURGHADA HURGHADA INTL.\tCAIRO CAIRO INTL\tSM33\t12:10\t13:25\nTerminal: 2\tTerminal: 3\t25Dec(Fri)\t25Dec(Fri)\nClass: Y\nCAIRO CAIRO INTL\tHURGHADA HURGHADA INTL. SM32\t10:20\t11:20\nTerminal: 3\tTerminal: 2\t03Jan(Sun)\t03Jan(Sun)`, '2026-12-25', [{ sec: 'transport', title: 'SM33 Hurghada → Cairo', date: '2026-12-25', time: '12:10', endTime: '13:25', conf: '7MWPKK', place: 'Dep T2 · Arr T3' }, { title: 'SM32 Cairo → Hurghada', date: '2027-01-03', time: '10:20', endTime: '11:20' }]);
check('terminals on their own lines in order stay in order', `Booking ref : 7MWPKK\nCAIRO CAIRO INTL\tHURGHADA HURGHADA\tSM32\t13:20\t14:50\nTerminal: 3\tINTL.\t01Mar2027\t01Mar2027\nTerminal: 2`, '2027-02-19', [{ sec: 'transport', title: 'SM32 Cairo → Hurghada', date: '2027-03-01', place: 'Dep T3 · Arr T2' }]);
check('stay laid out as a form, read in two columns (Agoda)', `agoda\tBooking Confirmation\nBooking ID :\t2067700000\tNumber of Rooms:\t1\nClient :\tSample Guest\nPremium King Room\nProperty :\t(Sample\nhin:\tGarden Point Bangkok)\nAddress :\t100 Sample Road, #15, Ngan,\nProperty Contact Number :\nArrival :\tDeparture :\nlagu:\tFebruary 25, 2027\tFebruary 28, 2027\nMasterCard\nBooked And Payable Through :\nAgoda Company Pte, Ltd.`, '2027-02-19', [{ sec: 'housing', title: 'Sample Garden Point Bangkok', place: '100 Sample Road', date: '2027-02-25', endDate: '2027-02-28', conf: '2067700000', details: 'Premium King Room · Booked via Agoda' }]);
check('stay form with the dates beside their labels', `Property: Hotel Sample Bay\nCheck-in: 3 Mar 2027\nCheck-out: 5 Mar 2027\nBooking number: 55512345`, '2027-02-19', [{ sec: 'housing', title: 'Hotel Sample Bay', date: '2027-03-03', endDate: '2027-03-05', conf: '55512345' }]);
// ---- every section's picture button: stays that are not hotels, event and museum tickets, rental cars (made-up samples)
check('picture button: airbnb', 'airbnb\nYour reservation is confirmed\nCosy Harbour Flat near the Market\nEntire home hosted by Anna\nCheck-in\tCheckout\nSat, Dec 26\tWed, Dec 30\n3:00 PM\t11:00 AM\nAddress\n14 Mill Street, Riverside\nGuests\n2 guests\nConfirmation code\nHMABC12345\nTotal $540.00', '2026-12-25', [{ sec: 'housing', type: 'apartment', title: 'Cosy Harbour Flat near the Market', place: '14 Mill Street, Riverside', date: '2026-12-26', time: '15:00', endDate: '2026-12-30', endTime: '11:00', conf: 'HMABC12345' }]);
check('picture button: airbnb2', 'Reservation confirmed\nYou’re going to Riverside!\nSunny studio with balcony\nEntire home/apt\nCheck-in\nSaturday, 26 December 2026\n15:00\nCheckout\nWednesday, 30 December 2026\n11:00\nConfirmation code HMXYZ98765\nAirbnb, Inc.', '2026-12-25', [{ sec: 'housing', type: 'apartment', title: 'Sunny studio with balcony', date: '2026-12-26', time: '15:00', endDate: '2026-12-30', endTime: '11:00', conf: 'HMXYZ98765' }]);
check('picture button: guesthouse', 'Booking.com\nYour booking is confirmed\nCasa Verde\nAddress: 5 Rue Sample, 1010 Vienna\nCheck-in: Sat 26 Dec 2026 (14:00 - 20:00)\nCheck-out: Tue 29 Dec 2026 (until 11:00)\nConfirmation number: 4012552118', '2026-12-25', [{ sec: 'housing', title: 'Casa Verde', place: '5 Rue Sample, 1010 Vienna', date: '2026-12-26', endDate: '2026-12-29', conf: '4012552118' }]);
check('picture button: apt', 'Sample Bay Serviced Apartments\nCheck-in: 26 Dec 2026\nCheck-out: 29 Dec 2026\nBooking number: 55512345', '2026-12-25', [{ sec: 'housing', type: 'apartment', title: 'Sample Bay Serviced Apartments', date: '2026-12-26', endDate: '2026-12-29', conf: '55512345' }]);
check('picture button: vrbo', 'Vrbo\nBooking confirmed\nOlive Grove Villa\nArrive\tDepart\nArrival: Dec 26, 2026\tDeparture: Jan 2, 2027\nReservation ID: HA-7XK2L9', '2026-12-25', [{ sec: 'housing', type: 'apartment', title: 'Olive Grove Villa', date: '2026-12-26', endDate: '2027-01-02' }]);
check('picture button: hotelTab', 'Booking confirmation\nCONFIRMATION NUMBER: 4012.552.118\nPIN CODE: 1234\nHotel Sample Bay\nAddress: 14 Mill Street, Riverside\nCHECK-IN\tCHECK-OUT\tROOMS\tNIGHTS\n26\t30\t1\t4\nDECEMBER\tDECEMBER\nSaturday\tWednesday', '2026-12-25', [{ sec: 'housing', title: 'Hotel Sample Bay', date: '2026-12-26', endDate: '2026-12-30', conf: '4012552118' }]);
check('picture button: event', 'E-TICKET\nSample Symphony Orchestra\nNew Year Concert\nSample Concert Hall, 8 Museum Road\nThu 31 Dec 2026 20:00\nRow F Seat 12\nOrder number: TX48213377\nAdmit one', '2026-12-25', [{ sec: 'activities', title: 'Sample Symphony Orchestra · New Year Concert', place: 'Sample Concert Hall, 8 Museum Road', date: '2026-12-31', time: '20:00', conf: 'TX48213377', details: /Row F Seat 12/ }]);
check('picture button: event2', 'Ticketmaster\nOrder # 12-34567/HKG\nThe Lion King\nLyric Theatre\nWed, Dec 30, 2026 7:30 PM\nSection A, Row 4, Seat 11-12\n2 tickets', '2026-12-25', [{ sec: 'activities', title: 'The Lion King', place: 'Lyric Theatre', date: '2026-12-30', time: '19:30' }]);
check('picture button: museum', 'Admission ticket\nM Sample Museum\nVisit date: 29/12/2026\nEntry time 10:30\n2 x Adult\nBooking reference: MS12345', '2026-12-25', [{ sec: 'activities', title: 'M Sample Museum', date: '2026-12-29', time: '10:30', conf: 'MS12345' }]);
check('picture button: attraction', 'Klook\nYour booking is confirmed\nPeak Tram Sky Pass\nDate: 28 Dec 2026\nTime: 17:00\n2 x Adult\nBooking ID: ABC123456', '2026-12-25', [{ sec: 'activities', title: 'Peak Tram Sky Pass', date: '2026-12-28', time: '17:00', conf: 'ABC123456' }]);
check('picture button: car', 'Hertz\nYour reservation is confirmed\nConfirmation number: K1234567890\nPick-up: 27 Dec 2026 10:00\nSample Airport Terminal 1\nDrop-off: 30 Dec 2026 10:00\nToyota Corolla or similar', '2026-12-25', [{ sec: 'car', title: 'Hertz', place: 'Sample Airport Terminal 1', date: '2026-12-27', time: '10:00', endDate: '2026-12-30', endTime: '10:00', conf: 'K1234567890' }]);
check('picture button: a visit registration, its title and reference over two lines', 'Sample Hill\nMonastery\n\nRegistration\nConfirmation:\nVisit to Sample Hill\nMonastery\nRegistration Reference\nNumber: P123456\nDate of Visit: 2026-12-28\nEntry Time: 13:30\nTotal Number of Visitor(s):\n3', '2026-12-25', [{ sec: 'activities', title: 'Sample Hill Monastery', date: '2026-12-28', time: '13:30', conf: 'P123456' }]);
check('passport page gives nothing', `PASSPORT\nSurname DOE\nNationality EGYPTIAN\nDate of birth 01 JAN 1980\nP<EGYDOE<<JOHN<<<<<<<<<<<<<<`, T, []);
check('a photo of something else gives nothing', `OL CY\nWelcome\n| 77`, T, []);
check('a screen titled Booking with no details gives nothing', `Booking\nPlease wait`, T, []);
// ---- a house number followed by a character the reader does not know ("18號" → "185%"), and scraps of a map.
// Sizes and positions as measured on a screenshot at several scales; the street is made up.
const assert = (ok, name, extra = '') => { console.log(ok ? 'ok ' : 'BAD', '-', name, ok ? '' : extra); if (!ok) bad++; };
// ---- a page with a grey band: the band turns white, its letters stay dark; a plain page or a dark screen is left alone
{
  const W = 400, H = 400, page = (bg, ink, band) => { const px = new Uint8ClampedArray(W * H * 4).fill(255); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; px[i] = px[i + 1] = px[i + 2] = x % 8 === 0 && y % 20 < 10 ? ink : band && y >= 150 && y < 230 ? band : bg; } return px; };
  const at = (px, x, y) => px[(y * W + x) * 4];
  const a = page(225, 40, 140), b = page(225, 40), c = page(20, 230, 60);
  assert(Extract.evenOut(a, W, H) && at(a, 4, 190) > 240 && at(a, 8, 185) < 60 && at(a, 4, 50) > 240, 'a grey band is taken out', [at(a, 4, 190), at(a, 8, 185)].join());
  assert(!Extract.evenOut(b, W, H) && at(b, 4, 50) === 225, 'a plain page is left as it is');
  assert(!Extract.evenOut(c, W, H) && at(c, 4, 50) === 20, 'a dark screen is left as it is');
}
const word = ([text, confidence, x0, y0, x1, y1]) => ({ text, confidence, bbox: { x0, y0, x1, y1 } });
const line = (ws) => ({ words: ws.map(word), bbox: { x0: ws[0][2], y0: ws[0][3], x1: ws[ws.length - 1][4], y1: ws[ws.length - 1][5] } });
const page = (icon, num, rest, l2) => [line([['17', 94, 101, 10, 166, 57], ['Your', 89, 219, 12, 327, 52], ['reservation', 95, 344, 12, 611, 52]]), line([['DEC', 34, 108, 70, 160, 91], ['Thu', 84, 222, 70, 286, 94], ['20:00', 93, 318, 70, 402, 94], ['Party', 96, 512, 70, 590, 101], ['of', 96, 603, 70, 631, 94], ['2', 96, 645, 70, 661, 94]]),
  line([['Blue', 96, 102, 200, 279, 239], ['Anchor', 96, 297, 200, 494, 239], ['Restaurant', 96, 514, 200, 772, 239]]), line([icon, num, ...rest]), line(l2)];
const SIZES = {
  '60%': page(['[$3', 13, 52, 659, 90, 697], ['188%', 22, 114, 665, 156, 684], [['Bell', 96, 163, 667, 207, 686], ['Lane', 96, 215, 667, 259, 686], ['St,', 96, 266, 667, 288, 685], ['Old', 96, 296, 667, 391, 686], ['Town,', 96, 398, 667, 433, 686]], [['Sample', 96, 114, 697, 215, 716], ['Island', 96, 224, 696, 392, 716], ['pre', 44, 466, 685, 503, 729], ['EEN', 50, 549, 708, 594, 719]]),
  '100%': page(['4', 5, 93, 1106, 143, 1155], ['18%%', 37, 189, 1109, 259, 1140], [['Bell', 96, 271, 1112, 345, 1144], ['Lane', 96, 359, 1112, 431, 1144], ['St,', 96, 444, 1112, 480, 1141], ['Old', 96, 493, 1112, 651, 1144], ['Town,', 96, 664, 1112, 722, 1144], ['y', 17, 835, 1124, 839, 1128]], [['Sample', 96, 189, 1161, 358, 1193], ['Island', 94, 373, 1160, 653, 1193], ['pL', 24, 776, 1146, 839, 1212], ['10', 90, 913, 1180, 989, 1198]]),
  '120%': page(['4s', 15, 112, 1323, 175, 1390], ['185%', 77, 227, 1330, 311, 1368], [['Bell', 96, 325, 1334, 414, 1373], ['Lane', 96, 431, 1334, 517, 1373], ['St,', 96, 532, 1334, 576, 1370], ['Old', 95, 592, 1334, 781, 1373], ['Town,', 12, 796, 1334, 866, 1373]], [['Sample', 96, 227, 1393, 429, 1432], ['Island', 94, 448, 1392, 784, 1432], ['10', 93, 931, 1376, 1006, 1410]]),
};
for (const [k, ls] of Object.entries(SIZES)) {
  const r = Extract.readLines(ls), b = Extract.bookings(r.clean, T)[0], d = r.doubts[0];
  assert(b?.data.place === '18 Bell Lane St, Old Town, Sample Island' && b.data.details === 'Table for 2', `address at ${k}: right number, nothing from the map`, JSON.stringify(b));
  assert(r.doubts.length === 1 && !d.sure && d.pick === '18', `the number at ${k} is marked for checking`, JSON.stringify(r.doubts));
}
assert(Extract.houseNumber('188%', 88, 31).pick === '188', 'a real 188 followed by that character keeps its three digits');
assert(Extract.houseNumber('188', 50, 24) === null, 'a plain number is not doubtful by itself');
check('the character itself, in pasted text', 'Your reservation\n17 Dec 20:00\nParty of 2\nBlue Anchor Restaurant\n18號 Bell Lane St, Old Town', T, [{ place: '18 Bell Lane St, Old Town' }]);

// ---- already on the trip? (sec-pics.js, with the little it needs from app.js)
const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const need = ['const TODO_GENERIC', 'const todoWords', 'const toDate', 'const daysBetween'].map((s) => app.split('\n').find((l) => l.startsWith(s)));
Object.assign(ctx, { document: { addEventListener() {} } });
vm.runInContext(need.join('\n') + '\n' + fs.readFileSync(path.join(__dirname, '..', 'sec-pics.js'), 'utf8') + '\nthis.Pics = Pics;', ctx);
const { Pics } = ctx;
const planned = { id: 'p', title: 'Blue Anchor', date: '2026-12-18', time: '19:00', place: '', conf: '', details: 'NOT BOOKED — call ahead' };
const trip = (...food) => ({ data: { food, itinerary: [] } });
const booked = { title: 'BLUE ANCHOR SEAFOOD RESTAURANT', date: '2026-12-17', time: '20:00', place: '18 Bell Lane St, Old Town', conf: '', details: 'Table for 2' };
assert(Pics.existing(trip(planned), 'food', booked)?.id === 'p', 'a booking finds the planned place under a shorter name, another day and time');
assert(!Pics.existing(trip({ ...planned, title: 'Green Garden' }), 'food', booked), 'another restaurant is not taken for it');
assert(!Pics.existing(trip({ ...planned, conf: 'AA11111' }), 'food', { ...booked, conf: 'BB22222' }), 'two reservation numbers are two bookings');
assert(Pics.existing(trip({ ...planned, title: 'Dinner by the sea', place: '18 Bell Lane Street' }), 'food', booked)?.byAddress, 'the same address under another name is found, and marked as such');
assert(!Pics.existing(trip({ ...planned, title: 'Dinner by the sea', place: '20 Bell Lane Street' }), 'food', booked), 'another number in the street is another place');
assert(!Pics.existing(trip(planned), 'food', booked, new Set(['p'])), 'one planned entry is used for one booking only');
let m = Pics.merged(planned, booked);
assert(m.date === '2026-12-17' && m.time === '20:00' && m.place === booked.place && m.details === 'call ahead · Table for 2', 'updating takes the new date, time, address and party, and drops “not booked”', JSON.stringify(m));
m = Pics.merged({ ...planned, place: '18 Bell Lane St, Old Town' }, { ...booked, place: '185 Bell Lane St, Old Town, Sample Island' });
assert(m.place === '18 Bell Lane St, Old Town', 'an address that differs only in the number does not replace the one that was there', m.place);
const mail = Extract.bookings('Dear Guest,\nThank you for your reservation at Green Garden Restaurant.\nName\tA. Sample\nDate\t16 Dec 2026\nTime\t7:00 pm\nNumbers of Guests\t2 adults\nWe look forward to your visit.', T)[0];
m = mail && Pics.merged({ ...planned, title: 'Green Garden', date: '2026-12-16', time: '', details: '' }, mail.data);
assert(mail?.sec === 'food' && Pics.existing(trip(planned, { ...planned, id: 'g', title: 'Green Garden', time: '' }), 'food', mail.data)?.id === 'g' && m.time === '19:00' && /2/.test(m.details), 'a confirmation laid out as a table fills in the time of the planned entry', JSON.stringify(mail));

// ---- hotel addresses written the European way (street name, then number; postcode before the city)
const V = '2027-04-09';
check('hotel PDF: street then number, postcode and city', 'Booking confirmation\nHotel Sample Wien\nPhilharmoniker Strasse 4, 1010 Vienna, Austria\nCheck-in: Friday, 9 April 2027 from 15:00\nCheck-out: Tuesday, 13 April 2027 until 12:00\nConfirmation number: 4812773105\n1 room, 2 guests, Deluxe Double Room\nTotal price: EUR 1,640.00', V,
  [{ sec: 'housing', title: 'Hotel Sample Wien', place: 'Philharmoniker Strasse 4, 1010 Vienna, Austria', date: '2027-04-09', endDate: '2027-04-13' }]);
check('hotel with an "Address:" line and a joined street word', 'Hotel Sample Ring\nAddress: Kärntner Straße 38, 1010 Wien\nCheck-in: 9 Apr 2027\nCheck-out: 13 Apr 2027\nBooking number: AB12345', V,
  [{ sec: 'housing', place: 'Kärntner Straße 38, 1010 Wien' }]);
check('Budapest hotel: "út" street', 'Sample Hotel Budapest\nAndrássy út 2, 1061 Budapest, Hungary\nCheck-in: 13 April 2027\nCheck-out: 17 April 2027\nConfirmation: HB98765', '2027-04-13',
  [{ sec: 'housing', place: 'Andrássy út 2, 1061 Budapest, Hungary' }]);
check('hotel: English address still read', 'Sample Harbour Hotel\n12 Harbour Road, Old Town\nCheck-in: 26 Dec 2026\nCheck-out: 2 Jan 2027\nConfirmation number: 82678893', T,
  [{ sec: 'housing', place: '12 Harbour Road, Old Town' }]);
check('hotel: no address given stays empty (the room or price line is not taken)', 'Hotel Sample Plaza\nCheck-in: 9 April 2027\nCheck-out: 13 April 2027\nConfirmation number: 55512345\n1 room, 2 guests, Deluxe Double Room\nTotal price: EUR 1,640.00', V,
  [{ sec: 'housing', place: '' }]);

// ---- flights from an airline app screenshot: a blank line between blocks, times between the airport codes
const H = '2026-12-26';
check('airline app: codes with times on one line, blank line after the flight number', 'Sample Airways\nReservation code: XK7Q2P\nTK71 Fri, 2 Jan 2027\n\nHKG 23:50 -> IST 06:15\nHong Kong Istanbul\nEconomy - 2 x 23 kg', H,
  [{ sec: 'transport', type: 'flight', from: 'Hong Kong (HKG)', to: 'Istanbul (IST)', date: '2027-01-02', time: '23:50', endDate: '2027-01-03', endTime: '06:15', conf: 'XK7Q2P' }]);
check('airline app: each code above its time', 'TK686 · 3 Jan 2027\nIST\n22:25\nCAI\n23:55\nBooking code XK7Q2P', H,
  [{ sec: 'transport', from: 'Istanbul (IST)', to: 'Cairo (CAI)', date: '2027-01-03', time: '22:25', endTime: '23:55' }]);

// ---- e-ticket receipt: airports by name, dates as 25Dec(Fri), an issuing office "near national hotel" (not a stay)
const ET = 'SAMPLEAIR\nPassenger: SAMPLE NAME MR (ADT) Issuing office:\nBooking ref: XS49FO Hurghada sales office, Tourism center..near national\nTicket number: 077 1234567890 hotel, Hurghada\nAgent Info: 1234AB HRGMS0100 Date: 20Aug2026\nELECTRONIC TICKET RECEIPT\nFrom To Flight Departure Arrival Last check-in\nHURGHADA HURGHADA INTL. CAIRO CAIRO INTL MS45 07:55 09:05\nTerminal: 2 Terminal: 3 25Dec(Fri) 25Dec(Fri)\nClass: Y Booking status: OK Baggage: 1PC Duration: 01:10\nCAIRO CAIRO INTL HURGHADA HURGHADA INTL. MS46 10:20 11:20\nTerminal: 3 Terminal: 2 04Jan(Mon) 04Jan(Mon)\nClass: Y Booking status: OK Baggage: 1PC Duration: 01:00\nFare: EGP 5726.00';
check('e-ticket receipt: two flights by airport name, no hotel', ET, '2026-12-20', [
  { sec: 'transport', from: 'Hurghada (HRG)', to: 'Cairo (CAI)', date: '2026-12-25', time: '07:55', endTime: '09:05', conf: 'XS49FO', place: 'Dep T2 · Arr T3' },
  { sec: 'transport', from: 'Cairo (CAI)', to: 'Hurghada (HRG)', date: '2027-01-04', time: '10:20', endTime: '11:20', conf: 'XS49FO' }]);
assert(!Extract.run(ET).items.some((x) => x.sec === 'housing'), 'an issuing office "near national hotel" is not a hotel stay');
assert(Extract.run('Grand Sample Hotel\nCheck-in: 25 Dec 2026\nCheck-out: 28 Dec 2026\nConfirmation: 12345678').items.some((x) => x.sec === 'housing'), 'a real hotel is still read');

// ---- found in review (v92)
assert(!Extract.run('Flight MS777 12 Dec 2026\nDEP 10:20 Cairo\nARR 14:05 Rome').items.some((x) => x.sec === 'transport' && /DEP|ARR/.test(x.data.from + x.data.to)), 'DEP / ARR labels before times are not airports');
check('a hotel below a "near …" line keeps its name', 'Your stay near the old town\nSample Grand Hotel\nCheck-in: 26 Dec 2026\nCheck-out: 28 Dec 2026\nConfirmation: 12345678', T, [{ sec: 'housing', title: 'Sample Grand Hotel' }]);
assert(!ctx.Parse.dates('Room 2Jun').length && ctx.Parse.dates('25Dec(Fri)').length === 1 && ctx.Parse.dates('20Aug2026').length === 1, 'dates without a space only with a year or "(Day)"');

// ---- the cleaned text can lose the departure time beside the plane icon: the full text fills it in
{
  const clean = 'Booking reference: GSIJPS\nOUTBOUND\n19 Feb 2027\nCairo to Dubai\tEK0924\nCAI\t03 hours 15 minutes\tDXB\n00:40\n+1 day\nTerminal 2\tTerminal 3';
  const text = clean.replace('\n00:40', '\n19:25 00:40');
  const f = Pics.found({ clean, text }, '2027-02-19')[0]?.data || {};
  assert(f.time === '19:25' && f.endTime === '00:40' && f.date === '2027-02-19' && f.endDate === '2027-02-20', 'a departure time left out of the cleaned text is taken from the full text', JSON.stringify(f));
}
// ---- a picture of bookings already on the trip (Pics.known): the right flights, and only those
{
  const F = (id, title, from, to, date, conf = '') => ({ id, title, from, to, date, conf, fileIds: [] });
  const hk = { transport: [F('ms45', 'MS45 Hurghada → Cairo', 'Hurghada (HRG)', 'Cairo (CAI)', '2026-12-25', 'XS49FO'), F('tk7880', 'TK7880 Cairo → Istanbul', 'Cairo (CAI)', 'Istanbul (IST)', '2026-12-25', 'U8M4GX'),
    F('tk70', 'TK70 Istanbul → Hong Kong', 'Istanbul (IST)', 'Hong Kong (HKG)', '2026-12-26'), F('tg638', 'TG638 Bangkok → Hong Kong', 'Bangkok Suvarnabhumi (BKK)', 'Hong Kong (HKG)', '2026-12-26', 'EB4ZXC'),
    F('tk171', 'TK171 Hong Kong → Istanbul', 'Hong Kong (HKG)', 'Istanbul (IST)', '2027-01-02'), F('tg601', 'TG601 Hong Kong → Bangkok', 'Hong Kong (HKG)', 'Bangkok (BKK)', '2027-01-02', 'EB4ZXC'),
    F('tk686', 'TK686 Istanbul → Cairo', 'Istanbul (IST)', 'Cairo (CAI)', '2027-01-03'), F('ms46', 'MS46 Cairo → Hurghada', 'Cairo (CAI)', 'Hurghada (HRG)', '2027-01-04', 'XS49FO')], housing: [], food: [], activities: [], car: [] };
  Object.assign(ctx, { getTrip: () => ({ data: hk }), addDays: (iso, n) => { const d = new Date(iso + 'T12:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); } });
  const ids = (text) => Pics.known('t', [{ text }]).map((m) => m.id).sort().join(' ');
  assert(ids('TG638 EB4ZXC Economy 26 Dec 2026\nTG601 EB4ZXC Economy 02 Jan 2027') === 'tg601 tg638', 'Thai app: both Thai flights');
  assert(ids('Reservation code (PNR):\nDEC\n25 2026 CAI IST HKG\n14:20 +1 day(s) 17:05\nJAN\n2 2027 HKG IST CAI\n09:45 +1 day(s) 23:55') === 'tk171 tk686 tk70 tk7880', 'Turkish app, month above the day: all four legs');
  assert(ids('Booking ref: Y S49F0\nM845 07:55 25Dec(Fri)\nMSe A020 04Jan(Mon)') === 'ms45 ms46', 'a blurred paper ticket: both EgyptAir flights by reference and day');
  assert(ids('MS48 Cairo → Luxor 9 Feb 2027\nBooking ref: QQ12345') === '', 'another flight number that only looks alike (MS48 for MS45) is not matched');
  // a changed booking: the old e-ticket (EK375 / EK923) names other flights, the new one (EK385 / EK927) these
  const bk = { transport: [F('ek924', 'EK924 Cairo → Dubai', 'Cairo (CAI)', 'Dubai (DXB)', '2027-02-19', 'GSIJPS'), F('ek376', 'EK376 Dubai → Bangkok', 'Dubai (DXB)', 'Bangkok (BKK)', '2027-02-20'),
    F('ek385', 'EK385 Bangkok → Dubai', 'Bangkok (BKK)', 'Dubai (DXB)', '2027-03-01'), F('ek927', 'EK927 Dubai → Cairo', 'Dubai (DXB)', 'Cairo (CAI)', '2027-03-01')], housing: [], food: [], activities: [], car: [] };
  ctx.getTrip = () => ({ data: bk });
  const ref = 'Your booking reference: GSIJPS\n';
  assert(ids(ref + 'Flight EK 0375 Departure 01Mar2027 09:25 BANGKOK\nFlight EK 0923 Departure 01Mar2027 15:00 DUBAI') === '', 'an old e-ticket for a changed flight (same reference, same day, other flight numbers) is not matched');
  assert(ids(ref + 'Flight EK385 Departure 01Mar2027 01:05 BANGKOK\nFlight EK927 Departure 01Mar2027 08:10 DUBAI') === 'ek385 ek927', 'the new e-ticket: the return flights only');
  assert(ids('01 Mar 2027\nBangkok to Dubai EK0385\nBKK 01:05 04:55 DXB') === 'ek385', 'the app prints EK0385 for EK385');
}
process.exit(bad ? 1 : 0);
