// home.js
import { getSpotifyToken, saveToRecent, getRecent, syncRecent, esc } from "./auth.js";
import { openInSpotifyHtml } from "./spotify-open.js";
import { getUser } from "./supabase.js";
import { loopCarousel } from "./loop-carousel.js";
import { genreTrendingTracks } from "./genre-charts.js";
import { chartTracks } from "./deezer.js";

// v2: copies saved while Last.fm was failing were empty lists; a new name skips them.
const TRENDING_CACHE_KEY = "tunevis_trending_cache_v2";
const TRENDING_CACHE_TTL = 60 * 60 * 1000; // 1 hour

const searchInput = document.getElementById("search-input");
const searchBtn   = document.getElementById("search-btn");
const resultsDiv  = document.getElementById("search-results");
const searchWrapper = document.getElementById("search-carousel-wrapper");

let currentToken = null;

// Wraps a Spotify API fetch with a single automatic retry on 401 —
// the cached token can go stale if this tab is left open past its
// ~1 hour lifetime, so a 401 forces a fresh one rather than failing outright.
async function spotifyGet(url) {
  let res = await fetch(url, { headers: { Authorization: `Bearer ${currentToken}` } });
  if (res.status === 401) {
    currentToken = await getSpotifyToken(true);
    res = await fetch(url, { headers: { Authorization: `Bearer ${currentToken}` } });
  }
  return res;
}

// ── Shared card renderer ─────────────────────────────────────────────────────

function buildTrackCard(track) {
  // track: Spotify track object OR { id, name, artists (string[]), image }
  const id      = track.id;
  const name    = track.name;
  const artists = Array.isArray(track.artists)
    ? track.artists.map(a => (typeof a === "string" ? a : a.name)).join(", ")
    : "";
  const image   = track.image || track.album?.images?.[0]?.url || "";

  const div = document.createElement("div");
  div.className = "track-result";
  div.innerHTML = `
    ${image ? `<img src="${esc(image)}" width="120" height="120" style="border-radius:10px;"><br/>` : ""}
    <strong>${esc(name)}</strong><br/>
    <em>${esc(artists)}</em><br/><br/>
    <iframe src="https://open.spotify.com/embed/track/${esc(id)}" loading="lazy"
      width="300" height="80" frameborder="0"
      allowtransparency="true" allow="encrypted-media">
    </iframe>
    <br/><br/>
    <div class="track-card-actions">
      <button class="features-btn">Show audio features</button>
      ${openInSpotifyHtml("track", id)}
    </div>
  `;

  div.querySelector(".features-btn").addEventListener("click", (e) => {
    e.stopPropagation();
    const trackData = {
      id,
      name,
      artists: Array.isArray(track.artists)
        ? track.artists.map(a => (typeof a === "string" ? a : a.name))
        : [],
      image,
    };
    saveToRecent(trackData);
    window.location.href = `features.html?track=${encodeURIComponent(JSON.stringify(trackData))}`;
  });

  return div;
}

// ── Search ───────────────────────────────────────────────────────────────────

let searchRequestId = 0;

async function searchTracks(query) {
  const requestId = ++searchRequestId;
  try {
    const res = await spotifyGet(
      `https://api.spotify.com/v1/search?q=${encodeURIComponent(query)}&type=track&limit=7`
    );
    if (!res.ok) throw new Error("Search failed");
    const data = await res.json();
    // A faster, more recent keystroke may have already resolved — ignore
    // this response if it's no longer the latest search in flight.
    if (requestId !== searchRequestId) return;
    displaySearchResults(data.tracks.items);
  } catch (err) {
    if (requestId !== searchRequestId) return;
    console.error("Search error:", err);
    resultsDiv.innerHTML = "<p>Error searching for tracks.</p>";
  }
}

function displaySearchResults(tracks) {
  searchWrapper.style.display = "flex";
  loopCarousel(resultsDiv, {
    items: tracks || [],
    build: buildTrackCard,
    leftBtn: document.getElementById("scroll-left"),
    rightBtn: document.getElementById("scroll-right"),
  });
  if (!tracks?.length) resultsDiv.innerHTML = "<p>No results found.</p>";
}

// ── Trending ─────────────────────────────────────────────────────────────────

