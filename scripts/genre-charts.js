// genre-charts.js — what's popular in a genre right now, for the Discover page's
// Trending tab (home.js) and the custom rankings page's popular pool (rank-general.js).
//
// A genre's list is Deezer's daily chart for that genre (deezer.js), matched to Spotify,
// one song per artist. Genres Deezer has no chart for (classical: its "Classical" chart
// is mostly pop), or whose chart can't be matched, use Spotify instead: tracks with
// that genre released this year or last, sorted by Spotify's popularity score. A
// genre's artists are the leads of its tracks: Deezer's per-genre artist charts all
// return the worldwide list. "All genres" uses Deezer's worldwide chart in the pages
// themselves.
import { getSpotifyToken } from "./auth.js";
import { genreChart } from "./deezer.js";

// The site's genre values that Spotify's genre: filter spells differently (checked
// against the live API: "hip hop" and "rnb" return nothing).
const SPOTIFY_GENRES = { "hip hop": "hiphop", rnb: "r&b" };

async function spotifyGet(url) {
    let token = await getSpotifyToken();
    let res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (res.status === 401) {                     // stale token: refresh once and retry
        token = await getSpotifyToken(true);
        res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    }
    if (!res.ok) throw new Error(`Spotify ${res.status}`);
    return res.json();
}

// Slowed / sped-up / reverb edits ride along in genre results (often mislabelled), and
// aren't what's trending in the genre.
const EDIT = /\b(slowed|sped[\s-]?up|speed[\s-]?up|reverb|nightcore)\b/i;

// "Song (feat. X) - Remix" → "song": versions of the same song count once.
const songKey = t => `${String(t.name).toLowerCase().replace(/\s*[([].*$/, "").replace(/\s+-\s+.*$/, "").trim()}|${t.artists?.[0]?.id}`;

// Up to `limit` tracks trending in a genre (full Spotify track objects), at most
// `perArtist` per lead artist: Deezer's daily chart for the genre where Deezer has one
// (deezer.js, DEEZER_GENRES), each found on Spotify by title and artist, in chart order;
// otherwise, or if too few could be found, Spotify's popular recent tracks in it.
export async function genreTrendingTracks(genre, { limit = 8, perArtist = 1 } = {}) {
    const fromChart = await chartGenreTracks(genre, { limit, perArtist }).catch(() => []);
    if (fromChart.length >= Math.min(limit, 6)) return fromChart;
    return spotifyGenreTracks(genre, { limit, perArtist });
}

// The Spotify track for a chart entry: title (without "(feat. …)" / "[From …]") and
// artist, preferring a result led by that artist.
async function findOnSpotify({ name, artist }) {
    const title = String(name).replace(/\s*[([].*$/, "").trim() || name;
    const url = new URL("https://api.spotify.com/v1/search");
    url.searchParams.set("q", `track:"${title}" artist:"${artist}"`);
    url.searchParams.set("type", "track");
    url.searchParams.set("market", "GB");
    url.searchParams.set("limit", "5");
    const items = (await spotifyGet(url.toString()).catch(() => null))?.tracks?.items || [];
    const low = s => String(s || "").toLowerCase().trim();
    // Best: led by the artist, the exact chart title, and not a live / remix / edit
    // version unless the chart's title is one (Deezer's titles keep "(with …)", Spotify's
    // search can return the live take first).
    const VERSION = /\b(live|remix|mix|edit|acoustic|demo|version|instrumental)\b/i;
    const score = t => (low(t.artists?.[0]?.name) === low(artist) ? 4 : 0)
        + (low(t.name) === low(name) ? 2 : 0)
        + (VERSION.test(t.name) && !VERSION.test(name) ? -3 : 0);
    return items.slice().sort((a, b) => score(b) - score(a))[0] || null;
}

async function chartGenreTracks(genre, { limit, perArtist }) {
    const chart = await genreChart(genre, 50);
    if (!chart.length) return [];
    const seen = new Set();
    const perArtistCount = new Map();
    const out = [];
    // Looked up a few at a time, in chart order, only as far as needed.
    for (let i = 0; i < chart.length && out.length < limit; i += 6) {
        const found = await Promise.all(chart.slice(i, i + 6).map(findOnSpotify));
        for (const t of found) {
            if (!t?.id || out.length >= limit) continue;
            const key = songKey(t);
            const artist = t.artists?.[0]?.id;
            if (EDIT.test(t.name) || seen.has(key) || (perArtistCount.get(artist) || 0) >= perArtist) continue;
            seen.add(key);
            perArtistCount.set(artist, (perArtistCount.get(artist) || 0) + 1);
            out.push(t);
        }
    }
    return out;
}

// Spotify's popular recent tracks in a genre, most popular first.
async function spotifyGenreTracks(genre, { limit = 8, perArtist = 1 } = {}) {
    const year = new Date().getFullYear();
    const q = `genre:"${SPOTIFY_GENRES[genre] || genre}" year:${year - 1}-${year}`;
    const page = offset => {
        const url = new URL("https://api.spotify.com/v1/search");
        url.searchParams.set("q", q);
        url.searchParams.set("type", "track");
        url.searchParams.set("market", "GB");
        url.searchParams.set("limit", "50");
        url.searchParams.set("offset", String(offset));
        return spotifyGet(url.toString()).then(d => d?.tracks?.items || []).catch(() => []);
    };
    const items = (await Promise.all([page(0), page(50)])).flat().filter(t => t?.id);

    const seen = new Set();
    const perArtistCount = new Map();
    const out = [];
    for (const t of items.sort((a, b) => (b.popularity || 0) - (a.popularity || 0))) {
        const key = songKey(t);
        const artist = t.artists?.[0]?.id;
        if (EDIT.test(t.name) || seen.has(key) || (perArtistCount.get(artist) || 0) >= perArtist) continue;
        seen.add(key);
        perArtistCount.set(artist, (perArtistCount.get(artist) || 0) + 1);
        out.push(t);
        if (out.length >= limit) break;
    }
    return out;
}

// Up to `limit` artists behind a genre's popular recent tracks, most popular first:
// [{ id, name, image }].
export async function genreTrendingArtists(genre, { limit = 15 } = {}) {
    const tracks = await genreTrendingTracks(genre, { limit: limit * 2, perArtist: 1 });
    const ids = [...new Set(tracks.map(t => t.artists?.[0]?.id).filter(Boolean))].slice(0, limit);
    if (!ids.length) return [];
    const data = await spotifyGet(`https://api.spotify.com/v1/artists?ids=${ids.join(",")}`).catch(() => null);
    const byId = new Map((data?.artists || []).filter(Boolean).map(a => [a.id, a]));
    return ids.map(id => {
        const a = byId.get(id);
        const fromTrack = tracks.find(t => t.artists?.[0]?.id === id)?.artists?.[0];
        if (!a && !fromTrack) return null;
        return { id, name: a?.name || fromTrack.name, image: a?.images?.[0]?.url || "" };
    }).filter(Boolean);
}
