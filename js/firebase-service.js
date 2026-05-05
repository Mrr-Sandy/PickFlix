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
  deleteField,
  doc,
  getDoc,
  getFirestore,
  initializeFirestore,
  serverTimestamp,
  setDoc,
} from "https://www.gstatic.com/firebasejs/12.7.0/firebase-firestore.js";

import { firebaseConfig } from "./config.js";

const AUTH_TIMEOUT_MS = 18000;
const FRIEND_CODE_PATTERN = /^PFX-[A-Z0-9]{6,24}$/;
const FIRESTORE_SETTINGS = {
  experimentalForceLongPolling: true,
  useFetchStreams: false,
};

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
    try {
      db = initializeFirestore(app, FIRESTORE_SETTINGS);
    } catch (error) {
      console.warn("PickFlix Firestore transport settings were already initialized.", error);
      db = getFirestore(app);
    }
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
  await ensureUserDocument(credential.user);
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
    const existingProfile = snapshot.exists() ? snapshot.data() : null;
    const friendCode = resolveFriendCode(existingProfile?.friendCode, user.uid);
    let profile;
    if (!snapshot.exists()) {
      profile = {
        displayName: user.displayName || user.email?.split("@")[0] || "PickFlix Viewer",
        email: user.email || "",
        friendCode,
        lists: {
          history: [],
          favorites: [],
          watchLater: [],
          continueWatching: [],
        },
      };
      await setDoc(
        ref,
        {
          ...profile,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    } else if (shouldRepairFriendCode(existingProfile?.friendCode)) {
      profile = {
        ...profileFromUser(user),
        ...existingProfile,
        friendCode,
      };
      await setDoc(
        ref,
        {
          friendCode,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    } else {
      profile = {
        ...profileFromUser(user),
        ...existingProfile,
        friendCode,
      };
    }
    const savedProfile = (await getUserProfile(user.uid)) || profile;
    try {
      await publishFriendProfile(user.uid, savedProfile);
    } catch (error) {
      return { ...savedProfile, syncWarning: formatFirebaseError(error) };
    }
    return savedProfile;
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

export async function getOwnUserProfile(user) {
  if (!user) return null;
  return ensureUserDocument(user);
}

export async function findUserByFriendCode(code) {
  initializeFirebase();
  const normalizedCode = normalizeFriendCode(code);
  if (!db || !normalizedCode) return null;
  if (!isValidFriendCode(normalizedCode)) {
    throw createFirebaseError("invalid-friend-code", "Enter a valid PickFlix friend code like PFX-ABC12345.");
  }
  try {
    const snapshot = await getDoc(doc(db, "friendProfiles", normalizedCode));
    if (!snapshot.exists()) return null;
    const profile = normalizePublicFriendProfile(snapshot.id, snapshot.data());
    if (!profile) {
      throw createFirebaseError(
        "friend-profile-not-public",
        "That friend code exists, but its public profile is incomplete. Ask your friend to login once, then try again."
      );
    }
    return profile;
  } catch (error) {
    console.warn("PickFlix friend code lookup failed.", error);
    throw error;
  }
}

export async function saveFriendReference(uid, friendProfile) {
  initializeFirebase();
  const publicProfile = normalizePublicFriendProfile(friendProfile?.friendCode, friendProfile);
  if (!db || !uid) return publicProfile;
  if (!publicProfile) {
    throw createFirebaseError(
      "friend-profile-not-public",
      "That friend profile is missing public sharing data. Ask your friend to login once, then try again."
    );
  }
  await setDoc(
    doc(db, "users", uid),
    {
      friendUid: deleteField(),
      friendCodeReference: publicProfile.friendCode,
      friendName: publicProfile.displayName,
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
  return publicProfile;
}

export async function publishOwnFriendProfile(user, lists = null) {
  initializeFirebase();
  if (!user) return null;
  if (!db) throw createFirebaseError("firebase-not-configured", "Firebase is not configured.");

  const profile = await ensureUserDocument(user);
  const publicProfile = {
    ...profileFromUser(user),
    ...profile,
    ...(lists ? { lists } : {}),
  };
  await publishFriendProfile(user.uid, publicProfile);
  return publicProfile;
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
    const profile = await getUserProfile(uid);
    if (profile) {
      await publishFriendProfile(uid, { ...profile, lists });
    }
  } catch (error) {
    console.warn("PickFlix Firestore list sync failed.", error);
    throw error;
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
    "friend-profile-not-public": "That friend code is missing public profile data. Ask your friend to login once, then try again.",
    "firebase-not-configured": "Firebase is not configured.",
    "invalid-friend-code": "Enter a valid friend code like PFX-ABC12345.",
    "permission-denied":
      "Live Firestore rules still blocked this request. Deploy firestore.rules to pickflix-99ba8, or paste those rules in Firebase Console.",
    unavailable: "Firestore is unavailable right now. Login can still continue locally.",
  };
  const friendly = messages[code] || error?.message || "Firebase request failed. Check the browser console.";
  const exact = [code, error?.message].filter(Boolean).join(" - ");
  const suffix = exact && exact !== friendly ? ` [${exact}]` : "";
  return error?.operation ? `${error.operation}: ${friendly}${suffix}` : `${friendly}${suffix}`;
}

function profileFromUser(user, syncError = null) {
  return {
    displayName: user.displayName || user.email?.split("@")[0] || "PickFlix Viewer",
    email: user.email || "",
    friendCode: getFriendCodeForUser(user),
    friendUid: "",
    friendCodeReference: "",
    friendName: "",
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
  return `PFX-${compactUid(uid)}`;
}

export function getFriendCodeForUser(user) {
  return user?.uid ? makeFriendCode(user.uid) : "PFX-GUEST";
}

function shouldRepairFriendCode(code) {
  return !isValidFriendCode(normalizeFriendCode(code));
}

function resolveFriendCode(code, uid) {
  const existingCode = normalizeFriendCode(code);
  return isValidFriendCode(existingCode) ? existingCode : makeFriendCode(uid);
}

function normalizeFriendCode(code) {
  const value = String(code || "").trim().toUpperCase().replace(/\s+/g, "").replace(/^PFX_/, "PFX-");
  if (!value) return "";
  return value.startsWith("PFX-") ? value : `PFX-${value}`;
}

async function publishFriendProfile(uid, profile = {}) {
  if (!db || !uid) return;
  const friendCode = normalizeFriendCode(profile.friendCode || makeFriendCode(uid));
  if (!isValidFriendCode(friendCode)) return;
  try {
    await publishFriendProfileDocument(uid, profile, friendCode);
  } catch (error) {
    console.warn("PickFlix public friend profile sync failed.", error);
    throw withFirebaseOperation(error, "Publish public friend profile");
  }

  const legacyCode = legacyFriendCode(uid);
  if (legacyCode !== friendCode) {
    await publishFriendProfileDocument(uid, profile, legacyCode).catch((error) => {
      console.warn("PickFlix legacy friend code alias sync failed.", error);
    });
  }
}

async function publishFriendProfileDocument(uid, profile, friendCode) {
  await setDoc(
    doc(db, "friendProfiles", friendCode),
    {
      uid,
      displayName: profile.displayName || profile.email?.split("@")[0] || "PickFlix friend",
      friendCode,
      lists: {
        history: normalizePublicHistory(profile.lists?.history),
      },
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
}

function normalizePublicFriendProfile(friendCode, profile = {}) {
  const code = normalizeFriendCode(profile.friendCode || friendCode);
  const uid = String(profile.uid || "").trim();
  if (!uid || !isValidFriendCode(code)) return null;
  const displayName = String(profile.displayName || profile.email?.split("@")[0] || "PickFlix friend").trim();
  return {
    uid,
    displayName: displayName || "PickFlix friend",
    friendCode: code,
    lists: {
      history: normalizePublicHistory(profile.lists?.history),
    },
  };
}

function normalizePublicHistory(history = []) {
  if (!Array.isArray(history)) return [];
  return history
    .filter((item) => item?.id && item?.source && item?.mediaType)
    .slice(0, 36)
    .map((item) => ({
      id: item.id,
      source: item.source,
      mediaType: item.mediaType,
      title: item.title || "",
      overview: item.overview || "",
      poster: item.poster || "",
      backdrop: item.backdrop || "",
      releaseYear: item.releaseYear || "TBA",
      voteAverage: Number(item.voteAverage || 0),
      voteCount: Number(item.voteCount || 0),
      popularity: Number(item.popularity || 0),
      popularityScore: Number(item.popularityScore || 0),
    }));
}

function isValidFriendCode(code) {
  return FRIEND_CODE_PATTERN.test(String(code || ""));
}

function createFirebaseError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function withFirebaseOperation(error, operation) {
  error.operation = operation;
  return error;
}

function compactUid(uid) {
  const alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  let hash = 1469598103934665603n;
  for (const char of String(uid || "")) {
    hash ^= BigInt(char.codePointAt(0));
    hash = (hash * 1099511628211n) & 0xffffffffffffffffn;
  }
  let value = hash;
  let output = "";
  for (let index = 0; index < 10; index += 1) {
    output = alphabet[Number(value % 36n)] + output;
    value /= 36n;
  }
  return output;
}

function legacyFriendCode(uid) {
  return `PFX-${String(uid || "").slice(0, 6).toUpperCase()}`;
}
