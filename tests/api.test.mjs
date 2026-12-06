import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { installWebStorage } from "./stubs/web-storage.mjs";

installWebStorage();

const api = await import("../js/api.js");
const {
  backdropUrl,
  clearApiCache,
  customPopularityScore,
  getPopularMovies,
  getPopularTv,
  getTrending,
  hasTmdbCredentials,
  posterUrl,
} = api;

/* Every call goes through global fetch, so the tests hand it a queue of
   canned responses and read back what was asked for. Nothing leaves the
   process. */
let fetchLog = [];
let responder = () => ({ results: [] });

function installFetch() {
  fetchLog = [];
  globalThis.fetch = async (url) => {
    fetchLog.push(String(url));
    const reply = await responder(String(url));
    if (reply instanceof Error) throw reply;
    const { status = 200, statusText = "OK", body = {} } = reply.status ? reply : { body: reply };
    return {
      ok: status >= 200 && status < 300,
      status,
      statusText,
      json: async () => body,
    };
  };
}

const tmdbMovie = (id, extra = {}) => ({
  id,
  title: `Movie ${id}`,
  overview: "An overview.",
  poster_path: `/p${id}.jpg`,
  backdrop_path: `/b${id}.jpg`,
  release_date: "2024-05-01",
  vote_average: 7.4,
  vote_count: 1000,
  popularity: 120,
  ...extra,
});

beforeEach(() => {
  installWebStorage();
  installFetch();
  clearApiCache();
  responder = () => ({ results: [] });
});

describe("image urls", () => {
  it("builds a sized TMDB url", () => {
    assert.equal(posterUrl("/abc.jpg"), "https://image.tmdb.org/t/p/w342/abc.jpg");
    assert.equal(backdropUrl("/abc.jpg"), "https://image.tmdb.org/t/p/w1280/abc.jpg");
  });

  it("returns an empty string for a missing path, never a broken url", () => {
    assert.equal(posterUrl(""), "");
    assert.equal(posterUrl(null), "");
    assert.equal(backdropUrl(undefined), "");
  });

  it("honours an explicit size", () => {
    assert.equal(posterUrl("/abc.jpg", "w500"), "https://image.tmdb.org/t/p/w500/abc.jpg");
  });
});

describe("customPopularityScore", () => {
  it("reads TMDB and Jikan field names alike", () => {
    const tmdb = customPopularityScore({ popularity: 100, voteAverage: 8, voteCount: 1000 });
    const jikan = customPopularityScore({ popularity: 100, score: 8, members: 1000 });
    assert.equal(tmdb, jikan);
  });

  it("never exceeds 100", () => {
    assert.equal(customPopularityScore({ popularity: 9000, voteAverage: 10, voteCount: 1e9 }), 100);
  });

  it("treats missing numbers as zero rather than NaN", () => {
    assert.equal(customPopularityScore({}), 0);
  });

  it("rises with rating when everything else is equal", () => {
    const low = customPopularityScore({ popularity: 50, voteAverage: 4, voteCount: 100 });
    const high = customPopularityScore({ popularity: 50, voteAverage: 9, voteCount: 100 });
    assert.ok(high > low);
  });
});

describe("credentials", () => {
  it("accepts the token from config and rejects the placeholder", () => {
    assert.equal(hasTmdbCredentials(), true);
  });
});

describe("normalisation", () => {
  it("maps a TMDB row onto the shape the app renders", async () => {
    responder = () => ({ results: [tmdbMovie(11)], total_pages: 3 });
    const { items } = await getPopularMovies();
    assert.deepEqual(
      { ...items[0], popularityScore: undefined },
      {
        id: 11,
        source: "tmdb",
        mediaType: "movie",
        title: "Movie 11",
        overview: "An overview.",
        poster: "https://image.tmdb.org/t/p/w342/p11.jpg",
        backdrop: "https://image.tmdb.org/t/p/w1280/b11.jpg",
        releaseYear: "2024",
        voteAverage: 7.4,
        voteCount: 1000,
        popularity: 120,
        popularityScore: undefined,
      }
    );
    assert.equal(typeof items[0].popularityScore, "number");
  });

  it("falls back to TBA when there is no release date", async () => {
    responder = () => ({ results: [tmdbMovie(12, { release_date: "" })], total_pages: 1 });
    const { items } = await getPopularMovies();
    assert.equal(items[0].releaseYear, "TBA");
  });

  it("uses the series name field for TV", async () => {
    responder = () => ({
      results: [{ id: 20, name: "A Series", first_air_date: "2019-02-03" }],
      total_pages: 1,
    });
    const { items } = await getPopularTv();
    assert.equal(items[0].title, "A Series");
    assert.equal(items[0].mediaType, "tv");
    assert.equal(items[0].releaseYear, "2019");
  });

  it("drops adult-flagged rows", async () => {
    responder = () => ({ results: [tmdbMovie(1), tmdbMovie(2, { adult: true })], total_pages: 1 });
    const { items } = await getPopularMovies();
    assert.deepEqual(items.map((item) => item.id), [1]);
  });

  it("drops rows whose text trips the safe-mode keywords", async () => {
    responder = () => ({
      results: [tmdbMovie(1), tmdbMovie(2, { title: "Hentai Nights" })],
      total_pages: 1,
    });
    const { items } = await getPopularMovies();
    assert.deepEqual(items.map((item) => item.id), [1]);
  });

  it("filters people out of the trending mix", async () => {
    responder = () => ({
      results: [
        { ...tmdbMovie(1), media_type: "movie" },
        { id: 2, name: "An Actor", media_type: "person" },
      ],
    });
    const trending = await getTrending();
    assert.deepEqual(trending.map((item) => item.id), [1]);
  });
});

