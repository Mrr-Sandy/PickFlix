# PickFlix

PickFlix is a mobile-first movie, TV series, and anime recommendation web app built with HTML, CSS, and vanilla JavaScript. It uses TMDB for movies, series, and trailers; Jikan for anime; and Firebase Authentication plus Firestore for user sync.

## Folder Structure

```text
PickFlix/
├── index.html
├── css/
│   └── styles.css
├── js/
│   ├── api.js          # TMDB + Jikan, response cache, Jikan throttle
│   ├── app.js
│   ├── config.example.js
│   ├── config.js
│   ├── firebase-service.js
│   └── storage.js
├── .gitignore
└── README.md
```

## Setup

1. Create a Firebase web app and enable Email/Password Authentication.
2. Create a Cloud Firestore database.
3. Get a TMDB API key or v4 Read Access Token.
4. Copy `js/config.example.js` to `js/config.js`, then edit `js/config.js`:

```js
export const firebaseConfig = {
  apiKey: "YOUR_FIREBASE_API_KEY",
  authDomain: "YOUR_PROJECT_ID.firebaseapp.com",
  projectId: "YOUR_PROJECT_ID",
  storageBucket: "YOUR_PROJECT_ID.firebasestorage.app",
  messagingSenderId: "YOUR_SENDER_ID",
  appId: "YOUR_FIREBASE_APP_ID",
};

export const appConfig = {
  tmdbReadAccessToken: "YOUR_TMDB_READ_ACCESS_TOKEN",
  tmdbApiKey: "YOUR_TMDB_V3_API_KEY",
  language: "en-US",
  region: "US",
  safeMode: true,
};
```

## Run Locally

Serve the app over HTTP so browser modules and Firebase work correctly:

```bash
python -m http.server 5173
```

Then open `http://localhost:5173`.

## Tests

```bash
npm run check   # syntax check, no dependencies needed
npm test        # unit tests for js/storage.js and js/api.js
```

`npm test` uses the Node test runner and touches no network: `fetch` is
replaced per test with a canned responder, and `localStorage` /
`sessionStorage` come from `tests/stubs/web-storage.mjs`.

Two imports only a browser can resolve are swapped out by a resolve hook
in `tests/loader.mjs`, registered through `tests/register.mjs`:

| Import | Stub | Why |
| --- | --- | --- |
| `./config.js` | `tests/stubs/config.mjs` | the real one is gitignored because it holds API keys |
| `./firebase-service.js` | `tests/stubs/firebase-service.mjs` | it loads the Firebase SDK from `https:` URLs |

The Firebase stub records every `saveUserLists` call, which is how the
debounced list sync is tested without a project.

`npm run test:rules` is separate: it needs the Firebase emulator and the
dependencies in `package.json`.

## TMDB Troubleshooting

If the browser shows `Failed to fetch` even after adding the key, test DNS and connectivity:

```powershell
Resolve-DnsName api.themoviedb.org
Test-NetConnection api.themoviedb.org -Port 443
```

If your system DNS resolves TMDB to a private ISP/cache address and port 443 times out, switch Windows or Edge secure DNS to Cloudflare `1.1.1.1` or Google `8.8.8.8`, then run:

```powershell
ipconfig /flushdns
```

After that, hard refresh the app with `Ctrl + F5`.

## Features

- Login/signup with Firebase Authentication
- Firestore-backed profile, friend code, watch history, favorites, watch later, and continue watching lists
- LocalStorage fallback for guest mode
- Real-time movie and TV data from TMDB
- Anime data from Jikan
- Search suggestions, top charts, trending, genre filters, rating filters, time filters, mood recommendations, and Surprise Me
- Trailer embeds through TMDB/Jikan YouTube video keys
- Adult safety through TMDB `include_adult=false`, Jikan `sfw=true`, and a local keyword filter
- Dark and light themes, rail paging controls, and poster fallbacks for missing artwork
- Response caching and a request throttle so repeat views do not re-hit TMDB and Jikan

## Design System

The interface is built on a single glass surface model. Everything that
sits above the page background uses the same optics, so panels, cards,
controls and chrome read as one material.

### Tokens

All of it is driven from custom properties on `:root` in `css/styles.css`:

