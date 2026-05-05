import { getApp, getApps, initializeApp } from "https://www.gstatic.com/firebasejs/12.7.0/firebase-app.js";
import {
  createUserWithEmailAndPassword,
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
} from "https://www.gstatic.com/firebasejs/12.7.0/firebase-auth.js";
import {
  doc,
  getDoc,
  getFirestore,
  serverTimestamp,
  setDoc,
} from "https://www.gstatic.com/firebasejs/12.7.0/firebase-firestore.js";

import { firebaseConfig } from "./config.js";

const AUTH_TIMEOUT_MS = 18000;

let app;
let auth;
let db;

export function isFirebaseConfigured() {
  return Boolean(
    firebaseConfig.apiKey &&
      !firebaseConfig.apiKey.startsWith("YOUR_") &&
      firebaseConfig.projectId &&
      !firebaseConfig.projectId.startsWith("YOUR_")
  );
}

export function initializeFirebase() {
  if (!isFirebaseConfigured()) return { app: null, auth: null, db: null };
  if (!app) {
    app = getApps().length ? getApp() : initializeApp(firebaseConfig);
    auth = getAuth(app);
    db = getFirestore(app);
  }
  return { app, auth, db };
}

export function observeAuth(callback) {
  initializeFirebase();
  if (!auth) {
    callback(null);
    return () => {};
  }
  return onAuthStateChanged(auth, callback);
}

export async function signUpWithEmail({ email, password, displayName }) {
  initializeFirebase();
  if (!auth || !db) throw new Error("Firebase is not configured.");

  const credential = await withTimeout(
    createUserWithEmailAndPassword(auth, email, password),
    "Signup is taking too long. Check Firebase Auth settings and your network."
  );
  const name = displayName?.trim() || email.split("@")[0];
  await updateProfile(credential.user, { displayName: name }).catch((error) => {
    console.warn("PickFlix profile name update failed.", error);
  });
  void ensureUserDocument(credential.user);
  return credential.user;
}

export async function loginWithEmail({ email, password }) {
  initializeFirebase();
  if (!auth) throw new Error("Firebase is not configured.");
  const credential = await withTimeout(
    signInWithEmailAndPassword(auth, email, password),
    "Login is taking too long. Check Firebase Auth settings and your network."
  );
  void ensureUserDocument(credential.user);
  return credential.user;
}

export async function logout() {
  initializeFirebase();

  if (!auth) return;
  await signOut(auth);
}

export async function ensureUserDocument(user) {
  if (!user) return null;
  if (!db) return profileFromUser(user);

  try {
    const ref = doc(db, "users", user.uid);
    const snapshot = await getDoc(ref);
    if (!snapshot.exists()) {
      await setDoc(
        ref,
        {
          displayName: user.displayName || user.email?.split("@")[0] || "PickFlix Viewer",
          email: user.email || "",
          friendCode: makeFriendCode(user.uid),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          lists: {
            history: [],
            favorites: [],
            watchLater: [],
            continueWatching: [],
          },
        },
        { merge: true }
      );
    }
    return getUserProfile(user.uid);
  } catch (error) {
    console.warn("PickFlix Firestore profile sync failed.", error);
    return profileFromUser(user, error);
  }
}

export async function getUserProfile(uid) {
  initializeFirebase();
  if (!db || !uid) return null;
  try {
    const snapshot = await getDoc(doc(db, "users", uid));
    return snapshot.exists() ? snapshot.data() : null;
  } catch (error) {
    console.warn("PickFlix Firestore profile read failed.", error);
    return null;
  }
}

export async function saveUserLists(uid, lists) {
  initializeFirebase();
  if (!db || !uid) return;
  try {
    await setDoc(
      doc(db, "users", uid),
      {
        lists,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch (error) {
    console.warn("PickFlix Firestore list sync failed.", error);
  }
}

export function formatFirebaseError(error) {
  const code = error?.code || "";
  const messages = {
    "auth/email-already-in-use": "This email already has a PickFlix account. Switch to Login.",
    "auth/invalid-credential": "Email or password is incorrect.",
    "auth/invalid-email": "Enter a valid email address.",
    "auth/missing-password": "Enter your password.",
    "auth/network-request-failed": "Firebase network request failed. Check internet or browser privacy settings.",
    "auth/operation-not-allowed": "Email/password sign-in is disabled in Firebase Authentication.",
    "auth/too-many-requests": "Firebase blocked too many attempts. Wait a little and try again.",
    "auth/unauthorized-domain": "This localhost/domain is not authorized in Firebase Authentication settings.",
    "auth/user-not-found": "No PickFlix account exists for this email.",
    "auth/weak-password": "Use a password with at least 6 characters.",
    "auth/wrong-password": "Email or password is incorrect.",
    "permission-denied": "Firebase Auth worked, but Firestore rules blocked profile sync.",
    unavailable: "Firestore is unavailable right now. Login can still continue locally.",
  };
  return messages[code] || error?.message || "Firebase request failed. Check the browser console.";
}

function profileFromUser(user, syncError = null) {
  return {
    displayName: user.displayName || user.email?.split("@")[0] || "PickFlix Viewer",
    email: user.email || "",
    friendCode: makeFriendCode(user.uid),
    lists: {
      history: [],
      favorites: [],
      watchLater: [],
      continueWatching: [],
    },
    syncWarning: syncError ? formatFirebaseError(syncError) : "",
  };
}

function withTimeout(promise, message) {
  let timeoutId;
  const timeout = new Promise((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error(message)), AUTH_TIMEOUT_MS);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timeoutId));
}

function makeFriendCode(uid) {
  return `PFX-${uid.slice(0, 6).toUpperCase()}`;
}
