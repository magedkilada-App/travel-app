# Trips

A personal travel app that replaces trip notes in Apple Notes. It is an installable web app (PWA): it goes on the Home Screen of iPhone and iPad, and in the Dock on a Mac, and works offline.

A trip opens with a cover photo of the destination and three groups of tiles. Each tile shows a one-line status. Anyone can tuck away a tile or a whole group; that only changes their own view.

- **Getting around and staying**: **Itinerary** (one card per day, everything dated in time order, with weather and directions), **Transportation**, **Car rental & parking** (rental details, "I parked here", paid-until countdown), **Flight tracking** (flights from Transportation with Flightradar24 / FlightAware / Google links, countdown, terminal and gate), **Housing**, **Activities**, **Food**, **Map** (Leaflet + OpenStreetMap; opens places in Apple or Google Maps by personal choice), **Weather** (Open-Meteo forecast up to ~16 days, typical weather beyond).
- **Lists**: **To-do**, **Packing** (templates, weather suggestions you add with a tap), **Shopping** (one-tap "log as expense"), **Notes**, **Local tips & phrases** (typed by members; "Show large" fills the screen; no machine translation).
- **Paperwork and money**: **Documents** (per-traveller checklist, expiry warnings; passports, IDs, visas and health papers private by default), **Health & insurance** (no medical advice), **Expenses** (any currency, balances, fewest-transfers settle-up; a tally only), **Currency** converter.
- **Calendar** (header button): day list on phones, week/month grid on iPad and Mac, .ics export; Google Calendar users import the .ics.

The trips list starts with a countdown card for the next trip. An optional number on the app icon shows the days left; it updates only when the app opens.

Trips can be **shared**. The owner sends an invite link; whoever opens it types their name and can then see and edit the trip, live on their own devices. The owner can remove people or cancel links. **My people** lists everyone you share or shared a trip with, so the owner can add them to another trip with a tick (needs `supabase/add-people.sql`, below).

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

## Shipping an update

Change the files, bump `VERSION` in `sw.js`, then commit and push. Installed apps then show a "new version ready" banner; tap **Reload** to update.
