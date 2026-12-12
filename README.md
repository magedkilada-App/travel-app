# Trips

A personal travel app that replaces trip notes in Apple Notes. It is an installable web app (PWA): it goes on the Home Screen of iPhone and iPad, and in the Dock on a Mac, and works offline.

A trip opens with a cover photo of the destination and three groups of tiles. Each tile shows a one-line status. Anyone can tuck away a tile or a whole group; that only changes their own view.

- **Getting around and staying**: **Itinerary** (one card per day, everything dated in time order, with weather and directions), **Transportation**, **Car rental & parking** (rental details, "I parked here", paid-until countdown), **Flight tracking** (flights from Transportation with Flightradar24 / FlightAware / Google links, countdown, terminal and gate), **Housing**, **Activities**, **Food**, **Map** (Leaflet + OpenStreetMap; opens places in Apple or Google Maps by personal choice), **Weather** (Open-Meteo forecast up to ~16 days, typical weather beyond).
- **Lists**: **To-do**, **Packing** (templates, weather suggestions you add with a tap), **Shopping** (one-tap "log as expense"), **Notes**, **Local tips & phrases** (typed by members; "Show large" fills the screen; no machine translation).
- **Paperwork and money**: **Documents** (per-traveller checklist, expiry warnings; passports, IDs, visas and health papers private by default), **Health & insurance** (no medical advice), **Expenses** (any currency, balances, fewest-transfers settle-up; a tally only), **Currency** converter.
- **Calendar** (header button): day list on phones, week/month grid on iPad and Mac, .ics export; Google Calendar users import the .ics.

The trips list starts with a countdown card for the next trip. An optional number on the app icon shows the days left; it updates only when the app opens.

Trips can be **shared**. The owner sends an invite link; whoever opens it types their name and can then see and edit the trip, live on their own devices. The owner can remove people or cancel links. **My people** lists everyone you share or shared a trip with, so the owner can add them to another trip with a tick (needs `supabase/add-people.sql`, below).

**Languages.** English or ไทย (Thai), chosen per device under **Settings → Language** or on the invite screen. The owner can pick the invitee's language under **Share** before creating the link. The app's own text is swapped for Thai as it appears on screen (`i18n.js`, phrases in `i18n-th.js`); what people type stays as typed. The Thai is machine-assisted, so corrections from a Thai speaker are welcome.

**Pictures of bookings fill themselves in.** A screenshot or photo of a reservation, ticket or hotel booking, added in its section (the blue 📷 button at the top: a ticket, a place to stay, a restaurant reservation, an event ticket, a car booking), on a booking form, under Documents or through Import, is read on the device (Tesseract.js; only the reader itself is downloaded, about 5 MB once). The app shows the booking filled in, in the right section, for one confirming tap, and keeps the picture attached. A missing year comes from the trip's dates. If the trip already has that place, it offers to update it and shows the old and new values, takes out "not booked yet", and then offers to tick the matching to-do. Passports, IDs, visas, insurance and health papers are not read this way. The same choice (update it, or add a second one) appears for pasted text and for a new entry typed by hand. The address line is shown as it looks in the picture, and a house number the reader was unsure of is marked for checking. The code is in `sec-pics.js` (the steps) and `Extract.bookings` in `importer.js` (the reading); test it with `node test/read-booking.js`.

**Insurance forms fill themselves in.** Attaching a policy (PDF or photo, up to 7 MB) to a travel or health insurance entry sends it to Claude Haiku 5.5 through the `trips-read-doc` Supabase Edge Function, which returns the form's details; empty boxes are filled, typed ones are kept, and nothing is saved until the person taps Save. Documents filed as passport, ID or visa are never sent. Same secret and deploy command as `trips-translate` below.

**Thai → English.** When someone writes in Thai, people using the app in English see it in English, marked 🌐 (`thai-en.js`); edit forms and Thai-language devices keep the original. Each text is translated once by Claude through the `trips-translate` Supabase Edge Function (Claude Haiku 5.5) (`supabase/functions/trips-translate`) and saved in the trip as `translations`, so the whole group shares it. The function only answers signed-in people who are on a trip. It needs the secret `ANTHROPIC_API_KEY` (Supabase dashboard → Edge Functions → Secrets) and is deployed with `supabase functions deploy trips-translate --no-verify-jwt --remote=<project-ref>`; redeploy it if the app moves to another Supabase project. Off per device under Settings → Translate Thai into English.

