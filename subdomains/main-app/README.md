# Ben Wilcox homepage (main-app)

The benwilcox.dev homepage: a plain placeholder with the owner's name and links to the words, UNT courses and pictures sites, until a redesign.
The earlier timeline portfolio (`src/components/`, `src/content/profile.ts`, `src/content/projects.ts`) is still in the tree but not rendered.
`vercel.json` also redirects every page on `benwilcox.dev`, the homepage included, to `www.benwilcox.dev`; keep that rule if the words page moves or goes.

## Scripts

- `npm run dev` - Start local development server.
- `npm run build` - Create production bundle.
- `npm run preview` - Preview production bundle locally.
- `npm run lint` - Run ESLint checks.
- `npm run typecheck` - Run strict TypeScript checks.
- `npm run test` - Run the unit tests (vitest).

## Content Editing

- Update the name and links in `src/content/placeholder.ts`.

## /words (benwilcox.dev/words)

A second Vite page (`words/index.html`) in plain TypeScript: a dark, mobile-first dictionary for the iPhone home screen.
Source is in `words/src`; static files (manifest, service worker `sw.js`, icons, Figtree font, `wordlist.txt`) are in `public/words`.
`vercel.json` redirects `/words` to `/words/`, and the typed `benwilcox.dev/words` straight to `www.benwilcox.dev/words/`.
Its `benwilcox.dev` rules run only while the Vercel project serves that domain: a domain redirect in the project settings answers first.

- Suggestions run in a Web Worker over `public/words/wordlist.txt` (rebuild with `node scripts/build-wordlist.mjs`; licenses in `public/words/LICENSES.txt`). Datamuse fills in while the list loads.
- Definitions come from Datamuse and Free Dictionary together, are cached in IndexedDB and prefetched.
- Synonyms (Free Dictionary and Datamuse) and a Google Books usage line load below a definition once it is on screen, and hide on any failure. The usage line comes from `api/ngram.ts`, a Vercel function that relays Ngram and lets the edge and the phone cache each word for a year. `npm run dev` and `npm run preview` do not run it, so the line is absent there.
- History is stored in IndexedDB and synced to Firestore (`words/{uid}/entries/{word}`) through the Firebase Auth and Firestore REST APIs. Set `VITE_FIREBASE_API_KEY` and `VITE_FIREBASE_PROJECT_ID` (see `.env.example`); without them the page works and keeps history on the phone only.
- The rules live in `../pictures-app/firestore.rules`, the project's only rule set.
- Home-screen icons: `node scripts/make-icons.mjs` (needs Playwright's Chromium).

Checks: `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, `npm run test:e2e` (builds first, WebKit iPhone emulation; set `PLAYWRIGHT_BROWSERS_PATH` where browsers are not installed the usual way), `npm run test:emulator` (needs Java and the Firebase CLI). In `../pictures-app`, `npm run test:rules` covers the rules.
