// api/deezer.js — Vercel Serverless Function: a narrow proxy to Deezer's free public API
// (no key), which TuneVis uses for current charts, related artists and similar tracks.
// Deezer doesn't allow calls straight from a browser (no CORS), so pages call
// /api/deezer?path=…&q=…&limit=… and this passes the request on.
//
// Only the read-only paths below are allowed, with only q / limit / index, so this
// can't be used as an open proxy. Responses are cached at Vercel's edge for a while,
// so popular lookups (the chart) don't reach Deezer on every page view.
// Last.fm, used before, started requiring a paid Pro subscription in Dec 2026.

const ALLOWED = [
    /^chart\/\d{1,6}\/(tracks|artists)$/,
    /^artist\/\d{1,15}\/(related|radio|top)$/,
    /^search\/(artist|track|album)$/,
    /^track\/(\d{1,15}|isrc:[A-Za-z0-9]{12})$/,
];

export default async function handler(req, res) {
    if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });

    const path = String(req.query.path || "");
    if (!ALLOWED.some(re => re.test(path))) return res.status(400).json({ error: "Not an allowed Deezer path" });

    const url = new URL(`https://api.deezer.com/${path}`);
    for (const key of ["q", "limit", "index"]) {
        const value = req.query[key];
        if (typeof value === "string" && value.length <= 200) url.searchParams.set(key, value);
    }

    try {
        const upstream = await fetch(url, { headers: { Accept: "application/json" } });
        const body = await upstream.text();
        // Charts change slowly; lookups for a given artist / track barely at all.
        const maxAge = path.startsWith("chart/") ? 1800 : 21600;
        res.setHeader("Cache-Control", `public, s-maxage=${maxAge}, stale-while-revalidate=86400`);
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        return res.status(upstream.ok ? 200 : 502).send(body);
    } catch (err) {
        return res.status(502).json({ error: "Deezer request failed" });
    }
}