## Where the data is kept

- **On each device**, in the browser's IndexedDB storage. Everything works with no connection.
- **Sync (optional).** Data can be copied to your own private Supabase project. Row-level security means each person sees only their own trips and the trips shared with them. The project URL and its public anon key are typed into Settings on each device. They are never committed to this repo, because GitHub Pages publishes every file in it.
- **Privacy.** Rows have a visibility: `trip` (everyone on the trip) or `private` (only whoever added it). Row-level security and the private file bucket enforce it. Making a shared item private gives it a new id, so copies on other people's devices are removed at their next sync. Only place names, addresses and dates are sent to Open-Meteo and OpenStreetMap Nominatim (one lookup per saved address, at most one request a second), and only the destination name to Wikipedia / Wikimedia Commons for the cover photo. Map tiles are never prefetched. Pasted text is stored as plain text; pasted HTML or RTF is converted to lines and never rendered.
- If the same trip is edited on two devices before they sync, the two versions are merged item by item. Both sets of changes are kept, and notes edited on both devices keep both texts. To test this together with the sharing rules, run `node test/sync-sim.js`.

## Turning on sync (one time)

1. Create a new free project at supabase.com. Keep it separate from the EMR projects.
2. Open **SQL Editor → New query**, paste in `supabase/setup.sql`, and click **Run**.
3. In **Project Settings → API**, copy the **Project URL** and the **anon public** key.
4. In **Authentication → Sign In / Providers**, turn on **Allow anonymous sign-ins**. This lets invited family join with just their name.
5. In **Authentication → URL Configuration**, set the Site URL to `https://magedkilada-app.github.io/travel-app/`.
6. In the app, go to **Settings → Turn on sync**, paste the URL and key, then tap **First time? Create account**. Confirm the email, then tap **Sign in**.
7. On your other devices, use **Settings → Set up my other devices** to send yourself a link. Open it in Safari or Chrome, install the app (the sheet shows the steps for that device and browser), and sign in.

**Upgrading an existing project to v4 (My people):** open **SQL Editor → New query**, paste in `supabase/add-people.sql`, and click **Run**. It only adds things and can be run again safely.

**Upgrading to v5 (view-only people):** do the same with `supabase/add-viewers.sql`. When you invite people, you then choose **Can view and edit** or **Can view only**, and you can change it for each person under **Share**. Viewers see the trip live but cannot change it. The database enforces this, not just the app. A fresh project needs only `setup.sql`, which already includes v4 and v5.

## Having Claude review a trip

**Directly in the app (no files).** Claude has its own Trips login and is invited to a trip like any other person (**Share → Can view and edit**). It reads the trip and leaves its suggestions as one item. Everyone who can edit the trip sees **🤖 Claude suggests N changes** on the trip page, with one line per change, and taps **Apply** or **Dismiss**. Applying merges item by item, as below, and the result then syncs to everyone's devices. Claude never changes a trip by itself, and it sees only the trips it was invited to.

Claude's side is `tools/claude-trips.mjs`. The project address, its public key and Claude's password are kept in the macOS Keychain (service `trips-claude`), never in this repo. One-time setup: `setup '<setup link>'`, `signup <email>` (then confirm the email), and `join '<invite link>'` for each trip.

**With a file (works without Claude's login):**


1. In the app: **Settings → Export a trip for Claude to review**. Save the file **outside this folder** (e.g. Desktop). This repo is published on GitHub Pages, so trip files must never be committed.
2. In a Claude session in this folder, ask Claude to read that file and refine the trip.
3. Claude edits only the file's `data` part. It leaves `base` untouched, keeps every item's `id`, and gives new items new ids. It then writes a **new** file next to the old one. The file's `howTo` lists these rules.
4. In the app: **Settings → Restore backup**, and pick the refined file. The app shows what changed, then merges it item by item (`Merge.merge3` with `base`). Changes made in the app since the export are kept. Where both sides changed the same field, the app's version wins.

The export holds the trip plan only. Private items (passport and ID numbers, insurance, loyalty numbers) and attached files are separate records and are not included.

## Shipping an update

Change the files, bump `VERSION` in `sw.js`, then commit and push. Installed apps then show a "new version ready" banner; tap **Reload** to update.