async function fetchTrendingTracks(genre = "all") {
  const cacheKey = `${TRENDING_CACHE_KEY}_${genre}`;

  // Check cache first
  try {
    const cached = JSON.parse(localStorage.getItem(cacheKey) || "null");
    // An empty list is never reused: it means the lookup failed last time.
    if (cached && Date.now() - cached.cachedAt < TRENDING_CACHE_TTL && cached.tracks?.length) {
      return cached.tracks;
    }
  } catch {}

  const isGenreScoped = genre && genre !== "all";

  // A genre: popular recent Spotify tracks in it (genre-charts.js).
  if (isGenreScoped) {
    const current = await genreTrendingTracks(genre, { limit: 8 }).catch(() => []);
    if (current.length) {
      try { localStorage.setItem(cacheKey, JSON.stringify({ tracks: current, cachedAt: Date.now() })); } catch {}
    }
    return current;
  }

  // All genres: today's worldwide chart from Deezer (deezer.js; Last.fm's chart now
  // needs a paid subscription), each song looked up on Spotify, 4 at a time, in
  // chart order.
  const chart = await chartTracks(12);
  const found = new Array(chart.length).fill(null);
  const concurrency = 4;
  let idx = 0;

  async function worker() {
    while (idx < chart.length) {
      const at = idx++;
      const t = chart[at];
      try {
        const q = `track:"${t.name}" artist:"${t.artist}"`;
        const res = await spotifyGet(
          `https://api.spotify.com/v1/search?q=${encodeURIComponent(q)}&type=track&limit=1`
        );
        const data = await res.json();
        found[at] = data?.tracks?.items?.[0] || null;
      } catch {}
    }
  }

  await Promise.all(Array.from({ length: concurrency }, worker));
  // Two chart entries can resolve to the same Spotify track: show it once.
  const resolved = found.filter((item, i) => item && found.findIndex(x => x?.id === item.id) === i).slice(0, 8);

  // Cache result (never an empty one: that's a failed lookup)
  try {
    if (resolved.length) localStorage.setItem(cacheKey, JSON.stringify({ tracks: resolved, cachedAt: Date.now() }));
  } catch {}

  return resolved;
}

let trendingRequestId = 0;

async function loadTrending(genre = "all") {
  const loadingEl = document.getElementById("trending-loading");
  const wrapper   = document.getElementById("trending-carousel-wrapper");
  const carousel  = document.getElementById("trending-results");
  const requestId = ++trendingRequestId;

  loopCarousel(carousel, { items: [], build: buildTrackCard });
  wrapper.style.display = "none";
  if (loadingEl) { loadingEl.textContent = "Loading trending tracks…"; loadingEl.style.display = "block"; }

  try {
    const tracks = await fetchTrendingTracks(genre);
    if (requestId !== trendingRequestId) return; // a newer genre selection superseded this one

    if (loadingEl) loadingEl.style.display = "none";

    if (!tracks.length) {
      if (loadingEl) { loadingEl.textContent = "Couldn't find trending tracks for this genre."; loadingEl.style.display = "block"; }
      return;
    }

    wrapper.style.display = "flex";   // shown first, so the row can measure itself
    loopCarousel(carousel, {
      items: tracks,
      build: buildTrackCard,
      leftBtn: document.getElementById("trend-scroll-left"),
      rightBtn: document.getElementById("trend-scroll-right"),
    });
  } catch (err) {
    if (requestId !== trendingRequestId) return;
    console.error("Trending load error:", err);
    if (loadingEl) { loadingEl.textContent = "Couldn't load trending tracks."; loadingEl.style.display = "block"; }
  }
}

// ── Recently Viewed ──────────────────────────────────────────────────────────

let recentRequestId = 0;

