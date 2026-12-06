import {
  clearApiCache,
  customPopularityScore,
  genreMap,
  getBecauseYouWatched,
  getDetails,
  getHomeCollections,
  getPopularMovies,
  getPopularTv,
  getRecommendationsByFilters,
  getSeasonAnime,
  getTrending,
  hasTmdbCredentials,
  moodMap,
  searchEverything,
} from "./api.js?v=20260505-3";
import { appConfig } from "./config.js";
import {
  ensureUserDocument,
  findUserByFriendCode,
  formatFirebaseError,
  getFriendCodeForUser,
  initializeFirebase,
  isFirebaseConfigured,
  loginWithEmail,
  logout,
  observeAuth,
  publishOwnFriendProfile,
  saveFriendReference,
  signUpWithEmail,
} from "./firebase-service.js?v=20260506-8";
import {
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
} from "./storage.js?v=20261206-1";

const state = {
  route: "auth",
  authMode: "login",
  user: null,
  profile: null,
  friendProfile: null,
  lists: loadLocalLists(),
  selectedMood: "Curious",
  selectedGenre: "",
  rating: 7,
  time: "evening",
  recommendationMediaType: "movie",
  collections: {
    trending: [],
    movies: [],
    tv: [],
    anime: [],
    recommendation: [],
  },
  detailsItem: null,
  returnRoute: "home",
  warnedAboutMissingTmdb: false,
};

const els = {};
const THEME_STORAGE_KEY = "pickflix.theme";
let scheduleRecommendationRefresh;

document.addEventListener("DOMContentLoaded", () => {
  cacheElements();
  initializeFirebase();
  setupUi();
  renderShell();
  renderSkeletons();
  bindAuth();
  loadInitialData();
  scheduleRecommendationPlacementGuard();
});

function cacheElements() {
  [
    "hero",
    "heroBackdrop",
    "heroOverview",
    "heroMeta",
    "heroDetails",
    "surpriseMe",
    "searchInput",
    "searchButton",
    "suggestions",
    "searchResultsSection",
    "searchResults",
    "moodChips",
    "genreChips",
    "ratingFilter",
    "ratingOutput",
    "timeFilter",
    "applyFilters",
    "recommendationTitle",
    "trendingRail",
    "recommendationRail",
    "movieRail",
    "tvRail",
    "animeRail",
    "becauseTitle",
    "becauseRail",
    "friendBecauseTitle",
    "friendBecauseRail",
    "historyRail",
    "continueRail",
    "watchLaterRail",
    "favoritesRail",
    "moviesGrid",
    "tvGrid",
    "animeGrid",
    "recoBlock",
    "detailsPage",
    "routeAnnouncer",
    "dashboardName",
    "historyCount",
    "favoriteCount",
    "watchLaterCount",
    "authAction",
    "themeToggle",
    "authForm",
    "authSubmit",
    "authPosterWall",
    "displayName",
    "email",
    "password",
    "firebaseStatus",
    "profileName",
    "profileEmail",
    "friendCode",
    "profileSubtitle",
    "copyFriendCode",
    "friendCodeForm",
    "friendCodeInput",
    "connectFriendCode",
    "friendConnectionStatus",
    "logoutProfile",
    "safeModeToggle",
    "clearLocalData",
    "toast",
    "userAvatar",
    "userAvatarContainer",
  ].forEach((id) => {
    els[id] = document.getElementById(id);
  });
}

function setupUi() {
  scheduleRecommendationRefresh = debounce(() => refreshRecommendations(), 350);

  // Remote list writes are debounced, so a tab being hidden or closed
  // has to push whatever is still pending.
  setListSyncErrorHandler(handleListSyncError);
  window.addEventListener("pagehide", () => void flushLists());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") void flushLists();
  });

  window.addEventListener("hashchange", () => navigateFromHash());

  // Coming back from a dead connection should not need six separate
  // clicks on six separate rows.
  window.addEventListener("online", () => {
    if (!failedLoaders.size) return;
    showToast("Back online. Retrying what failed.");
    retryFailedLoaders();
  });

  document.querySelectorAll("[data-route]").forEach((link) => {
    link.addEventListener("click", (event) => {
      event.preventDefault();
      navigate(event.currentTarget.dataset.route);
    });
  });

  els.authAction.addEventListener("click", async () => {
    if (state.user) {
      await logout();
      showToast("Signed out. Your local lists are still here.");
    } else {
      navigate("auth");
    }
  });

  els.logoutProfile.addEventListener("click", async () => {
    if (!state.user) {
      navigate("auth");
      return;
    }
    await logout();
    showToast("Signed out. Your local lists are still here.");
  });

  els.userAvatar.addEventListener("click", async () => {
    if (state.user) {
      navigate("profile");
    }
  });

  loadTheme();
  els.themeToggle.addEventListener("click", () => {
    const nextTheme = document.body.classList.contains("light") ? "dark" : "light";
    applyTheme(nextTheme);
  });

  els.surpriseMe.addEventListener("click", () => {
    const item = randomMedia([
      ...state.collections.trending,
      ...state.collections.movies,
      ...state.collections.tv,
      ...state.collections.anime,
    ]);
    if (item) openDetails(item);
  });

  els.heroDetails.addEventListener("click", () => {
    const item = state.collections.trending[0] || state.collections.movies[0] || state.collections.anime[0];
    if (item) openDetails(item);
  });

  els.searchButton.addEventListener("click", () => runSearch(els.searchInput.value));
  els.searchInput.addEventListener(
    "input",
    debounce(async (event) => {
      const query = event.target.value.trim();
      if (query.length < 2) {
        renderSuggestions([]);
        return;
      }
      const token = nextSearchToken("suggest");
      try {
        const results = (await searchEverything(query)).slice(0, 6);
        if (isCurrentSearch("suggest", token)) renderSuggestions(results);
      } catch (error) {
        if (isCurrentSearch("suggest", token)) renderSuggestions([]);
      }
    }, 260)
  );
  els.searchInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") runSearch(els.searchInput.value);
    if (event.key === "Escape") renderSuggestions([]);
  });

  els.ratingFilter.addEventListener("input", (event) => {
    state.rating = Number(event.target.value);
    const label = `${state.rating.toFixed(1)}+`;
    els.ratingOutput.value = label;
    els.ratingOutput.textContent = label;
    paintRangeFill(els.ratingFilter);
    scheduleRecommendationRefresh?.();
  });
  paintRangeFill(els.ratingFilter);

  els.timeFilter.addEventListener("change", (event) => {
    state.time = event.target.value;
    scheduleRecommendationRefresh?.();
  });

  els.applyFilters.addEventListener("click", refreshRecommendations);
  document.querySelectorAll("[data-refresh]").forEach((button) => {
    button.addEventListener("click", () => loadTrending({ fresh: true }));
  });

  els.copyFriendCode.addEventListener("click", async () => {
    try {
      if (state.user) {
        state.profile = await publishOwnFriendProfile(state.user, state.lists);
        renderPersonalSections();
      }
      const code = currentFriendCode();
      els.friendCode.textContent = code;
      await navigator.clipboard?.writeText(code);
      showToast(`Friend code copied: ${code}`);
    } catch (error) {
      const message = formatFirebaseError(error);
      els.friendConnectionStatus.textContent = message;
      showToast(message);
    }
  });

  els.friendCodeForm.addEventListener("submit", connectFriendCode);
  els.friendCodeInput.addEventListener("input", () => {
    els.connectFriendCode.textContent = "Fetch";
    els.connectFriendCode.classList.remove("fetched");
  });

  els.clearLocalData.addEventListener("click", () => {
    clearLocalLists(state.user?.uid);
    clearApiCache();
    state.lists = getEmptyLists();
    renderPersonalSections();
    void persistLists({ uid: state.user?.uid, lists: state.lists }).catch(handleListSyncError);
    showToast("PickFlix lists cleared.");
  });

  els.safeModeToggle.checked = Boolean(appConfig.safeMode);
  els.safeModeToggle.addEventListener("change", async (event) => {
    appConfig.safeMode = event.target.checked;
    clearApiCache();
    showToast(appConfig.safeMode ? "Strict safety filter enabled." : "Strict safety filter relaxed.");
    renderSkeletons();
    await loadInitialData();
    renderPersonalSections();
  });

  createChips();
  navigateFromHash();
}