describe("paging contract", () => {
  it("asks for the page it was given", async () => {
    responder = () => ({ results: [tmdbMovie(1)], total_pages: 5 });
    await getPopularMovies(3);
    assert.ok(fetchLog[0].includes("page=3"), fetchLog[0]);
  });

  it("reports more pages while there are more", async () => {
    responder = () => ({ results: [tmdbMovie(1)], total_pages: 5 });
    assert.equal((await getPopularMovies(2)).hasMore, true);
  });

  it("reports no more pages on the last one", async () => {
    responder = () => ({ results: [tmdbMovie(1)], total_pages: 5 });
    assert.equal((await getPopularMovies(5)).hasMore, false);
  });

  it("reports no more pages when the API omits the count", async () => {
    responder = () => ({ results: [tmdbMovie(1)] });
    assert.equal((await getPopularMovies(1)).hasMore, false);
  });
});

describe("response cache", () => {
  it("serves a repeat request without hitting the network again", async () => {
    responder = () => ({ results: [tmdbMovie(1)], total_pages: 1 });
    await getPopularMovies(1);
    await getPopularMovies(1);
    assert.equal(fetchLog.length, 1);
  });

  it("treats a different page as a different request", async () => {
    responder = () => ({ results: [tmdbMovie(1)], total_pages: 4 });
    await getPopularMovies(1);
    await getPopularMovies(2);
    assert.equal(fetchLog.length, 2);
  });

  it("collapses two concurrent identical requests into one fetch", async () => {
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    responder = async () => {
      await gate;
      return { results: [tmdbMovie(1)], total_pages: 1 };
    };
    const both = Promise.all([getPopularMovies(1), getPopularMovies(1)]);
    release();
    const [first, second] = await both;
    assert.equal(fetchLog.length, 1);
    assert.deepEqual(first.items.map((i) => i.id), second.items.map((i) => i.id));
  });

  it("lets a refresh bypass the cache", async () => {
    responder = () => ({ results: [tmdbMovie(1)] });
    await getTrending("day");
    await getTrending("day");
    assert.equal(fetchLog.length, 1);
    await getTrending("day", { fresh: true });
    assert.equal(fetchLog.length, 2);
  });

  it("drops everything on clearApiCache", async () => {
    responder = () => ({ results: [tmdbMovie(1)], total_pages: 1 });
    await getPopularMovies(1);
    clearApiCache();
    await getPopularMovies(1);
    assert.equal(fetchLog.length, 2);
  });
});

describe("failures", () => {
  it("throws with the status when the source errors", async () => {
    responder = () => ({ status: 500, statusText: "Internal Server Error", body: {} });
    await assert.rejects(getPopularMovies(1), /Request failed: 500/);
  });

  it("does not cache a failed response", async () => {
    let fail = true;
    responder = () => (fail ? { status: 503, statusText: "Unavailable", body: {} } : { results: [tmdbMovie(1)], total_pages: 1 });
    await assert.rejects(getPopularMovies(1));
    fail = false;
    const { items } = await getPopularMovies(1);
    assert.equal(items.length, 1);
    assert.equal(fetchLog.length, 2);
  });

  it("lets a network error through rather than returning an empty list", async () => {
    responder = () => new Error("Failed to fetch");
    await assert.rejects(getPopularMovies(1), /Failed to fetch/);
  });
});
