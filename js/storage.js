import { saveUserLists } from "./firebase-service.js?v=20260506-8";

const STORAGE_KEY = "pickflix.lists.v1";
const MAX_ITEMS = 36;

export function getEmptyLists() {
  return {
    history: [],
    favorites: [],
    watchLater: [],
    continueWatching: [],
  };
}

export function loadLocalLists(uid = "") {
  try {
    const parsed = JSON.parse(localStorage.getItem(localStorageKey(uid)));
    return normalizeLists(parsed);
  } catch {
    return getEmptyLists();
  }
}

export function saveLocalLists(lists, uid = "") {
  localStorage.setItem(localStorageKey(uid), JSON.stringify(normalizeLists(lists)));
}

export function clearLocalLists(uid = "") {
  localStorage.removeItem(localStorageKey(uid));
}

export function mergeLists(localLists, remoteLists) {
  const local = normalizeLists(localLists);
  const remote = normalizeLists(remoteLists);
  return {
    history: uniqueByKey([...remote.history, ...local.history]).slice(0, MAX_ITEMS),
    favorites: uniqueByKey([...remote.favorites, ...local.favorites]).slice(0, MAX_ITEMS),
    watchLater: uniqueByKey([...remote.watchLater, ...local.watchLater]).slice(0, MAX_ITEMS),
    continueWatching: uniqueByKey([...remote.continueWatching, ...local.continueWatching]).slice(0, MAX_ITEMS),
  };
}

export async function persistLists({ uid, lists }) {
  const normalized = normalizeLists(lists);
  if (uid) {
    saveLocalLists(normalized, uid);
    await saveUserLists(uid, normalized);
    return;
  }
  saveLocalLists(normalized);
}

export function addToList(lists, listName, item) {
  const next = normalizeLists(lists);
  const media = toStoredMedia(item);
  next[listName] = [media, ...next[listName].filter((entry) => mediaKey(entry) !== mediaKey(media))].slice(0, MAX_ITEMS);
  return next;
}

export function removeFromList(lists, listName, item) {
  const next = normalizeLists(lists);
  next[listName] = next[listName].filter((entry) => mediaKey(entry) !== mediaKey(item));
  return next;
}

export function toggleList(lists, listName, item) {
  return isInList(lists, listName, item)
    ? removeFromList(lists, listName, item)
    : addToList(lists, listName, item);
}

export function isInList(lists, listName, item) {
  return normalizeLists(lists)[listName].some((entry) => mediaKey(entry) === mediaKey(item));
}

export function mediaKey(item) {
  return `${item.source}:${item.mediaType}:${item.id}`;
}

function normalizeLists(lists = {}) {
  const empty = getEmptyLists();
  return Object.fromEntries(
    Object.keys(empty).map((key) => [
      key,
      Array.isArray(lists?.[key]) ? uniqueByKey(lists[key].map(toStoredMedia).filter(Boolean)).slice(0, MAX_ITEMS) : [],
    ])
  );
}

function localStorageKey(uid = "") {
  return uid ? `${STORAGE_KEY}.${uid}` : STORAGE_KEY;
}

function uniqueByKey(items) {
  const seen = new Set();
  return items.filter((item) => {
    const key = mediaKey(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function toStoredMedia(item) {
  if (!item?.id) return null;
  return {
    id: item.id,
    source: item.source,
    mediaType: item.mediaType,
    title: item.title,
    overview: item.overview || "",
    poster: item.poster || "",
    backdrop: item.backdrop || "",
    releaseYear: item.releaseYear || "TBA",
    voteAverage: Number(item.voteAverage || 0),
    voteCount: Number(item.voteCount || 0),
    popularity: Number(item.popularity || 0),
    popularityScore: Number(item.popularityScore || 0),
  };
}
