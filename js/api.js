import { appConfig } from "./config.js";

const TMDB_BASE = "https://api.themoviedb.org/3";
const TMDB_IMAGE = "https://image.tmdb.org/t/p";
const JIKAN_BASE = "https://api.jikan.moe/v4";

const ADULT_KEYWORDS = [
  "adult",
  "porn",
  "erotic",
  "erotica",
  "hentai",
  "sexploitation",
  "xxx",
];

export const genreMap = {
  Action: 28,
  Comedy: 35,
  Drama: 18,
  Fantasy: 14,
  Horror: 27,
  Mystery: 9648,
  Romance: 10749,
  "Sci-Fi": 878,
  Thriller: 53,
};

const tvGenreMap = {
  Action: [10759],
  Comedy: [35],
  Drama: [18],
  Fantasy: [10765],
  Horror: [9648, 10765],
  Mystery: [9648],
  Romance: [18, 10766],
  "Sci-Fi": [10765],
  Thriller: [80, 9648],
};

const animeGenreMap = {
  Action: 1,
  Comedy: 4,
  Drama: 8,
  Fantasy: 10,
  Horror: 14,
  Mystery: 7,
  Romance: 22,
  "Sci-Fi": 24,
  Thriller: 41,
};

const animeMoodMap = {
  Happy: [4, 36, 2],
  Sad: [8, 22],
  Action: [1, 2, 41],
  Cozy: [36, 10],
  Curious: [7, 24, 37],
  Bold: [1, 41, 24],
};

export const moodMap = {
  Happy: { genres: [35, 10751, 12], label: "bright comedies and adventures" },
  Sad: { genres: [18, 10749], label: "emotional dramas" },
  Action: { genres: [28, 12, 53], label: "high-energy stories" },
  Cozy: { genres: [16, 10751, 14], label: "comfort watches" },
  Curious: { genres: [9648, 878, 99], label: "mysteries and ideas" },
  Bold: { genres: [80, 53, 878], label: "sharp thrillers" },
};

const tvMoodMap = {
  Happy: [35, 10751],
  Sad: [18],
  Action: [10759],
  Cozy: [16, 10751, 10765],
  Curious: [9648, 10765, 99],
  Bold: [80, 9648, 10765],
};

export function hasTmdbCredentials() {
  return Boolean(
    isConfiguredValue(appConfig.tmdbReadAccessToken) || isConfiguredValue(appConfig.tmdbApiKey)
  );
}

export function posterUrl(path, size = "w342") {
  return path ? `${TMDB_IMAGE}/${size}${path}` : "";
}

export function backdropUrl(path, size = "w1280") {
  return path ? `${TMDB_IMAGE}/${size}${path}` : "";
}

export function customPopularityScore(item) {
  const popularity = Number(item.popularity || 0);
  const rating = Number(item.voteAverage || item.score || 0);
  const votes = Number(item.voteCount || item.members || 0);
  const voteWeight = Math.log10(Math.max(votes, 1));
  return Math.min(100, Math.round(popularity * 0.22 + rating * 7.2 + voteWeight * 5));
}

export async function searchEverything(query) {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const tasks = [searchAnime(trimmed)];
  if (hasTmdbCredentials()) {
    tasks.unshift(searchTmdbMulti(trimmed));
  }

  const settled = await Promise.allSettled(tasks);
  return settled
    .flatMap((result) => (result.status === "fulfilled" ? result.value : []))
    .slice(0, 30);
}

export async function getHomeCollections() {
  const tmdbTasks = hasTmdbCredentials()
    ? [getTrending(), getPopularMovies(), getPopularTv(), getRecommendationsByFilters()]
    : [Promise.resolve([]), Promise.resolve([]), Promise.resolve([]), Promise.resolve([])];

  const [trending, movies, tv, recommendation, anime] = await Promise.all([
    ...tmdbTasks,
    getTopAnime(),
  ]);

  return { trending, movies: pageItems(movies), tv: pageItems(tv), recommendation, anime };
}

function pageItems(result) {
  return Array.isArray(result) ? result : result?.items || [];
}

export async function getTrending(timeWindow = "day", { fresh = false } = {}) {
  const data = await tmdbFetch(
    `/trending/all/${timeWindow}`,
    { language: appConfig.language },
    { cache: !fresh }
  );
  return normalizeTmdbList(data.results).filter((item) => item.mediaType !== "person");
}

