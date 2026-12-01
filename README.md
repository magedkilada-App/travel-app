# Trips

A personal travel app that replaces trip notes in Apple Notes. It is an installable web app (PWA): it goes on the Home Screen of iPhone and iPad, and in the Dock on a Mac, and works offline.

A trip opens on a grid of sections:

- **Itinerary**: one card per day, listing everything dated (bookings, plans, dated to-dos) in time order, with weather and directions links.
- **Transportation** (flights, taxis, ferries, trains, car rentals; copyable confirmation numbers), **Housing**, **Activities**, **Food**.
- **To-do list**, **Packing list** (reusable templates, weather suggestions you add with a tap), **Shopping list** (one-tap "log as expense").
- **Expenses**: any currency, totals in your home currency, categories, who paid and who it was for, balances and a fewest-transfers "who owes whom". A tally only; no money moves.
- **Documents**: tickets, boarding passes, bookings, passports, visas; a per-traveller checklist from an editable template, with expiry warnings. Passports, IDs, visas and health papers are private to whoever added them unless they switch sharing on.
- **Health & insurance**: travel insurance (warns if cover misses trip days), health insurance, and a personal health checklist. No medical advice; links to CDC and WHO.
- **Weather** (Open-Meteo: forecast up to ~16 days, typical weather beyond), **Map** (Leaflet + OpenStreetMap, filters, Apple/Google Maps links, offline-maps how-to), **Calendar** (day list on iPhone, week/month grid on iPad and Mac, .ics export), **Currency** converter, **Notes** (several per trip, checklists and bullets).

Trips can be **shared**. The owner sends an invite link; whoever opens it types their name and can then see and edit the trip, live on their own devices. The owner can remove people or cancel links.

## Where the data is kept

- **On each device**, in the browser's IndexedDB storage. Everything works with no connection.
- **Sync (optional).** Data can be copied to your own private Supabase project. Row-level security means each person sees only their own trips and the trips shared with them. The project URL and its public anon key are typed into Settings on each device. They are never committed to this repo, because GitHub Pages publishes every file in it.
- **Privacy.** Rows have a visibility: `trip` (everyone on the trip) or `private` (only whoever added it). Row-level security and the private file bucket enforce it. Making a shared item private gives it a new id, so copies on other people's devices are removed at their next sync. Only place names, addresses and dates are sent to Open-Meteo and OpenStreetMap Nominatim (one lookup per saved address, at most one request a second). Map tiles are never prefetched.
- If the same trip is edited on two devices before they sync, the two versions are merged item by item. Both sets of changes are kept, and notes edited on both devices keep both texts. To test this together with the sharing rules, run `node test/sync-sim.js`.

## Turning on sync (one time)

1. Create a new free project at supabase.com. Keep it separate from the EMR projects.
2. Open **SQL Editor → New query**, paste in `supabase/setup.sql`, and click **Run**.
3. In **Project Settings → API**, copy the **Project URL** and the **anon public** key.
4. In **Authentication → Sign In / Providers**, turn on **Allow anonymous sign-ins**. This lets invited family join with just their name.
5. In **Authentication → URL Configuration**, set the Site URL to `https://magedkilada-app.github.io/travel-app/`.
6. In the app, go to **Settings → Turn on sync**, paste the URL and key, then tap **First time? Create account**. Confirm the email, then tap **Sign in**.
7. On your other devices, use **Settings → Set up another device** to send yourself a link. Open the link in Safari, install the app, and sign in.

## Shipping an update

Change the files, bump `VERSION` in `sw.js`, then commit and push. Installed apps then show a "new version ready" banner; tap **Reload** to update.
