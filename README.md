# PickFlix

PickFlix is a mobile-first movie, TV series, and anime recommendation web app built with HTML, CSS, and vanilla JavaScript. It uses TMDB for movies, series, and trailers; Jikan for anime; and Firebase Authentication plus Firestore for user sync.

## Folder Structure

```text
PickFlix/
├── index.html
├── css/
│   └── styles.css
├── js/
│   ├── api.js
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