export async function getPopularMovies(page = 1) {
  const data = await tmdbFetch("/movie/popular", {
    language: appConfig.language,
    region: appConfig.region,
    page: String(page),
  });
  return {
    items: normalizeTmdbList(data.results, "movie"),
    hasMore: page < Number(data.total_pages || 1),
  };
}

export async function getPopularTv(page = 1) {
  const data = await tmdbFetch("/tv/popular", {
    language: appConfig.language,
    page: String(page),
  });
  return {
    items: normalizeTmdbList(data.results, "tv"),
    hasMore: page < Number(data.total_pages || 1),
  };
}

export async function searchTmdbMulti(query) {
  const data = await tmdbFetch("/search/multi", {
    query,
    include_adult: "false",
    language: appConfig.language,
    page: "1",
  });
  return normalizeTmdbList(data.results).filter((item) => item.mediaType !== "person");
}

export async function getRecommendationsByFilters({
  mood = "Curious",
  genre,
  rating = 7,
  time = "evening",
  mediaType = "movie",
} = {}) {
  if (mediaType === "anime") {
    return getAnimeRecommendationsByFilters({ mood, genre, rating });
  }
  if (!hasTmdbCredentials()) return [];
  const normalizedMediaType = mediaType === "tv" ? "tv" : "movie";
  const discoverPath = normalizedMediaType === "tv" ? "/discover/tv" : "/discover/movie";
  const runtime = runtimeForTime(time);
  const genres = recommendationGenresFor(normalizedMediaType, mood, genre);
  const baseParams = {
    include_adult: "false",
    language: appConfig.language,
    sort_by: "popularity.desc",
    "vote_average.gte": String(rating),
    "with_runtime.lte": String(runtime.max),
    "with_runtime.gte": String(runtime.min),
    with_genres: genres.filter(Boolean).join("|"),
  };
  const voteThresholds = [120, 60, 20];
  for (const minVotes of voteThresholds) {
    const data = await tmdbFetch(discoverPath, {
      ...baseParams,
      "vote_count.gte": String(minVotes),
      ...(normalizedMediaType === "movie"
        ? {
            include_video: "false",
            region: appConfig.region,
          }
        : {}),
    });
    const results = normalizeTmdbList(data.results, normalizedMediaType);
    if (results.length) return results;
  }
  return [];
}

function recommendationGenresFor(mediaType, mood, genre) {
  if (mediaType === "tv") {
    return genre ? tvGenreMap[genre] || [] : tvMoodMap[mood] || tvMoodMap.Curious;
  }
  return genre ? [genreMap[genre]] : moodMap[mood]?.genres || moodMap.Curious.genres;
}

export async function getBecauseYouWatched(item) {
  if (!item || item.source !== "tmdb" || !hasTmdbCredentials()) return [];
  const path = item.mediaType === "tv" ? `/tv/${item.id}/recommendations` : `/movie/${item.id}/recommendations`;
  const data = await tmdbFetch(path, {
    include_adult: "false",
    language: appConfig.language,
    page: "1",
  });
  return normalizeTmdbList(data.results, item.mediaType).slice(0, 16);
}

export async function getDetails(item) {
  if (!item) return null;

  if (item.source === "anime") {
    const data = await jikanFetch(`${JIKAN_BASE}/anime/${item.id}/full`);
    return normalizeAnime(data.data);
  }

  const type = item.mediaType === "tv" ? "tv" : "movie";
  const data = await tmdbFetch(`/${type}/${item.id}`, {
    append_to_response: "videos,recommendations",
    include_adult: "false",
    language: appConfig.language,
  });

  const details = normalizeTmdb(data, type);
  details.runtime = type === "tv" ? data.episode_run_time?.[0] : data.runtime;
  details.genres = data.genres?.map((genre) => genre.name) || [];
  details.trailer = pickTrailer(data.videos?.results || []);
  details.recommendations = normalizeTmdbList(data.recommendations?.results || [], type).slice(0, 12);
  return details;
}

export async function getTopAnime() {
  const data = await jikanFetch(`${JIKAN_BASE}/top/anime?filter=bypopularity&sfw=true&limit=18`);
  return normalizeAnimeList(data.data);
}

export async function getSeasonAnime(page = 1) {
  const data = await jikanFetch(`${JIKAN_BASE}/seasons/now?sfw=true&limit=24&page=${page}`);
  return {
    items: normalizeAnimeList(data.data),
    hasMore: Boolean(data.pagination?.has_next_page),
  };
}

