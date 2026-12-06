import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";

import { installWebStorage } from "./stubs/web-storage.mjs";

installWebStorage();

const storage = await import("../js/storage.js");
const { saveCalls, resetFirebaseStub, failNextSaves } = await import("./stubs/firebase-service.mjs");

const {
  addToList,
  clearLocalLists,
  flushLists,
  getEmptyLists,
  isInList,
  loadLocalLists,
  mediaKey,
  mergeLists,
  persistLists,
  removeFromList,
  saveLocalLists,
  setListSyncErrorHandler,
  toggleList,
} = storage;

const movie = (id, extra = {}) => ({
  id,
  source: "tmdb",
  mediaType: "movie",
  title: `Movie ${id}`,
  overview: "",
  poster: "",
  releaseYear: "2024",
  voteAverage: 7.5,
  ...extra,
});

beforeEach(() => {
  installWebStorage();
  resetFirebaseStub();
  setListSyncErrorHandler(null);
});

afterEach(async () => {
  await flushLists();
  resetFirebaseStub();
});

describe("mediaKey", () => {
  it("joins source, media type and id", () => {
    assert.equal(mediaKey(movie(42)), "tmdb:movie:42");
  });

  it("keeps the same id apart across sources and media types", () => {
    const keys = new Set([
      mediaKey(movie(1)),
      mediaKey(movie(1, { mediaType: "tv" })),
      mediaKey(movie(1, { source: "jikan" })),
    ]);
    assert.equal(keys.size, 3);
  });
});

describe("list operations", () => {
  it("starts from four empty lists", () => {
    assert.deepEqual(Object.keys(getEmptyLists()).sort(), [
      "continueWatching",
      "favorites",
      "history",
      "watchLater",
    ]);
  });

  it("puts the newest entry first and never duplicates it", () => {
    let lists = addToList(getEmptyLists(), "favorites", movie(1));
    lists = addToList(lists, "favorites", movie(2));
    lists = addToList(lists, "favorites", movie(1));
    assert.equal(lists.favorites.length, 2);
    assert.equal(lists.favorites[0].id, 1);
  });

  it("caps a list at 36 entries", () => {
    let lists = getEmptyLists();
    for (let id = 1; id <= 50; id += 1) lists = addToList(lists, "history", movie(id));
    assert.equal(lists.history.length, 36);
    // The cap drops the oldest, so the most recent addition survives.
    assert.equal(lists.history[0].id, 50);
  });

  it("does not touch the list it was not given", () => {
    const lists = addToList(getEmptyLists(), "favorites", movie(1));
    assert.equal(lists.watchLater.length, 0);
  });

  it("toggles on and back off", () => {
    const on = toggleList(getEmptyLists(), "watchLater", movie(7));
    assert.equal(isInList(on, "watchLater", movie(7)), true);
    const off = toggleList(on, "watchLater", movie(7));
    assert.equal(isInList(off, "watchLater", movie(7)), false);
  });

  it("removes by key, not by object identity", () => {
    const lists = addToList(getEmptyLists(), "favorites", movie(3));
    const after = removeFromList(lists, "favorites", { id: 3, source: "tmdb", mediaType: "movie" });
    assert.equal(after.favorites.length, 0);
  });

  it("drops entries with no id", () => {
    const lists = addToList(getEmptyLists(), "favorites", { source: "tmdb", mediaType: "movie" });
    assert.equal(lists.favorites.length, 0);
  });

  it("stores only the fields the app renders", () => {
    const lists = addToList(getEmptyLists(), "favorites", movie(9, { secret: "drop me" }));
    assert.equal("secret" in lists.favorites[0], false);
    assert.equal(lists.favorites[0].voteCount, 0);
  });
});

describe("mergeLists", () => {
  it("keeps remote entries ahead of local ones", () => {
    const merged = mergeLists(
      { favorites: [movie(2)] },
      { favorites: [movie(1)] }
    );
    assert.deepEqual(merged.favorites.map((item) => item.id), [1, 2]);
  });

  it("de-duplicates across the two sides", () => {
    const merged = mergeLists({ favorites: [movie(1)] }, { favorites: [movie(1)] });
    assert.equal(merged.favorites.length, 1);
  });

  it("fills in lists either side is missing", () => {
    const merged = mergeLists({}, {});
    assert.deepEqual(merged, getEmptyLists());
  });
});

describe("local storage", () => {
  it("round-trips a saved list", () => {
    saveLocalLists(addToList(getEmptyLists(), "history", movie(5)), "user-1");
    assert.equal(loadLocalLists("user-1").history[0].id, 5);
  });

  it("keeps each user's lists apart", () => {
    saveLocalLists(addToList(getEmptyLists(), "history", movie(5)), "user-1");
    assert.equal(loadLocalLists("user-2").history.length, 0);
  });

  it("returns empty lists rather than throwing on corrupt storage", () => {
    localStorage.setItem("pickflix.lists.v1", "{not json");
    assert.deepEqual(loadLocalLists(), getEmptyLists());
  });

  it("clears only the key it was asked to clear", () => {
    saveLocalLists(addToList(getEmptyLists(), "history", movie(5)), "user-1");
    saveLocalLists(addToList(getEmptyLists(), "history", movie(6)), "user-2");
    clearLocalLists("user-1");
    assert.equal(loadLocalLists("user-1").history.length, 0);
    assert.equal(loadLocalLists("user-2").history[0].id, 6);
  });
});

describe("persistLists", () => {
  it("writes local storage straight away", async () => {
    await persistLists({ uid: "user-1", lists: addToList(getEmptyLists(), "favorites", movie(1)) });
    assert.equal(loadLocalLists("user-1").favorites[0].id, 1);
  });

  it("sends nothing remote for a signed-out user", async () => {
    await persistLists({ uid: "", lists: addToList(getEmptyLists(), "favorites", movie(1)) });
    await flushLists();
    assert.equal(saveCalls.length, 0);
  });

  it("coalesces a burst of toggles into one remote write", async () => {
    let lists = getEmptyLists();
    for (let id = 1; id <= 5; id += 1) {
      lists = addToList(lists, "favorites", movie(id));
      await persistLists({ uid: "user-1", lists });
    }
    await flushLists();
    assert.equal(saveCalls.length, 1);
    // The one write must carry the final state, not the first.
    assert.equal(saveCalls[0].lists.favorites.length, 5);
  });

  it("does nothing when there is nothing pending", async () => {
    await flushLists();
    await flushLists();
    assert.equal(saveCalls.length, 0);
  });

  it("reports a failed remote write instead of rejecting", async () => {
    const seen = [];
    setListSyncErrorHandler((error) => seen.push(error));
    failNextSaves(new Error("offline"));
    await persistLists({ uid: "user-1", lists: addToList(getEmptyLists(), "favorites", movie(1)) });
    await assert.doesNotReject(flushLists());
    assert.equal(seen.length, 1);
    assert.equal(seen[0].message, "offline");
  });

  it("still saves locally when the remote write fails", async () => {
    failNextSaves(new Error("offline"));
    await persistLists({ uid: "user-1", lists: addToList(getEmptyLists(), "favorites", movie(1)) });
    await flushLists();
    assert.equal(loadLocalLists("user-1").favorites[0].id, 1);
  });
});