function bindAuth() {
  els.authForm.classList.add("signup-hidden");
  updateFirebaseStatus();

  document.querySelectorAll("[data-auth-mode]").forEach((button) => {
    button.addEventListener("click", () => {
      state.authMode = button.dataset.authMode;
      document.querySelectorAll("[data-auth-mode]").forEach((tab) => tab.classList.toggle("active", tab === button));
      els.authForm.classList.toggle("signup-hidden", state.authMode === "login");
      els.authSubmit.textContent = state.authMode === "login" ? "Login" : "Create account";
      els.password.autocomplete = state.authMode === "login" ? "current-password" : "new-password";
    });
  });

  els.authForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!isFirebaseConfigured()) {
      showToast("Add Firebase keys in js/config.js to enable login and signup.");
      return;
    }

    const payload = {
      email: els.email.value.trim(),
      password: els.password.value,
      displayName: els.displayName.value.trim(),
    };

    try {
      els.authSubmit.disabled = true;
      els.authSubmit.textContent = state.authMode === "login" ? "Logging in..." : "Creating...";
      if (state.authMode === "login") {
        await loginWithEmail(payload);
      } else {
        await signUpWithEmail(payload);
      }
      els.authForm.reset();
      navigate("dashboard");
      showToast("You are in. PickFlix is ready.");
    } catch (error) {
      const message = formatFirebaseError(error);
      els.firebaseStatus.textContent = message;
      showToast(message);
    } finally {
      els.authSubmit.disabled = false;
      els.authSubmit.textContent = state.authMode === "login" ? "Login" : "Create account";
    }
  });

  observeAuth((user) => {
    state.user = user;
    if (!user) {
      state.profile = null;
      state.friendProfile = null;
      state.lists = loadLocalLists();
      if (state.route !== "auth") navigate("auth");
      renderShell();
      renderPersonalSections();
      placeRecommendationBlock();
      return;
    }

    state.lists = loadLocalLists(user.uid);
    state.friendProfile = null;
    // Honour a deep link such as #movies instead of always landing on
    // home; navigate() falls back to home for anything it cannot show.
    if (state.route === "auth") navigate(window.location.hash.replace("#", "") || "home");
    renderShell();
    renderPersonalSections();
    placeRecommendationBlock();
    syncAuthProfile(user);
  });
}

async function syncAuthProfile(user) {
  const currentUid = user?.uid;
  const profile = await ensureUserDocument(user);
  if (state.user?.uid !== currentUid) return;

  state.profile = profile;
  state.lists = mergeLists(loadLocalLists(user.uid), profile?.lists);
  saveLocalLists(state.lists, user.uid);
  state.friendProfile = await loadLinkedFriendProfile(profile);

  renderShell();
  renderPersonalSections();
}

async function loadLinkedFriendProfile(profile) {
  if (!profile) return null;
  try {
    if (profile.friendCodeReference) {
      return findUserByFriendCode(profile.friendCodeReference);
    }
  } catch (error) {
    console.warn("PickFlix friend profile sync failed.", error);
  }
  return null;
}

async function connectFriendCode(event) {
  event.preventDefault();
  if (!state.user) {
    navigate("auth");
    showToast("Login first to connect a friend code.");
    return;
  }
  const code = els.friendCodeInput.value.trim();
  if (!code) {
    showToast("Enter a friend code first.");
    return;
  }

  try {
    els.connectFriendCode.disabled = true;
    els.connectFriendCode.classList.remove("fetched");
    els.connectFriendCode.textContent = "Fetching...";
    const friendProfile = await findUserByFriendCode(code);
    if (!friendProfile) {
      els.friendConnectionStatus.textContent =
        "No public PickFlix profile was found for that code. Ask your friend to login or copy their code once, then try again.";
      showToast("Friend profile not found.");
      return;
    }
    if (friendProfile.uid === state.user.uid || friendProfile.friendCode === currentFriendCode()) {
      els.friendConnectionStatus.textContent = "Use a friend's code, not your own code.";
      showToast("That is your own friend code.");
      return;
    }

    const savedFriendProfile = (await saveFriendReference(state.user.uid, friendProfile)) || friendProfile;
    state.profile = {
      ...state.profile,
      friendUid: "",
      friendCodeReference: savedFriendProfile.friendCode,
      friendName: savedFriendProfile.displayName || "PickFlix friend",
    };
    state.friendProfile = savedFriendProfile;
    els.friendCodeInput.value = savedFriendProfile.friendCode;
    els.connectFriendCode.classList.add("fetched");
    els.connectFriendCode.textContent = "Fetched";
    renderPersonalSections();
    showToast(`Connected ${state.profile.friendName}.`);
  } catch (error) {
    const message = formatFirebaseError(error);
    els.friendConnectionStatus.textContent = message;
    showToast(message);
  } finally {
    els.connectFriendCode.disabled = false;
    if (!els.connectFriendCode.classList.contains("fetched")) {
      els.connectFriendCode.textContent = "Fetch";
    }
  }
}