export async function searchAnime(query) {
  const url = new URL(`${JIKAN_BASE}/anime`);
  url.searchParams.set("q", query);
  url.searchParams.set("sfw", "true");
  url.searchParams.set("limit", "12");
  const data = await jikanFetch(url.toString());
  return normalizeAnimeList(data.data);
}

async function getAnimeRecommendationsByFilters({ mood = "Curious", genre, rating = 7 } = {}) {
  const genres = genre ? [animeGenreMap[genre]] : animeMoodMap[mood] || animeMoodMap.Curious;
  const url = new URL(`${JIKAN_BASE}/anime`);
  url.searchParams.set("sfw", "true");
  url.searchParams.set("limit", "24");
  url.searchParams.set("order_by", "popularity");
  url.searchParams.set("sort", "asc");
  url.searchParams.set("min_score", String(rating));
  url.searchParams.set("genres", genres.filter(Boolean).join(","));
  const data = await jikanFetch(url.toString());
  return normalizeAnimeList(data.data);
}

async function tmdbFetch(path, params = {}, options = {}) {
  if (!hasTmdbCredentials()) {
    throw new Error("TMDB credentials are missing. Add them in js/config.js.");
  }

  const url = new URL(`${TMDB_BASE}${path}`);
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "") {
      url.searchParams.set(key, value);
    }
  });

  const headers = { accept: "application/json" };
  if (isConfiguredValue(appConfig.tmdbApiKey)) {
    url.searchParams.set("api_key", appConfig.tmdbApiKey);
  } else {
    headers.Authorization = `Bearer ${appConfig.tmdbReadAccessToken}`;
  }

  return fetchJson(url.toString(), { headers }, options);
}

/* ------------------------------------------------------------------
   Jikan throttle

   Jikan is a free, unauthenticated API and rate-limits hard: roughly
   three requests a second and sixty a minute, answering 429 beyond
   that. PickFlix can fire several anime calls at once (top chart,
   seasonal, search suggestions, mood recommendations), so they are
   queued through a single lane with a minimum gap, and a 429 is retried
   with backoff instead of surfacing as "Request failed: 429".
   ------------------------------------------------------------------ */

const JIKAN_MIN_GAP_MS = 400;
const JIKAN_MAX_RETRIES = 3;
let jikanLane = Promise.resolve();
let jikanLastCall = 0;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function jikanFetch(url, options = {}) {
  const run = jikanLane.then(async () => {
    const gap = Date.now() - jikanLastCall;
    if (gap < JIKAN_MIN_GAP_MS) await wait(JIKAN_MIN_GAP_MS - gap);

    for (let attempt = 0; ; attempt += 1) {
      try {
        jikanLastCall = Date.now();
        return await fetchJson(url, options);
      } catch (error) {
        const rateLimited = /\b429\b/.test(String(error?.message));
        if (!rateLimited || attempt >= JIKAN_MAX_RETRIES) throw error;
        await wait(JIKAN_MIN_GAP_MS * 2 ** (attempt + 1));
      }
    }
  });

  // One failure must not wedge the lane for every later call.
  jikanLane = run.catch(() => {});
  return run;
}

/* ------------------------------------------------------------------
   Response cache

   Navigating between Home, Movies, Series and Anime re-runs the same
   discover and top-chart calls, and TMDB counts every one of them. A
   short-lived cache keyed on the full URL serves repeat views from
   memory, and in-flight requests are shared so two callers asking for
   the same URL at once make one request, not two.

   Entries also land in sessionStorage so a reload inside the same tab
   starts warm. Anything older than CACHE_TTL_MS is treated as missing.
   ------------------------------------------------------------------ */

const CACHE_TTL_MS = 5 * 60 * 1000;
const CACHE_PREFIX = "pickflix.cache.";
const memoryCache = new Map();
const inFlight = new Map();

