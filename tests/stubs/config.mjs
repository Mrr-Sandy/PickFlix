/* Stands in for js/config.js, which is gitignored because it holds real
   keys. The loader in tests/loader.mjs points every ./config.js import
   here so the modules under test can be imported without one. */

export const firebaseConfig = {
  apiKey: "test-firebase-key",
  authDomain: "pickflix-test.firebaseapp.com",
  projectId: "pickflix-test",
  storageBucket: "pickflix-test.firebasestorage.app",
  messagingSenderId: "0",
  appId: "test-app-id",
};

export const appConfig = {
  tmdbReadAccessToken: "test-read-token",
  tmdbApiKey: "",
  language: "en-US",
  region: "US",
  safeMode: true,
};