async function loadInitialData() {
  try {
    const data = await getHomeCollections();
    const { recommendation, ...collections } = data;
    state.collections = {
      ...state.collections,
      ...collections,
      ...(state.recommendationMediaType === "movie" ? { recommendation } : {}),
    };
    renderAuthPosterWall([
      ...state.collections.movies,
      ...state.collections.tv,
      ...state.collections.anime,
      ...state.collections.trending,
    ]);
    renderHomeCollections();
    renderHero(data.trending[0] || data.movies[0] || data.anime[0]);
    await loadCatalogPages();
    await loadBecauseYouWatched();
  } catch (error) {
    renderHomeCollections();
    // The home collections are fetched with Promise.all, so one dead
    // endpoint leaves every row empty. A toast for that disappears in a
    // few seconds and leaves no way back, so each row that came back
    // with nothing gets its own retry instead.
    [els.trendingRail, els.recommendationRail, els.movieRail, els.tvRail, els.animeRail].forEach((rail) => {
      if (rail && !rail.querySelector(".media-card")) renderError(rail, error, () => loadInitialData());
    });
  } finally {
    placeRecommendationBlock();
  }
}

/* ------------------------------------------------------------------
   Catalog paging

   The catalog pages showed one page of results and stopped: twenty
   movies, twenty series, twenty-four anime, with no way to reach the
   rest of a chart that runs to hundreds. Each page keeps its own cursor
   and appends.
   ------------------------------------------------------------------ */

const catalogs = {
  movies: {
    grid: "moviesGrid",
    fetch: (page) => (hasTmdbCredentials() ? getPopularMovies(page) : emptyPage()),
    empty: () => tmdbEmptyMessage("load live movie charts"),
    label: "movies",
  },
  tv: {
    grid: "tvGrid",
    fetch: (page) => (hasTmdbCredentials() ? getPopularTv(page) : emptyPage()),
    empty: () => tmdbEmptyMessage("load live TV charts"),
    label: "series",
  },
  anime: {
    grid: "animeGrid",
    fetch: (page) => getSeasonAnime(page),
    empty: () => "Seasonal anime could not be loaded right now.",
    label: "anime",
  },
};

const catalogState = {};

function emptyPage() {
  return Promise.resolve({ items: [], hasMore: false });
}

async function loadCatalogPages() {
  await Promise.all(Object.keys(catalogs).map((name) => loadCatalogPage(name, { reset: true })));
}

async function loadCatalogPage(name, { reset = false } = {}) {
  const config = catalogs[name];
  if (!config) return;
  const current = catalogState[name] || { items: [], page: 0, hasMore: true, loading: false };
  if (current.loading) return;
  if (reset) {
    current.items = [];
    current.page = 0;
    current.hasMore = true;
  }
  if (!current.hasMore && !reset) return;

  current.loading = true;
  catalogState[name] = current;
  renderCatalogMore(name);

  try {
    const result = await config.fetch(current.page + 1);
    const incoming = Array.isArray(result) ? result : result.items;
    const seen = new Set(current.items.map(mediaKey));
    current.items = current.items.concat(incoming.filter((item) => !seen.has(mediaKey(item))));
    current.page += 1;
    current.hasMore = Array.isArray(result) ? false : Boolean(result.hasMore);
    renderGrid(els[config.grid], current.items, config.empty());
  } catch (error) {
    current.hasMore = false;
    if (!current.items.length) renderError(els[config.grid], error, () => loadCatalogPage(name, { reset: true }));
  } finally {
    current.loading = false;
    renderCatalogMore(name);
  }
}

function renderCatalogMore(name) {
  const config = catalogs[name];
  const grid = els[config.grid];
  const page = grid?.parentElement;
  if (!grid || !page) return;

  let button = page.querySelector(`[data-load-more="${name}"]`);
  const state = catalogState[name] || {};
  const needed = Boolean(state.items?.length) && state.hasMore !== false;

  if (!needed && !state.loading) {
    button?.remove();
    return;
  }
  if (!button) {
    button = document.createElement("button");
    button.type = "button";
    button.className = "secondary-button load-more";
    button.dataset.loadMore = name;
    button.addEventListener("click", () => loadCatalogPage(name));
    grid.insertAdjacentElement("afterend", button);
  }
  button.disabled = Boolean(state.loading);
  button.textContent = state.loading ? "Loading..." : `Load more ${config.label}`;
}

async function loadTrending({ fresh = false } = {}) {
  renderSkeletonRail(els.trendingRail, 8);
  try {
    // "Refresh" has to mean refresh, so it bypasses the response cache.
    state.collections.trending = await getTrending("day", { fresh });
    renderRail(els.trendingRail, state.collections.trending, "Add a TMDB key to load trending titles.");
    renderHero(state.collections.trending[0]);
  } catch (error) {
    renderError(els.trendingRail, error, () => loadTrending({ fresh }));
  }
}

async function refreshRecommendations() {
  const mediaType = recommendationMediaTypeForRoute();
  state.recommendationMediaType = mediaType;
  renderSkeletonRail(els.recommendationRail, 8);
  try {
    const recommendations = await getRecommendationsByFilters({
      mood: state.selectedMood,
      genre: state.selectedGenre,
      rating: state.rating,
      time: state.time,
      mediaType,
    });
    if (mediaType !== state.recommendationMediaType) return;
    state.collections.recommendation = recommendations;
    const filterName = state.selectedGenre || moodMap[state.selectedMood]?.label || "fresh picks";
    els.recommendationTitle.textContent = `For ${filterName} ${recommendationTypeLabel(mediaType).toLowerCase()}`;
    const emptyMessage =
      mediaType === "anime"
        ? recommendationEmptyMessage(mediaType)
        : hasTmdbCredentials()
          ? recommendationEmptyMessage(mediaType)
          : tmdbEmptyMessage(`generate ${recommendationTypeLabel(mediaType).toLowerCase()} recommendations`);
    renderRail(
      els.recommendationRail,
      state.collections.recommendation,
      emptyMessage
    );
  } catch (error) {
    renderError(els.recommendationRail, error, () => refreshRecommendations());
  }
}

/* Search responses can land out of order. TMDB and Jikan are fetched in
   parallel and Jikan is queued behind a 400ms throttle, so a short query
   typed first can easily resolve after the longer one that replaced it
   and overwrite the newer results. Each search takes a token and only
   renders if it is still the latest for its target. */

const searchTokens = { suggest: 0, results: 0 };

function nextSearchToken(target) {
  searchTokens[target] += 1;
  return searchTokens[target];
}

function isCurrentSearch(target, token) {
  return searchTokens[target] === token;
}

async function runSearch(query) {
  const trimmed = query.trim();
  if (!trimmed) return;
  renderSuggestions([]);
  nextSearchToken("suggest");
  els.searchResultsSection.hidden = false;
  renderSkeletonRail(els.searchResults, 6);

  const token = nextSearchToken("results");
  try {
    const results = await searchEverything(trimmed);
    if (!isCurrentSearch("results", token)) return;
    renderRail(els.searchResults, results, "No safe results found for that search.");
  } catch (error) {
    if (!isCurrentSearch("results", token)) return;
    renderError(els.searchResults, error, () => runSearch(trimmed));
  }
}