function cacheRead(key) {
  const hit = memoryCache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;
  if (hit) memoryCache.delete(key);

  try {
    const raw = sessionStorage.getItem(CACHE_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (Date.now() - parsed.at >= CACHE_TTL_MS) {
      sessionStorage.removeItem(CACHE_PREFIX + key);
      return null;
    }
    memoryCache.set(key, parsed);
    return parsed.value;
  } catch {
    return null;
  }
}

function cacheWrite(key, value) {
  const entry = { at: Date.now(), value };
  memoryCache.set(key, entry);
  try {
    sessionStorage.setItem(CACHE_PREFIX + key, JSON.stringify(entry));
  } catch {
    // Quota or a private-mode storage block: memory alone is fine.
  }
}

export function clearApiCache() {
  memoryCache.clear();
  inFlight.clear();
  try {
    Object.keys(sessionStorage)
      .filter((key) => key.startsWith(CACHE_PREFIX))
      .forEach((key) => sessionStorage.removeItem(key));
  } catch {
    // Nothing to clear if storage is unavailable.
  }
}

async function fetchJson(url, options = {}, { cache = true } = {}) {
  if (cache) {
    const cached = cacheRead(url);
    if (cached) return cached;
    const pending = inFlight.get(url);
    if (pending) return pending;
  }

  const request = (async () => {
    const response = await fetch(url, options);
    if (!response.ok) {
      throw new Error(`Request failed: ${response.status} ${response.statusText}`);
    }
    const data = await response.json();
    if (cache) cacheWrite(url, data);
    return data;
  })();

  if (!cache) return request;

  inFlight.set(url, request);
  try {
    return await request;
  } finally {
    inFlight.delete(url);
  }
}

function normalizeTmdbList(list = [], fallbackType = "movie") {
  return list.map((item) => normalizeTmdb(item, item.media_type || fallbackType)).filter(Boolean).filter(isSafeItem);
}

function normalizeTmdb(item, mediaType = "movie") {
  if (!item || item.adult) return null;
  const title = item.title || item.name || item.original_title || item.original_name || "Untitled";
  const releaseDate = item.release_date || item.first_air_date || "";
  const normalized = {
    id: item.id,
    source: "tmdb",
    mediaType,
    title,
    overview: item.overview || "No overview available yet.",
    poster: posterUrl(item.poster_path),
    backdrop: backdropUrl(item.backdrop_path),
    releaseYear: releaseDate ? releaseDate.slice(0, 4) : "TBA",
    voteAverage: Number(item.vote_average || 0),
    voteCount: Number(item.vote_count || 0),
    popularity: Number(item.popularity || 0),
  };
  normalized.popularityScore = customPopularityScore(normalized);
  return normalized;
}

function normalizeAnimeList(list = []) {
  return list.map(normalizeAnime).filter(Boolean).filter(isSafeItem);
}

function normalizeAnime(item) {
  if (!item) return null;
  const normalized = {
    id: item.mal_id,
    source: "anime",
    mediaType: "anime",
    title: item.title_english || item.title || "Untitled anime",
    overview: item.synopsis || "No synopsis available yet.",
    poster: item.images?.webp?.large_image_url || item.images?.jpg?.large_image_url || "",
    backdrop: item.trailer?.images?.maximum_image_url || item.images?.webp?.large_image_url || "",
    releaseYear: item.year || item.aired?.from?.slice(0, 4) || "TBA",
    voteAverage: Number(item.score || 0),
    voteCount: Number(item.scored_by || item.members || 0),
    popularity: Number(item.popularity || 0),
    rating: item.rating || "SFW",
    trailer: item.trailer?.youtube_id
      ? {
          key: item.trailer.youtube_id,
          name: item.trailer.title || "Trailer",
          site: "YouTube",
        }
      : null,
    genres: item.genres?.map((genre) => genre.name) || [],
  };
  normalized.popularityScore = customPopularityScore(normalized);
  return normalized;
}

function pickTrailer(videos) {
  return (
    videos.find((video) => video.site === "YouTube" && video.type === "Trailer" && video.official) ||
    videos.find((video) => video.site === "YouTube" && video.type === "Trailer") ||
    videos.find((video) => video.site === "YouTube") ||
    null
  );
}

function runtimeForTime(time) {
  const ranges = {
    quick: { min: 55, max: 95 },
    evening: { min: 80, max: 135 },
    weekend: { min: 100, max: 210 },
  };
  return ranges[time] || ranges.evening;
}

function isSafeItem(item) {
  if (!appConfig.safeMode) return true;
  const haystack = `${item.title} ${item.overview} ${item.rating || ""}`.toLowerCase();
  return !ADULT_KEYWORDS.some((keyword) => haystack.includes(keyword));
}

function isConfiguredValue(value) {
  return Boolean(value && !String(value).startsWith("YOUR_"));
}
