// deezer.js — Deezer's free public API through our proxy (api/deezer.js): current
// charts, related artists and similar tracks. Replaced Last.fm, which started
// requiring a paid Pro subscription (Dec 2026). Every call is optional: failures give
// empty results, and callers fall back or show fewer items.

async function deezer(path, params = {}) {
    const url = new URL("/api/deezer", window.location.origin);
    url.searchParams.set("path", path);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Deezer ${res.status}`);
    const data = await res.json();
    if (data?.error) throw new Error(`Deezer: ${data.error.message || data.error}`);
    return data;
}

const quiet = promise => promise.catch(err => { console.warn("[deezer]", err); return null; });
const sameName = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

// Today's worldwide chart: [{ name, artist }] / [{ name }].
export async function chartTracks(limit = 20) {
    const data = await quiet(deezer("chart/0/tracks", { limit }));
    return (data?.data || []).map(t => ({ name: t.title, artist: t.artist?.name || "" }));
}

// The site's genres (home.html / rank-general.html dropdowns) → Deezer chart genre ids
// (api.deezer.com/genre). Classical is left out on purpose: Deezer's chart for it is
// mostly pop Christmas songs, so genre-charts.js uses Spotify for it.
export const DEEZER_GENRES = {
    pop: 132, rock: 152, "hip hop": 116, electronic: 106, rnb: 165, indie: 85,
    country: 84, metal: 464, jazz: 129, folk: 466, latin: 197,
};

// Today's chart for one of the site's genres: [{ name, artist }], [] if Deezer has none.
export async function genreChart(genre, limit = 50) {
    const id = DEEZER_GENRES[genre];
    if (!id) return [];
    const data = await quiet(deezer(`chart/${id}/tracks`, { limit }));
    return (data?.data || []).map(t => ({ name: t.title, artist: t.artist?.name || "" }));
}

export async function chartArtists(limit = 20) {
    const data = await quiet(deezer("chart/0/artists", { limit }));
    return (data?.data || []).map(a => ({ name: a.name }));
}

// The Deezer artist for a name (an exact name match first), or null.
export async function findArtist(name) {
    const data = await quiet(deezer("search/artist", { q: name, limit: 5 }));
    const list = data?.data || [];
    return list.find(a => sameName(a.name, name)) || list[0] || null;
}

// Artists like this one: [{ name }].
export async function relatedArtists(name, limit = 10) {
    const artist = await findArtist(name);
    if (!artist) return [];
    const data = await quiet(deezer(`artist/${artist.id}/related`, { limit }));
    return (data?.data || []).map(a => ({ name: a.name }));
}

// An artist's best-known tracks: [{ name, artist, album }].
export async function artistTopTracks(name, limit = 5) {
    const artist = await findArtist(name);
    if (!artist) return [];
    const data = await quiet(deezer(`artist/${artist.id}/top`, { limit }));
    return (data?.data || []).map(t => ({ name: t.title, artist: t.artist?.name || name, album: t.album?.title || "" }));
}

// Tracks in the same vein as an artist (Deezer's artist radio): [{ name, artist }].
export async function artistRadio(name, limit = 40) {
    const artist = await findArtist(name);
    if (!artist) return [];
    const data = await quiet(deezer(`artist/${artist.id}/radio`, { limit }));
    return (data?.data || []).map(t => ({ name: t.title, artist: t.artist?.name || "" }));
}