// Recently Viewed belongs to a TuneVis account: signed-out visitors get a prompt to log
// in instead. Signed in, this browser's cached copy shows straight away, then the list
// merged with the account's (re-rendered only if it changed, since every card holds a
// Spotify embed).
async function loadRecent() {
  const requestId = ++recentRequestId;
  const signinEl = document.getElementById("recent-signin");
  const user = await getUser();
  if (requestId !== recentRequestId) return;

  if (!user) {
    document.getElementById("recent-results").innerHTML = "";
    document.getElementById("recent-empty").style.display = "none";
    document.getElementById("recent-carousel-wrapper").style.display = "none";
    if (signinEl) signinEl.hidden = false;
    return;
  }
  if (signinEl) signinEl.hidden = true;

  const local = getRecent();
  if (local.length) renderRecent(local);
  const merged = await syncRecent();
  if (requestId !== recentRequestId) return;
  const ids = list => list.map(t => t.id).join(",");
  if (!local.length || (merged && ids(merged) !== ids(local))) renderRecent(merged ?? local);
}

function renderRecent(tracks) {
  const emptyEl  = document.getElementById("recent-empty");
  const wrapper  = document.getElementById("recent-carousel-wrapper");
  const carousel = document.getElementById("recent-results");

  if (!tracks.length) {
    loopCarousel(carousel, { items: [], build: buildTrackCard });
    if (emptyEl)  emptyEl.style.display  = "block";
    if (wrapper)  wrapper.style.display  = "none";
    return;
  }

  if (emptyEl) emptyEl.style.display = "none";
  wrapper.style.display = "flex";
  loopCarousel(carousel, {
    items: tracks,
    build: buildTrackCard,
    leftBtn: document.getElementById("recent-scroll-left"),
    rightBtn: document.getElementById("recent-scroll-right"),
  });
}

// ── Tabs ─────────────────────────────────────────────────────────────────────

function initTabs() {
  const tabBtns   = document.querySelectorAll(".tab-btn");
  const tabPanels = { trending: document.getElementById("tab-trending"), recent: document.getElementById("tab-recent") };

  tabBtns.forEach(btn => {
    btn.addEventListener("click", () => {
      tabBtns.forEach(b => b.classList.remove("active"));
      btn.classList.add("active");

      const target = btn.dataset.tab;
      Object.entries(tabPanels).forEach(([key, el]) => {
        if (el) el.style.display = key === target ? "block" : "none";
      });

      if (target === "recent") loadRecent();
    });
  });

  // ?tab=recent opens Recently Viewed, e.g. coming back from logging in via its prompt.
  if (new URLSearchParams(window.location.search).get("tab") === "recent") {
    document.querySelector('.tab-btn[data-tab="recent"]')?.click();
  }
}

// ── Init ─────────────────────────────────────────────────────────────────────

async function init() {
  try {
    currentToken = await getSpotifyToken();
  } catch (err) {
    console.error("Could not obtain Spotify token:", err);
    resultsDiv.innerHTML = "<p>Unable to connect to Spotify. Please try again later.</p>";
    searchWrapper.style.display = "flex";
    return;
  }

  let searchDebounce = null;

  searchBtn.addEventListener("click", () => {
    clearTimeout(searchDebounce);
    const q = searchInput.value.trim();
    if (q) searchTracks(q);
  });

  searchInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      clearTimeout(searchDebounce);
      const q = searchInput.value.trim();
      if (q) searchTracks(q);
    }
  });

  searchInput.addEventListener("input", () => {
    const q = searchInput.value.trim();
    clearTimeout(searchDebounce);

    if (q.length < 2) {
      searchWrapper.style.display = "none";
      resultsDiv.innerHTML = "";
      return;
    }

    searchDebounce = setTimeout(() => searchTracks(q), 300);
  });

  initTabs();

  const trendingGenreSelect = document.getElementById("trending-genre-select");
  if (trendingGenreSelect) {
    trendingGenreSelect.addEventListener("change", () => {
      loadTrending(trendingGenreSelect.value);
    });
  }

  loadTrending(trendingGenreSelect ? trendingGenreSelect.value : "all");
}

// Browser back/forward cache restores the exact DOM snapshot, including
// whatever was typed into the search box — clear it so returning to this
// page via back/forward doesn't show stale leftover text.
// Coming back to this page (Back button, or the browser restoring it) must show an
// empty search box. Browsers either restore a frozen copy of the page (persisted) or
// refill typed text into inputs, so clear on every pageshow, not just persisted ones.
window.addEventListener("pageshow", () => {
  searchRequestId++;   // ignore any search still in flight
  searchInput.value = "";
  searchWrapper.style.display = "none";
  resultsDiv.innerHTML = "";
});

init();