async function openDetails(item) {
  state.detailsItem = item;
  state.lists = addToList(state.lists, "history", item);
  state.lists = addToList(state.lists, "continueWatching", item);
  renderPersonalSections();
  navigate("details");
  void persistLists({ uid: state.user?.uid, lists: state.lists }).catch(handleListSyncError);

  wireDetailsBack();
  els.detailsPage.innerHTML = `
    <section class="details-hero">
      <div class="details-backdrop" style="${item.backdrop ? `background-image: url('${escapeAttribute(item.backdrop)}')` : ""}"></div>
      <div class="details-copy">
        ${backButtonTemplate()}
        <p class="eyebrow">${labelFor(item)}</p>
        <h1>${escapeHtml(item.title)}</h1>
        <div class="details-meta">
          <span>${escapeHtml(String(item.releaseYear || "TBA"))}</span>
          <span>${formatRating(item.voteAverage)}</span>
          <span>Pick score ${customPopularityScore(item)}</span>
        </div>
        <p>${escapeHtml(item.overview || "Loading details...")}</p>
      </div>
    </section>
    <section class="details-body">
      <article class="details-card">
        <p class="section-kicker">Details</p>
        <h2>Loading the finer points</h2>
      </article>
    </section>
  `;
  focusPageHeading("details");
  announce(`${item.title}, details`);

  try {
    const details = await getDetails(item);
    renderDetails(details || item);
  } catch (error) {
    showToast(error.message);
    renderDetails(item);
  }
}