| Group | Properties | Purpose |
| --- | --- | --- |
| Tint | `--glass-1` … `--glass-3`, `--glass-base`, `--glass-base-strong` | How opaque a surface is; higher means more raised |
| Optics | `--blur-sm/md/lg/xl`, `--glass-sat` | Backdrop blur steps and saturation lift |
| Edges | `--glass-edge`, `--glass-edge-strong`, `--glass-inner`, `--glass-sheen` | The 1px light rim, inner highlight and specular sheen |
| Depth | `--shadow-soft`, `--shadow`, `--shadow-lift` | Three elevation steps |
| Ink | `--text`, `--muted`, `--dim` | Text contrast ladder |
| Accent | `--accent`, `--accent-soft`, `--accent-2`, `--accent-3`, `--accent-glow` | Warm primary, teal secondary, amber highlight |
| Geometry | `--radius-sm`, `--radius`, `--radius-lg`, `--radius-xl`, `--ease`, `--fast`, `--slow` | Corner scale and motion |

The page background is an ambient aurora field (`body::before`) plus a
fine grain layer (`body::after`). Blurred panes need something behind
them to refract, and the grain stops large blurred surfaces banding.

### Adding a surface

Put `class="glass"` on the element, or add its selector to the shared
rule group that starts at `.glass, .glass-panel, …`. Either way it
inherits tint, blur, edge, sheen and shadow, and then only needs its own
geometry:

```css
/* 1. add the selector to the primitive's two rule groups */
.glass,
.glass-panel,
.my-panel { /* … */ }

.glass::before,
.glass-panel::before,
.my-panel::before { /* … */ }

/* 2. then describe only what is specific to it */
.my-panel {
  border-radius: var(--radius-xl);
  padding: 1.15rem;
}
```

Do not hand-roll a background: a surface that sets its own colour will
not follow the theme. Use `.glass--sm` for lighter elevation and
`.glass--flat` for a surface with no drop shadow.

### Theming

Light mode is a token override on `body.light`, not a set of
per-component patches. In light, glass becomes a white pane with a dark
hairline, so any surface built on the primitive flips automatically.
Only three kinds of rule need a light variant:

1. Scrims that sit over artwork (`.hero::after`, `.details-hero::after`)
2. Chips rendered on top of posters, which stay dark on both themes
3. The warm active fills, which need a solid gradient on a pale page

Avoid declaring an alias such as `--glass: var(--glass-base)` on
`:root`. Custom properties resolve where they are declared, so the alias
computes once against the dark value and never sees the light override.

### Accessibility

The stylesheet responds to four user preferences:

- `prefers-reduced-motion` stops the aurora drift, hover lifts, poster
  zoom and specular sweeps
- `prefers-contrast: more` firms up edges, raises muted ink and drops
  the grain
- `prefers-reduced-transparency` makes the panes effectively opaque
- `@supports not (backdrop-filter)` falls back to near-opaque tints, so
  text keeps its contrast where blur is unsupported

Focus rings are a solid accent outline plus a halo rather than a
translucent ring, which disappears against glass.

## Firestore Rules Starter

Use rules like this during development, then tighten further for production needs:

```text
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    function signedIn() {
      return request.auth != null;
    }

    function isOwner(userId) {
      return signedIn() && request.auth.uid == userId;
    }

    function isValidPublicFriendProfile(friendCode) {
      return request.resource.data.keys().hasOnly([
          "uid",
          "displayName",
          "friendCode",
          "lists",
          "updatedAt"
        ])
        && request.resource.data.uid is string
        && request.resource.data.uid == request.auth.uid
        && request.resource.data.displayName is string
        && request.resource.data.friendCode is string
        && request.resource.data.friendCode == friendCode
        && request.resource.data.lists is map
        && request.resource.data.lists.keys().hasOnly(["history"])
        && request.resource.data.lists.history is list;
    }

    match /users/{userId} {
      allow read, write: if isOwner(userId);
    }

    match /friendProfiles/{friendCode} {
      allow read: if true;
      allow create, update: if signedIn() && isValidPublicFriendProfile(friendCode);
      allow delete: if signedIn() && resource.data.uid == request.auth.uid;
    }
  }
}
```

The same starter rules are also in `firestore.rules`.
Friend-code lookup reads public `friendProfiles/{friendCode}` only, not private user documents.
Each public friend profile stores display name, friend code, and watched history for recommendations.

Deploy the rules with:

```bash
npm install
npx firebase-tools@latest deploy --only firestore:rules --project pickflix-99ba8
```

## Production Notes

Static frontend API keys are visible in the browser. For a production app, proxy TMDB requests through a small backend or serverless function, restrict Firebase authorized domains, and keep Firestore rules user-scoped.
