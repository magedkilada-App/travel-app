# Trips

A personal travel app that replaces trip notes in Apple Notes. It is an installable web app (PWA): it goes on the Home Screen of iPhone and iPad, and in the Dock on a Mac, and works offline.

Each trip has five sections: **Transportation** (flights, taxis, ferries, trains, car rentals, each with a type and a copyable confirmation number), **Housing**, **Activities**, **Food** and a **To-do list** (to-dos plus a packing checklist with reusable templates). After those come a **Days** overview, **Notes**, **Files** (tickets, PDFs, photos) and **Money** (expenses in any currency).

Trips can be **shared**. The owner sends an invite link; whoever opens it types their name and can then see and edit the trip, live on their own devices. The owner can remove people or cancel links.

## Where the data is kept

- **On each device**, in the browser's IndexedDB storage. Everything works with no connection.
- **Sync (optional).** Data can be copied to your own private Supabase project. Row-level security means each person sees only their own trips and the trips shared with them. The project URL and its public anon key are typed into Settings on each device. They are never committed to this repo, because GitHub Pages publishes every file in it.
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