function renderDetails(item) {
  const trailer = item.trailer?.key;
  const trailerEmbedUrl = trailer ? buildYouTubeEmbedUrl(trailer) : "";
  const genres = item.genres?.length ? item.genres.join(", ") : labelFor(item);
  const isWatched = isInList(state.lists, "history", item) && !isInList(state.lists, "continueWatching", item);
  // This render replaces the markup focus is sitting in, which would
  // drop the caret back to the top of the document. Only re-place it if
  // the user has not already moved focus somewhere else.
  const keepFocus = els.detailsPage.contains(document.activeElement) || document.activeElement === document.body;
  wireDetailsBack();
  els.detailsPage.innerHTML = `
    <section class="details-hero">
      <div class="details-backdrop" style="${item.backdrop ? `background-image: url('${escapeAttribute(item.backdrop)}')` : ""}"></div>
      <div class="details-copy">
        ${backButtonTemplate()}
        <p class="eyebrow">${labelFor(item)}</p>
        <h1>${escapeHtml(item.title)}</h1>
        <div class="details-meta">
          <span>${escapeHtml(String(item.releaseYear || "TBA"))}</span>
          <span>${formatRating(item.voteAverage)}</span>
          <span>${escapeHtml(genres)}</span>
          <span>Pick score ${customPopularityScore(item)}</span>
        </div>
        <p>${escapeHtml(item.overview || "No overview available.")}</p>
        <div class="hero-actions">
          <button class="primary-button" type="button" data-action="favorite" data-key="${mediaKey(item)}">
            ${isInList(state.lists, "favorites", item) ? "Favorited" : "Favorite"}
          </button>
          <button class="secondary-button" type="button" data-action="watchLater" data-key="${mediaKey(item)}">
            ${isInList(state.lists, "watchLater", item) ? "Saved for later" : "Watch later"}
          </button>
          <button class="secondary-button watch-status-button ${isWatched ? "watched" : ""}" type="button" data-action="finish" data-key="${mediaKey(item)}">
            ${isWatched ? "Watched" : "Mark watched"}
          </button>
        </div>
      </div>
    </section>
    <section class="details-body">
      <article class="details-card">
        <p class="section-kicker">Trailer</p>
        ${
          trailer
            ? `<iframe
                class="trailer-frame"
                loading="lazy"
                allowfullscreen
                referrerpolicy="origin-when-cross-origin"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                src="${escapeAttribute(trailerEmbedUrl)}"
                title="${escapeAttribute(item.title)} trailer"
              ></iframe>
              <p class="form-note">If the embedded player asks for sign-in or fails to load, open the trailer on YouTube.</p>
              <a class="text-button" target="_blank" rel="noreferrer noopener" href="https://www.youtube.com/watch?v=${encodeURIComponent(
                trailer
              )}">Watch on YouTube</a>`
            : `<div class="empty-state">No trailer is available from the public API for this title.</div>`
        }
      </article>
      <article class="details-card">
        <p class="section-kicker">Scorecard</p>
        <h2>${formatRating(item.voteAverage)}</h2>
        <p class="form-note">Pick score ${customPopularityScore(item)} combines public popularity, rating, and vote volume.</p>
      </article>
      <article class="details-card">
        <p class="section-kicker">Share</p>
        <h2>${currentFriendCode()}</h2>
        <p class="form-note">Use your friend code to share recommendations with another PickFlix user.</p>
      </article>
    </section>
    ${
      item.recommendations?.length
        ? `<section class="rail-section"><div class="section-heading"><div><p class="section-kicker">More like this</p><h2>Recommended next</h2></div></div><div class="rail" id="detailsRecommendations"></div></section>`
        : ""
    }
  `;

  if (keepFocus) focusPageHeading("details");
  wireDetailsActions(item);
  if (item.recommendations?.length) {
    renderRail(document.getElementById("detailsRecommendations"), item.recommendations, "");
  }
}

let detailsBackWired = false;

function wireDetailsBack() {
  if (detailsBackWired) return;
  detailsBackWired = true;
  // Delegated, so the control works on the loading render too.
  els.detailsPage.addEventListener("click", (event) => {
    if (event.target.closest("[data-back]")) navigate(state.returnRoute || "home");
  });
}

function backButtonTemplate() {
  const label = routeLabels[state.returnRoute] || "Home";
  return `<button class="details-back" type="button" data-back>
      <span aria-hidden="true">←</span> Back to ${escapeHtml(label)}
    </button>`;
}

const routeLabels = {
  home: "Home",
  dashboard: "Dashboard",
  movies: "Movies",
  tv: "Series",
  anime: "Anime",
  profile: "Profile",
  auth: "Sign in",
  details: "Details",
};

function wireDetailsActions(item) {
  els.detailsPage.querySelectorAll("[data-action]").forEach((button) => {
    button.addEventListener("click", async () => {
      const action = button.dataset.action;
      if (action === "favorite") {
        state.lists = toggleList(state.lists, "favorites", item);
      }
      if (action === "watchLater") {
        state.lists = toggleList(state.lists, "watchLater", item);
      }
      if (action === "finish") {
        state.lists = addToList(state.lists, "history", item);
        state.lists = removeFromList(state.lists, "continueWatching", item);
      }
      renderPersonalSections();
      renderDetails(item);
      void persistLists({ uid: state.user?.uid, lists: state.lists }).catch(handleListSyncError);
    });
  });
}

function renderHomeCollections() {
  renderRail(els.trendingRail, state.collections.trending, tmdbEmptyMessage("load live trending movies and series"));
  if (state.recommendationMediaType === "movie") {
    const recommendationEmpty = hasTmdbCredentials()
      ? recommendationEmptyMessage("movie")
      : tmdbEmptyMessage("generate movie recommendations");
    renderRail(els.recommendationRail, state.collections.recommendation, recommendationEmpty);
  }
  renderRail(els.movieRail, state.collections.movies, tmdbEmptyMessage("load popular movies"));
  renderRail(els.tvRail, state.collections.tv, tmdbEmptyMessage("load popular TV series"));
  renderRail(els.animeRail, state.collections.anime, "Anime could not be loaded right now.");
}

function renderAuthPosterWall(items = []) {
  if (!els.authPosterWall) return;
  const posters = [];
  const seen = new Set();
  items.forEach((item) => {
    if (!item?.poster || seen.has(mediaKey(item)) || posters.length >= 6) return;
    seen.add(mediaKey(item));
    posters.push(item);
  });
  if (!posters.length) return;

  els.authPosterWall.innerHTML = posters
    .map(
      (item) => `
        <article class="auth-poster">
          <img src="${escapeAttribute(item.poster)}" alt="" loading="lazy" />
        </article>`
    )
    .join("");
}

function renderHero(item) {
  if (!item) return;
  document.getElementById("homeTitle").textContent = item.title;
  els.heroOverview.textContent = item.overview || "A PickFlix recommendation worth opening.";
  els.heroMeta.innerHTML = `
    <span>${labelFor(item)}</span>
    <span>${escapeHtml(String(item.releaseYear || "TBA"))}</span>
    <span>${formatRating(item.voteAverage)}</span>
    <span>Pick score ${customPopularityScore(item)}</span>
  `;
  if (item.backdrop) {
    els.heroBackdrop.style.backgroundImage = `url("${item.backdrop}")`;
  }
}

function renderPersonalSections() {
  const friendCode = currentFriendCode();
  els.dashboardName.textContent = state.profile?.displayName || state.user?.displayName || "viewer";
  updateListCounts();
  els.profileName.textContent = state.profile?.displayName || state.user?.displayName || "Guest Viewer";
  els.profileEmail.textContent = state.user?.email || "Not signed in";
  els.friendCode.textContent = friendCode;
  if (document.activeElement !== els.friendCodeInput) {
    els.friendCodeInput.value = state.profile?.friendCodeReference || "";
  }
  els.friendConnectionStatus.textContent = state.friendProfile
    ? `Connected to ${state.friendProfile.displayName || "PickFlix friend"}.`
    : state.profile?.friendCodeReference
    ? "Friend code is saved, but Firestore could not load the public profile yet."
    : state.user
    ? "Connect a friend to unlock recommendations from their watched titles."
    : "Login to connect a friend code.";
  els.profileSubtitle.textContent = state.user
    ? state.profile?.syncWarning || "Firebase sync is active for this browser session."
    : "Guest mode stores lists in this browser. Firebase sync starts after login.";

  Object.keys(listRails).forEach(renderListRail);
  loadBecauseYouWatched();
  loadFriendBecauseWatched();
}

const listRails = {
  history: {
    el: "historyRail",
    empty: "Watched titles will appear here after you open or mark them watched.",
  },
  continueWatching: {
    el: "continueRail",
    empty: "Open a title to start a continue watching row.",
  },
  watchLater: { el: "watchLaterRail", empty: "Save movies, series, or anime here." },
  favorites: { el: "favoritesRail", empty: "Favorite titles to shape your taste profile." },
};

function renderListRail(list) {
  const rail = listRails[list];
  if (rail) renderRail(els[rail.el], state.lists[list], rail.empty);
}

function updateListCounts() {
  els.historyCount.textContent = String(state.lists.history.length);
  els.favoriteCount.textContent = String(state.lists.favorites.length);
  els.watchLaterCount.textContent = String(state.lists.watchLater.length);
}

/* A title can be on screen in several rails at once, so toggling it has
   to update every copy. Walking the cards that already exist is far
   cheaper than re-rendering each rail: the rails hold the same items
   either way, only the button state differs. */
function syncListButtons(item) {
  const key = mediaKey(item);
  document.querySelectorAll(`.media-card[data-key="${CSS.escape(key)}"] [data-list]`).forEach((button) => {
    const pressed = isInList(state.lists, button.dataset.list, item);
    button.setAttribute("aria-pressed", String(pressed));
    button.classList.toggle("active", pressed);
  });
}

function currentFriendCode() {
  return state.profile?.friendCode || getFriendCodeForUser(state.user);
}

async function loadBecauseYouWatched() {
  const seed = state.lists.history.find((item) => item.source === "tmdb");
  if (!seed) {
    els.becauseTitle.textContent = "Because you watched";
    renderRail(els.becauseRail, [], "Watch a TMDB movie or show to unlock this row.");
    return;
  }
  els.becauseTitle.textContent = `Because you watched ${seed.title || "this title"}`;
  renderSkeletonRail(els.becauseRail, 6);
  try {
    const recommendations = await getBecauseYouWatched(seed);
    renderRail(els.becauseRail, recommendations, "No recommendations found from that watch yet.");
  } catch (error) {
    renderError(els.becauseRail, error, () => loadBecauseYouWatched());
  }
}

async function loadFriendBecauseWatched() {
  if (!state.user) {
    els.friendBecauseTitle.textContent = "Because your friend watched";
    renderRail(els.friendBecauseRail, [], "Login and connect a friend code to unlock this row.");
    return;
  }
  if (!state.friendProfile) {
    els.friendBecauseTitle.textContent = "Because your friend watched";
    renderRail(els.friendBecauseRail, [], "Enter a friend code in Profile to see recommendations from their watched titles.");
    return;
  }
  const seed = state.friendProfile.lists?.history?.find((item) => item.source === "tmdb");
  if (!seed) {
    els.friendBecauseTitle.textContent = "Because your friend watched";
    renderRail(els.friendBecauseRail, [], "Your friend has not watched a TMDB movie or show yet.");
    return;
  }
  els.friendBecauseTitle.textContent = `Because your friend watched ${seed.title || "this title"}`;
  renderSkeletonRail(els.friendBecauseRail, 6);
  try {
    const recommendations = await getBecauseYouWatched(seed);
    renderRail(els.friendBecauseRail, recommendations, "No recommendations found from your friend's watch yet.");
  } catch (error) {
    renderError(els.friendBecauseRail, error, () => loadFriendBecauseWatched());
  }
}

/* ------------------------------------------------------------------
   Failed loads
   A failed row used to print the raw throw -- "Request failed: 500" --
   into the same dashed box as "nothing here yet", with no way to try
   again short of reloading the whole app. Errors now get their own
   state: plain wording, and a button that re-runs the exact loader
   that failed.
------------------------------------------------------------------ */

// Container -> the loader to re-run, so a reconnect can retry every
// failed row at once instead of one click at a time.
const failedLoaders = new Map();

function describeError(error) {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return { title: "You are offline", detail: "This row will load again when the connection is back." };
  }
  const message = String(error?.message || "");
  const status = /Request failed:\s*(\d{3})/.exec(message);
  if (status) {
    const code = Number(status[1]);
    if (code === 401 || code === 403) return { title: "The source refused the request", detail: "The API key is missing or no longer valid." };
    if (code === 404) return { title: "Nothing came back", detail: "The source has no results for this one." };
    if (code === 429) return { title: "Too many requests", detail: "The source is rate limiting us. Give it a moment." };
    if (code >= 500) return { title: "The source is having trouble", detail: `It answered with ${code}. That is on their end, not yours.` };
    return { title: "That request did not go through", detail: `The source answered with ${code}.` };
  }
  if (/failed to fetch|networkerror|load failed/i.test(message)) {
    return { title: "Could not reach the source", detail: "Check the connection and try again." };
  }
  return { title: "This row did not load", detail: message || "Something went wrong on the way." };
}

function renderError(container, error, retry) {
  if (!container) return;
  const { title, detail } = describeError(error);
  container.innerHTML = `<div class="error-state" role="alert">
      <p class="error-title">${escapeHtml(title)}</p>
      <p class="error-detail">${escapeHtml(detail)}</p>
      <button class="error-retry" type="button" data-retry>Try again</button>
    </div>`;
  updateRailControls(container);
  if (typeof retry !== "function") return;
  failedLoaders.set(container, retry);
  container.querySelector("[data-retry]")?.addEventListener("click", (event) => {
    void runRetry(container, event.currentTarget);
  });
}

async function runRetry(container, button) {
  const retry = failedLoaders.get(container);
  if (!retry) return;
  // Dropped first: a retry that fails calls renderError again and puts
  // a fresh entry back, so a stale one can never pile up.
  failedLoaders.delete(container);
  if (button) {
    button.disabled = true;
    button.textContent = "Retrying...";
  }
  try {
    await retry();
  } catch (retryError) {
    renderError(container, retryError, retry);
  }
}

function retryFailedLoaders() {
  // The map is rebuilt by whatever fails again, so snapshot it first.
  const pending = [...failedLoaders.entries()];
  failedLoaders.clear();
  pending.forEach(([container, retry]) => {
    failedLoaders.set(container, retry);
    void runRetry(container, container.querySelector("[data-retry]"));
  });
}

function renderGrid(container, items, emptyMessage) {
  if (!items?.length) {
    container.innerHTML = `<div class="empty-state">${escapeHtml(emptyMessage)}</div>`;
    return;
  }
  failedLoaders.delete(container);
  container.innerHTML = items.map(cardTemplate).join("");
  wireCards(container, items);
}

function renderRail(container, items, emptyMessage) {
  if (!container) return;
  if (!items?.length) {
    container.innerHTML = `<div class="empty-state">${escapeHtml(emptyMessage || "Nothing to show yet.")}</div>`;
    updateRailControls(container);
    return;
  }
  failedLoaders.delete(container);
  container.innerHTML = items.map(cardTemplate).join("");
  wireCards(container, items);
  attachRailControls(container);
}

/* ------------------------------------------------------------------
   Rail scrolling
   A rail is a horizontal scroller. On a touch screen that is obvious,
   on a desktop with no horizontal wheel it is not, so each rail gets a
   pair of buttons that page it by roughly one screen of cards.
   ------------------------------------------------------------------ */

function attachRailControls(rail) {
  if (!rail || rail.dataset.railControls === "ready") {
    updateRailControls(rail);
    return;
  }

  const section = rail.closest(".rail-section") || rail.parentElement;
  if (!section) return;
  section.classList.add("has-rail-controls");

  const label = section.querySelector("h2")?.textContent?.trim() || "titles";
  const makeButton = (direction) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `rail-control rail-control--${direction}`;
    button.dataset.railDirection = direction;
    button.setAttribute(
      "aria-label",
      `${direction === "prev" ? "Scroll back through" : "Scroll forward through"} ${label}`
    );
    button.innerHTML = `<span aria-hidden="true">${direction === "prev" ? "‹" : "›"}</span>`;
    button.addEventListener("click", () => scrollRail(rail, direction));
    section.append(button);
    return button;
  };

  makeButton("prev");
  makeButton("next");

  rail.addEventListener("scroll", () => updateRailControls(rail), { passive: true });
  window.addEventListener("resize", () => updateRailControls(rail));
  rail.dataset.railControls = "ready";
  updateRailControls(rail);
}

function scrollRail(rail, direction) {
  if (!rail) return;
  const card = rail.querySelector(".media-card");
  const step = card ? card.getBoundingClientRect().width + 14 : 220;
  const perPage = Math.max(1, Math.floor(rail.clientWidth / step));
  rail.scrollBy({ left: step * perPage * (direction === "prev" ? -1 : 1), behavior: "smooth" });
}

function updateRailControls(rail) {
  const section = rail?.closest(".rail-section") || rail?.parentElement;
  if (!section) return;
  const overflowing = rail.scrollWidth - rail.clientWidth > 8;
  section.classList.toggle("rail-overflowing", overflowing);
  const atStart = rail.scrollLeft <= 4;
  const atEnd = rail.scrollLeft >= rail.scrollWidth - rail.clientWidth - 4;
  section.querySelectorAll("[data-rail-direction]").forEach((button) => {
    const disabled = !overflowing || (button.dataset.railDirection === "prev" ? atStart : atEnd);
    button.disabled = disabled;
    button.setAttribute("aria-hidden", String(!overflowing));
  });
}

function wirePosters(container) {
  container.querySelectorAll("[data-poster]").forEach((img) => {
    if (img.complete) {
      markPoster(img, img.naturalWidth > 0 ? "loaded" : "failed");
      return;
    }
    img.addEventListener("load", () => markPoster(img, "loaded"), { once: true });
    img.addEventListener("error", () => markPoster(img, "failed"), { once: true });
  });
}

function markPoster(img, status) {
  img.dataset.state = status;
  if (status === "failed") {
    img.closest(".poster")?.classList.add("poster--empty");
    img.remove();
  }
}

function posterInitials(title = "") {
  return (
    title
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((word) => word[0])
      .join("")
      .toUpperCase() || "PF"
  );
}

function wireCards(container, items) {
  wirePosters(container);
  container.querySelectorAll(".media-card").forEach((card) => {
    const item = items.find((entry) => mediaKey(entry) === card.dataset.key);
    if (!item) return;
    // The title button stretches over the card through CSS, so the card
    // itself stays a plain container instead of a button wrapping buttons.
    const openButton = card.querySelector("[data-open]");
    openButton?.addEventListener("click", () => openDetails(item));

    card.querySelectorAll("[data-list]").forEach((button) => {
      button.addEventListener("click", async (event) => {
        event.stopPropagation();
        const list = button.dataset.list;
        state.lists = toggleList(state.lists, list, item);
        const nowInList = isInList(state.lists, list, item);
        // Only the rail whose membership changed is rebuilt; every other
        // copy of this card just has its buttons re-synced.
        syncListButtons(item);
        updateListCounts();
        renderListRail(list);
        showToast(nowInList ? `Added to ${listLabel(list)}.` : `Removed from ${listLabel(list)}.`);
        void persistLists({ uid: state.user?.uid, lists: state.lists }).catch(handleListSyncError);
      });
    });
  });
}

function cardTemplate(item) {
  const key = mediaKey(item);
  const title = escapeHtml(item.title);
  // A missing or dead poster path leaves a broken-image glyph, so the
  // tile carries its own fallback and the image fades in over it.
  const poster = item.poster
    ? `<img src="${escapeAttribute(item.poster)}" alt="" loading="lazy" decoding="async" data-poster />`
    : "";
  const listButton = (list, glyph, label) => {
    const pressed = isInList(state.lists, list, item);
    return `<button type="button" data-list="${list}" class="${pressed ? "active" : ""}" aria-pressed="${pressed}" title="${label}" aria-label="${label} ${title}">${glyph}</button>`;
  };
  return `
    <article class="media-card" data-key="${key}">
      <div class="poster${item.poster ? "" : " poster--empty"}">
        <span class="poster-fallback" aria-hidden="true">${escapeHtml(posterInitials(item.title))}</span>
        ${poster}
        <span class="poster-badge">${escapeHtml(labelFor(item))}</span>
        <span class="score-pill">${formatRating(item.voteAverage)}</span>
      </div>
      <div class="card-copy">
        <h3><button class="card-open" type="button" data-open>${title}</button></h3>
        <p>${escapeHtml(item.overview || "No overview available.")}</p>
        <div class="card-actions" role="group" aria-label="Save actions for ${title}">
          ${listButton("favorites", "♥", "Favorite")}
          ${listButton("watchLater", "+", "Watch later")}
          ${listButton("continueWatching", "▶", "Continue watching")}
        </div>
      </div>
    </article>
  `;
}

function createChips() {
  els.moodChips.innerHTML = Object.keys(moodMap)
    .map((mood) => `<button class="chip ${mood === state.selectedMood ? "active" : ""}" type="button" data-mood="${mood}">${mood}</button>`)
    .join("");
  els.genreChips.innerHTML = [
    `<button class="chip active" type="button" data-genre="">All genres</button>`,
    ...Object.keys(genreMap).map((genre) => `<button class="chip" type="button" data-genre="${genre}">${genre}</button>`),
  ].join("");

  els.moodChips.querySelectorAll("[data-mood]").forEach((chip) => {
    chip.addEventListener("click", () => {
      state.selectedMood = chip.dataset.mood;
      els.moodChips.querySelectorAll(".chip").forEach((entry) => entry.classList.toggle("active", entry === chip));
      scheduleRecommendationRefresh?.();
    });
  });

  els.genreChips.querySelectorAll("[data-genre]").forEach((chip) => {
    chip.addEventListener("click", () => {
      state.selectedGenre = chip.dataset.genre;
      els.genreChips.querySelectorAll(".chip").forEach((entry) => entry.classList.toggle("active", entry === chip));
      scheduleRecommendationRefresh?.();
    });
  });
}

function renderSuggestions(items) {
  if (!items.length) {
    els.suggestions.classList.remove("active");
    els.suggestions.innerHTML = "";
    return;
  }
  els.suggestions.innerHTML = items
    .map(
      (item) => `
      <button class="suggestion-button" type="button" data-key="${mediaKey(item)}">
        ${escapeHtml(item.title)}
        <span>${escapeHtml(labelFor(item))}</span>
      </button>`
    )
    .join("");
  els.suggestions.classList.add("active");
  els.suggestions.querySelectorAll("button").forEach((button) => {
    const item = items.find((entry) => mediaKey(entry) === button.dataset.key);
    button.addEventListener("click", () => {
      els.searchInput.value = item.title;
      renderSuggestions([]);
      openDetails(item);
    });
  });
}

function renderSkeletons() {
  [
    els.trendingRail,
    els.recommendationRail,
    els.movieRail,
    els.tvRail,
    els.animeRail,
    els.becauseRail,
    els.friendBecauseRail,
    els.historyRail,
    els.continueRail,
    els.watchLaterRail,
    els.favoritesRail,
  ].forEach((rail) => renderSkeletonRail(rail, 8));
}

function renderSkeletonRail(container, count = 6) {
  const template = document.getElementById("skeletonTemplate");
  container.innerHTML = "";
  for (let index = 0; index < count; index += 1) {
    container.append(template.content.cloneNode(true));
  }
}

function navigateFromHash() {
  const route = window.location.hash.replace("#", "") || "auth";
  navigate(route, false);
}

function navigate(route, updateHash = true) {
  let normalized = document.querySelector(`[data-page="${route}"]`) ? route : "home";
  if (!state.user && normalized !== "auth") normalized = "auth";
  if (normalized === "details" && !state.detailsItem) {
    navigate("home", updateHash);
    return;
  }
  const changed = normalized !== state.route;
  if (changed) {
    // Remember where the user was so going back does not dump them at
    // the top of a rail page they had scrolled halfway down.
    scrollMemory.set(state.route, window.scrollY);
    if (normalized === "details") state.returnRoute = state.route;
  }
  state.route = normalized;
  document.querySelectorAll(".page").forEach((page) => page.classList.toggle("active", page.dataset.page === normalized));
  document.querySelectorAll("[data-route]").forEach((link) => {
    const isActive = link.dataset.route === normalized;
    link.classList.toggle("active", isActive);
    if (isActive) {
      link.setAttribute("aria-current", "page");
    } else {
      link.removeAttribute("aria-current");
    }
  });
  placeRecommendationBlock();
  syncRecommendationMediaType(normalized);
  if (updateHash) window.location.hash = normalized;
  restoreScroll(normalized);
  if (changed) {
    // A hash change swaps the whole view but leaves focus on the link
    // that was clicked, so a keyboard or screen-reader user is still
    // parked in the header with no idea the page moved.
    announce(`${routeLabels[normalized] || "Page"}`);
    // The details view writes its own markup after this call, so it
    // takes focus once that markup exists.
    if (normalized !== "details") focusPageHeading(normalized);
  }
}

// Skips the very first render: nobody has interacted yet, and stealing
// focus on load is worse than leaving it at the top of the document.
let routeFocusArmed = false;

function focusPageHeading(route) {
  if (!routeFocusArmed) {
    routeFocusArmed = true;
    return;
  }
  const heading = document.querySelector(`.page[data-page="${route}"] h1`);
  if (!heading) return;
  heading.setAttribute("tabindex", "-1");
  // preventScroll keeps the position restoreScroll just set.
  heading.focus({ preventScroll: true });
}

function announce(message) {
  const region = els.routeAnnouncer;
  if (!region) return;
  // Clearing first makes the region fire again when the same text
  // repeats, which assistive tech otherwise treats as no change.
  region.textContent = "";
  window.setTimeout(() => {
    region.textContent = message;
  }, 60);
}

const scrollMemory = new Map();

function restoreScroll(route) {
  // Details always opens at the top; everything else returns to where
  // it was left, and jumps instantly so it does not animate past the
  // content on the way.
  const target = route === "details" ? 0 : scrollMemory.get(route) || 0;
  window.scrollTo({ top: target, behavior: target ? "auto" : "smooth" });
}

function renderShell() {
  if (state.user) {
    els.authAction.style.display = "none";
    els.userAvatarContainer.style.display = "flex";
    const displayName = state.profile?.displayName || state.user?.displayName || state.user?.email?.split("@")[0] || "User";
    const initials = displayName
      .split(" ")
      .slice(0, 2)
      .map(n => n[0])
      .join("")
      .toUpperCase()
      .slice(0, 2);
    els.userAvatar.textContent = initials;
    els.userAvatar.title = `${displayName} - View profile`;
    els.logoutProfile.style.display = "block";
  } else {
    els.authAction.style.display = "block";
    els.userAvatarContainer.style.display = "none";
    els.logoutProfile.style.display = "none";
  }
  updateFirebaseStatus();
  renderPersonalSections();
}

function placeRecommendationBlock() {
  if (!els.recoBlock) return;
  const allowedRoutes = ["home", "movies", "tv", "anime"];
  const activePage = document.querySelector(".page.active");
  const activeRoute = activePage?.dataset.page || "home";
  const targetRoute = allowedRoutes.includes(activeRoute) ? activeRoute : "home";
  const host = document.querySelector(`[data-reco-host="${targetRoute}"]`);
  if (!host || els.recoBlock.parentElement === host) return;
  host.appendChild(els.recoBlock);
}

function scheduleRecommendationPlacementGuard() {
  // Guard against timing races from async renders or hot-reload/cached scripts.
  [0, 120, 500, 1200].forEach((delay) => {
    setTimeout(() => placeRecommendationBlock(), delay);
  });
}

function updateFirebaseStatus() {
  const firebaseReady = isFirebaseConfigured();
  const tmdbReady = hasTmdbCredentials();
  els.firebaseStatus.textContent = state.profile?.syncWarning
    ? state.profile.syncWarning
    : firebaseReady
    ? "Firebase is configured. Authentication and Firestore sync are ready."
    : "Firebase keys are placeholders. Edit js/config.js to enable authentication.";
  if (!tmdbReady) {
    if (!state.warnedAboutMissingTmdb) {
      showToast("TMDB key missing: anime loads live, movies and TV wait for js/config.js.");
      state.warnedAboutMissingTmdb = true;
    }
  }
}

function tmdbEmptyMessage(action) {
  return hasTmdbCredentials()
    ? `TMDB is configured, but PickFlix could not ${action}. Check the browser console or TMDB network access.`
    : `Add a TMDB key in js/config.js to ${action}.`;
}

function recommendationEmptyMessage(mediaType = state.recommendationMediaType) {
  const ratingLabel = `${Number(state.rating || 0).toFixed(1)}+`;
  const timeLabel =
    {
      quick: "Quick watch",
      evening: "Evening feature",
      weekend: "Weekend binge",
    }[state.time] || "this time window";
  const filterLabel = state.selectedGenre || state.selectedMood || "these filters";
  return `No ${recommendationTypeLabel(mediaType).toLowerCase()} recommendations for ${filterLabel} at ${ratingLabel} (${timeLabel}). Try lowering the rating or changing the time window.`;
}

function syncRecommendationMediaType(route = state.route) {
  const mediaType = recommendationMediaTypeForRoute(route);
  if (mediaType === state.recommendationMediaType) return;
  state.recommendationMediaType = mediaType;
  if (["home", "movies", "tv", "anime"].includes(route)) {
    refreshRecommendations();
  }
}

function recommendationMediaTypeForRoute(route = state.route) {
  if (route === "anime") return "anime";
  if (route === "tv") return "tv";
  return "movie";
}

function recommendationTypeLabel(mediaType) {
  return {
    movie: "Movie",
    tv: "Series",
    anime: "Anime",
  }[mediaType] || "Pick";
}

function labelFor(item) {
  const labels = {
    movie: "Movie",
    tv: "Series",
    anime: "Anime",
  };
  return labels[item.mediaType] || "Pick";
}

function paintRangeFill(input) {
  if (!input) return;
  const min = Number(input.min || 0);
  const max = Number(input.max || 100);
  const span = max - min || 1;
  const filled = ((Number(input.value) - min) / span) * 100;
  input.style.setProperty("--range-fill", `${Math.max(0, Math.min(100, filled))}%`);
}

function formatRating(value) {
  const rating = Number(value || 0);
  return rating ? `${rating.toFixed(1)}★` : "New";
}

function applyTheme(theme, persist = true) {
  const normalized = theme === "light" ? "light" : "dark";
  document.body.classList.toggle("light", normalized === "light");
  if (els.themeToggle) {
    els.themeToggle.setAttribute("aria-pressed", String(normalized === "light"));
    els.themeToggle.setAttribute("title", normalized === "light" ? "Switch to dark mode" : "Switch to light mode");
  }
  if (persist) {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, normalized);
    } catch {
      // Ignore storage failures in restricted contexts.
    }
  }
}

function loadTheme() {
  let stored = null;
  try {
    stored = localStorage.getItem(THEME_STORAGE_KEY);
  } catch {
    stored = null;
  }
  applyTheme(stored === "light" ? "light" : "dark", false);
}

function buildYouTubeEmbedUrl(videoKey) {
  const params = new URLSearchParams({
    rel: "0",
    modestbranding: "1",
    playsinline: "1",
  });
  const origin = window.location.origin;
  if (origin && origin !== "null") {
    params.set("origin", origin);
  }
  return `https://www.youtube.com/embed/${encodeURIComponent(videoKey)}?${params.toString()}`;
}

function listLabel(list) {
  return {
    favorites: "favorites",
    watchLater: "watch later",
    continueWatching: "continue watching",
  }[list] || list;
}

function randomMedia(items) {
  const usable = items.filter(Boolean);
  return usable[Math.floor(Math.random() * usable.length)];
}

function showToast(message) {
  if (!message) return;
  els.toast.textContent = message;
  els.toast.classList.add("active");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => els.toast.classList.remove("active"), 3400);
}

function handleListSyncError(error) {
  console.warn("PickFlix list sync failed.", error);
  showToast(formatFirebaseError(error));
}

function debounce(fn, wait) {
  let timeout;
  return (...args) => {
    clearTimeout(timeout);
    timeout = setTimeout(() => fn(...args), wait);
  };
}

function escapeHtml(value = "") {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function escapeAttribute(value = "") {
  return escapeHtml(value).replaceAll("`", "&#096;");
}
