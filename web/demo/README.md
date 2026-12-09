# ChatShout click-through demo

A single HTML file of the real dashboard that runs without a server, for showing ChatShout to Lucelence and clients.

How it is made:
1. `tools/build.sh` creates a fresh local database, fills it with made-up demo companies (`tools/seed.mts`), starts the API, and records every screen's API answers for each demo login (`tools/crawl.mjs`, `tools/slim.mjs` writes `fixtures.json`).
2. `DEMO_STAMP=dd-mm-yyyy-hh:mm npx vite build --config web/demo/vite.config.ts` builds the dashboard with `mock.ts`, which answers the API calls in the browser from those recordings and simulates the common actions (replying, approving, test chat, bundles).
3. `node tools/inline.mjs out.html <stamp>` puts it all in one file. `tools/check.cjs out.html` opens every page for every login.

The scripts assume Postgres on localhost (user gateway) and Redis, as in `tools/build.sh`. Paths in the scripts point to /home/user/demo; adjust when running elsewhere.
