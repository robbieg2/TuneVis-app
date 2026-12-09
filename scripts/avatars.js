// avatars.js — profile pictures: one of TuneVis's own pictures in /avatars/<key>.svg
// (drawn as simple flat SVGs; no uploads). The chosen key is stored in
// public.profiles.avatar (Dec 2026 profile-pictures migration in supabase/schema.sql)
// and a display copy in the account's user_metadata for the header button.
//
// Other people's pictures arrive with their usernames (profiles rows, search,
// post_activity()) and are remembered here by username, so avatarHtml() in
// social-ui.js can draw the right one from just a name.

export const AVATARS = [
    { key: "cat", label: "Cat", group: "Animals" },
    { key: "dog", label: "Dog", group: "Animals" },
    { key: "fox", label: "Fox", group: "Animals" },
    { key: "bear", label: "Bear", group: "Animals" },
    { key: "panda", label: "Panda", group: "Animals" },
    { key: "owl", label: "Owl", group: "Animals" },
    { key: "rabbit", label: "Rabbit", group: "Animals" },
    { key: "frog", label: "Frog", group: "Animals" },
    { key: "guitar", label: "Guitar", group: "Music" },
    { key: "headphones", label: "Headphones", group: "Music" },
    { key: "microphone", label: "Microphone", group: "Music" },
    { key: "drum", label: "Drum", group: "Music" },
    { key: "piano", label: "Piano keys", group: "Music" },
    { key: "vinyl", label: "Vinyl record", group: "Music" },
    { key: "notes", label: "Music notes", group: "Music" },
    { key: "cassette", label: "Cassette", group: "Music" },
];

const KEYS = new Set(AVATARS.map(a => a.key));

// Only keys from the list above are ever turned into an image path, so a stored value
// can never point anywhere else.
export const isAvatar = key => typeof key === "string" && KEYS.has(key);
export const avatarSrc = key => (isAvatar(key) ? `/avatars/${key}.svg` : "");
export const avatarLabel = key => AVATARS.find(a => a.key === key)?.label || "";

const byUsername = new Map();

// Remembers someone's picture (null = none, the letter avatar).
export function rememberAvatar(username, key) {
    if (!username || key === undefined) return;
    byUsername.set(String(username).toLowerCase(), isAvatar(key) ? key : null);
}

// Remembers the pictures on rows that carry { username, avatar }.
export function rememberAvatars(rows) {
    for (const row of rows || []) {
        if (row && "avatar" in row) rememberAvatar(row.username, row.avatar);
    }
}

export const avatarFor = username => byUsername.get(String(username || "").toLowerCase()) || null;
