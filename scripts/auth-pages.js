// auth-pages.js — sign in, sign up, password reset, email-link confirm and account
// pages. Each page says which it is with <body data-auth-page="…">.
import {
    getSupabase, getUser, safeNext, loginUrl, authErrorMessage, NOT_CONFIGURED,
} from "./supabase.js";
import { clearRecentCache } from "./auth.js";
import {
    usernameProblem, getMyProfile, isUsernameAvailable, saveUsername, syncUsernameToSession,
    saveAvatar, syncAvatarToSession,
} from "./profile.js";
import { AVATARS, avatarSrc, avatarLabel, isAvatar } from "./avatars.js";

const MIN_PASSWORD = 8;
const page = document.body.dataset.authPage;
const params = new URLSearchParams(window.location.search);
const noticeEl = document.getElementById("auth-notice");
const form = document.getElementById("auth-form");

const backBtn = document.getElementById("back-btn");
if (backBtn) {
    backBtn.addEventListener("click", () => {
        if (history.length > 1) history.back();
        else window.location.href = "home.html";
    });
}

const looksLikeEmail = email => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

function showNotice(text, tone = "error", el = noticeEl) {
    if (!el) return;
    el.textContent = text;
    el.className = `auth-notice ${tone}`;
    el.hidden = !text;
}

// Disables the form while a request is in flight so a double click can't send twice.
async function busy(formEl, fn) {
    const buttons = formEl.querySelectorAll("button");
    buttons.forEach(b => { b.disabled = true; });
    try { await fn(); }
    finally { buttons.forEach(b => { b.disabled = false; }); }
}

function field(formEl, name) {
    const value = formEl.elements[name]?.value;
    return typeof value === "string" ? value : "";
}

// Where email links (confirm, reset) come back to: this deploy, local or Vercel.
const confirmUrl = () => new URL("auth-confirm.html", window.location.href).href;

function checkNewPassword(password, confirm) {
    if (password.length < MIN_PASSWORD) return `Password must be at least ${MIN_PASSWORD} characters.`;
    if (password !== confirm) return "The passwords don't match.";
    return null;
}

// ── Sign in ───────────────────────────────────────────────────────────
async function initLogin(supabase) {
    const next = safeNext(params.get("next"));
    // Carry ?next= on to the sign-up page so a new account lands back here too.
    const signupLink = document.getElementById("signup-link");
    if (signupLink && params.get("next")) signupLink.href = `signup.html?next=${encodeURIComponent(next)}`;

    if (params.get("deleted")) showNotice("Your account and all its data have been deleted.", "success");
    else if (params.get("error") === "link") showNotice("That link has expired or has already been used. Please try again.");
    else if (params.get("next")) showNotice("Sign in to save your rankings and recently viewed tracks.", "info");

    if (await getUser()) { window.location.replace(next); return; }

    form.addEventListener("submit", e => {
        e.preventDefault();
        busy(form, async () => {
            const email = field(form, "email").trim();
            const password = field(form, "password");
            if (!looksLikeEmail(email) || !password) return showNotice("Enter your email and password.");
            const { error } = await supabase.auth.signInWithPassword({ email, password });
            if (error) return showNotice(authErrorMessage(error));
            // Start from the account's own list, never a previous user's cached copy.
            clearRecentCache();
            window.location.href = next;
        });
    });
}

// ── Sign up ───────────────────────────────────────────────────────────
async function initSignup(supabase) {
    const loginLink = document.getElementById("login-link");
    if (loginLink && params.get("next")) {
        loginLink.href = `login.html?next=${encodeURIComponent(safeNext(params.get("next")))}`;
    }
    if (await getUser()) { window.location.replace("account.html"); return; }

    form.addEventListener("submit", e => {
        e.preventDefault();
        busy(form, async () => {
            const email = field(form, "email").trim();
            const password = field(form, "password");
            if (!looksLikeEmail(email)) return showNotice("Enter a valid email address.");
            const problem = checkNewPassword(password, field(form, "confirm"));
            if (problem) return showNotice(problem);

            const { error } = await supabase.auth.signUp({
                email,
                password,
                options: { emailRedirectTo: confirmUrl() },
            });
            if (error) return showNotice(authErrorMessage(error));
            // Supabase deliberately gives the same response for an email that's already
            // registered, so this message doesn't reveal who has an account.
            form.hidden = true;
            showNotice(`Check ${email} for a link to confirm your account.`, "success");
        });
    });
}

// ── Forgot password ──────────────────────────────────────────────────
function initForgot(supabase) {
    form.addEventListener("submit", e => {
        e.preventDefault();
        busy(form, async () => {
            const email = field(form, "email").trim();
            if (!looksLikeEmail(email)) return showNotice("Enter a valid email address.");
            const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: confirmUrl() });
            // Rate limits are worth reporting; anything else gets the same neutral message,
            // so the form doesn't reveal whether an account exists.
            if (error && (error.status === 429 || error.code?.startsWith("over_"))) {
                return showNotice(authErrorMessage(error));
            }
            form.hidden = true;
            showNotice(`If there's an account for ${email}, a reset link is on its way.`, "success");
        });
    });
}

// ── Choose a new password (from a reset link, or the account page) ──────
async function initUpdatePassword(supabase) {
    if (params.get("invite")) showNotice("Welcome! Choose a password for your account.", "info");
    if (!(await getUser())) {
        form.hidden = true;
        showNotice("This reset link has expired. Please request a new one from the sign-in page.");
        return;
    }

    form.addEventListener("submit", e => {
        e.preventDefault();
        busy(form, async () => {
            const password = field(form, "password");
            const problem = checkNewPassword(password, field(form, "confirm"));
            if (problem) return showNotice(problem);
            const { error } = await supabase.auth.updateUser({ password });
            if (error) {
                if (error.code === "session_not_found" || error.status === 401) {
                    return showNotice("This reset link has expired. Please request a new one.");
                }
                return showNotice(authErrorMessage(error));
            }
            window.location.href = "account.html?updated=1";
        });
    });
}

// ── Email links land here ─────────────────────────────────────────────
// The Supabase email templates link to auth-confirm.html?token_hash=…&type=…
// (see README). Verifying the hash signs the user in, on whichever device opened it.
const LINK_TYPES = ["signup", "email", "recovery", "invite", "email_change", "magiclink"];

async function initConfirm(supabase) {
    const tokenHash = params.get("token_hash");
    const type = params.get("type");
    if (!tokenHash || !LINK_TYPES.includes(type)) { window.location.replace("login.html?error=link"); return; }

    const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
    if (error) { window.location.replace("login.html?error=link"); return; }
    clearRecentCache();

    // A reset link signs the user in so they can choose a new password.
    if (type === "recovery") window.location.replace("update-password.html");
    else if (type === "invite") window.location.replace("update-password.html?invite=1");
    else window.location.replace("account.html?welcome=1");
}

// ── Account ───────────────────────────────────────────────────────────
async function initAccount(supabase) {
    const user = await getUser();
    if (!user) { window.location.replace(loginUrl("/account.html")); return; }

    document.getElementById("account-email").textContent = user.email;
    document.getElementById("account-body").hidden = false;
    if (params.get("welcome")) showNotice("Your email is confirmed — welcome to TuneVis!", "success");
    else if (params.get("updated")) showNotice("Your password has been changed.", "success");

    initUsername(user);

    document.getElementById("sign-out-btn").addEventListener("click", async () => {
        await supabase.auth.signOut();
        clearRecentCache();
        window.location.href = "home.html";
    });

    const deleteForm = document.getElementById("delete-form");
    const deleteNotice = document.getElementById("delete-notice");
    deleteForm.addEventListener("submit", e => {
        e.preventDefault();
        busy(deleteForm, async () => {
            const typed = field(deleteForm, "confirm_email").trim().toLowerCase();
            if (!typed || typed !== user.email.toLowerCase()) {
                return showNotice("That doesn't match your email address, so nothing was deleted.", "error", deleteNotice);
            }
            const { data } = await supabase.auth.getSession();
            const token = data?.session?.access_token;
            if (!token) { window.location.replace(loginUrl("/account.html")); return; }

            let ok = false;
            try {
                const res = await fetch("/api/delete-account", {
                    method: "POST",
                    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
                    body: JSON.stringify({ confirm_email: typed }),
                });
                ok = res.ok;
            } catch {}
            if (!ok) {
                return showNotice("Your account couldn't be deleted just now. Nothing was removed — please try again.", "error", deleteNotice);
            }
            // The user no longer exists; clear this browser's session.
            await supabase.auth.signOut({ scope: "local" });
            clearRecentCache();
            window.location.replace("login.html?deleted=1");
        });
    });
}

// ── Username (account page) ───────────────────────────────────────────
function initUsername(user) {
    const form = document.getElementById("username-form");
    const input = document.getElementById("username-input");
    const label = document.getElementById("username-label");
    const status = document.getElementById("username-status");
    const saveBtn = document.getElementById("username-save");
    const nameEl = document.getElementById("account-username");
    const avatarEl = document.getElementById("account-avatar");
    const profileLink = document.getElementById("view-profile-link");
    const HINT = "3–20 characters: letters, numbers and underscores.";

    let current = user.username;   // display copy from the session until the table answers
    let picture = user.avatar;     // likewise for the profile picture
    let picturesOn = false;        // the avatar column exists (profile-pictures migration)
    const picker = initAvatarPicker({
        get username() { return current; },
        get picture() { return picture; },
        set picture(key) { picture = key; renderProfile(); },
        get email() { return user.email; },
    });
    let checkId = 0;
    let checkTimer = null;

    function setStatus(text, tone = "") {
        status.textContent = text;
        status.className = `username-status ${tone}`.trim();
    }

    function renderProfile() {
        nameEl.textContent = current ? `@${current}` : "No username yet";
        nameEl.classList.toggle("unset", !current);
        const src = avatarSrc(picture);
        avatarEl.classList.toggle("has-picture", Boolean(src));
        if (src) avatarEl.innerHTML = `<img src="${src}" alt="">`;
        else avatarEl.textContent = (current || user.email || "?").charAt(0).toUpperCase();
        label.textContent = current ? "Username" : "Choose a username";
        saveBtn.textContent = current ? "Change username" : "Save username";
        profileLink.hidden = !current;
        if (current) profileLink.href = `profile.html?u=${encodeURIComponent(current)}`;
        if (picturesOn) picker.render();
    }

    function refreshButton() {
        const value = input.value.trim();
        saveBtn.disabled = !value || value === current;
    }

    renderProfile();
    input.value = current || "";
    refreshButton();

    // The table is the source of truth; the session copy may be stale or missing.
    getMyProfile().then(({ username: name, avatar, pictures }) => {
        current = name;
        picturesOn = pictures;
        if (pictures) {
            picture = avatar;
            picker.show();
            syncAvatarToSession(avatar);
        } else {
            picture = null;
        }
        if (!input.value.trim() || input.value.trim() === user.username) input.value = name || "";
        renderProfile();
        refreshButton();
        syncUsernameToSession(name);
        if (!name && params.get("welcome")) {
            showNotice("Your email is confirmed — welcome to TuneVis! Pick a username to finish setting up.", "success");
            input.focus();
        }
    }).catch(err => {
        console.error("[accounts] Could not load profile:", err);
        form.hidden = true;
        nameEl.textContent = "";
    });

    input.addEventListener("input", () => {
        refreshButton();
        clearTimeout(checkTimer);
        const value = input.value.trim();
        const id = ++checkId;
        if (!value) { setStatus(HINT); return; }
        if (value === current) { setStatus("This is your current username."); return; }
        const problem = usernameProblem(value);
        if (problem) { setStatus(problem, "error"); return; }
        setStatus("Checking…");
        checkTimer = setTimeout(async () => {
            const free = await isUsernameAvailable(value);
            if (id !== checkId) return;   // a newer keystroke superseded this check
            if (free === true) setStatus(`@${value} is available.`, "success");
            else if (free === false) setStatus(`@${value} is already taken — try another.`, "error");
            else setStatus(HINT);
        }, 350);
    });

    form.addEventListener("submit", e => {
        e.preventDefault();
        busy(form, async () => {
            clearTimeout(checkTimer);
            checkId++;
            const value = input.value.trim();
            const result = await saveUsername(value);
            if (result.error) { setStatus(result.error, "error"); return; }
            current = value;
            renderProfile();
            setStatus(`Saved — you're @${value}.`, "success");
        }).then(refreshButton);   // busy() re-enables the button; an unchanged name can't be re-saved
    });
}

// ── Profile picture (account page) ────────────────────────────────────
// A grid of TuneVis's pictures (avatars.js) plus "Letter" (no picture). Picking one
// saves it straight away; it needs a username first (the profiles row).
function initAvatarPicker(state) {
    const section = document.getElementById("avatar-picker");
    const grid = document.getElementById("avatar-grid");
    const note = document.getElementById("avatar-picker-note");
    const status = document.getElementById("avatar-status");
    const NOTE = note.textContent;
    let saving = 0;

    const setStatus = (text, tone = "") => {
        status.textContent = text;
        status.className = `username-status ${tone}`.trim();
    };

    function option(key, label, inner) {
        const on = (state.picture || null) === key;
        return `<button type="button" class="avatar-option${on ? " selected" : ""}" role="radio"
                    aria-checked="${on}" data-key="${key || ""}" title="${label}" aria-label="${label}"
                    ${state.username ? "" : "disabled"}>${inner}</button>`;
    }

    function render() {
        const letter = (state.username || state.email || "?").charAt(0).toUpperCase();
        const groups = [...new Set(AVATARS.map(a => a.group))];
        grid.innerHTML = `<span class="avatar-group-label">No picture</span>` + option(null, "No picture (your initial)", `<span class="avatar-option-letter">${letter.replace(/[<>&"]/g, "")}</span>`)
            + groups.map(g => `<span class="avatar-group-label">${g}</span>`
                + AVATARS.filter(a => a.group === g)
                    .map(a => option(a.key, a.label, `<img src="${avatarSrc(a.key)}" alt="">`)).join("")).join("");
        note.textContent = state.username ? NOTE : "Choose a username above first, then pick a picture.";
    }

    grid.addEventListener("click", async e => {
        const btn = e.target.closest(".avatar-option");
        if (!btn || btn.disabled) return;
        const key = isAvatar(btn.dataset.key) ? btn.dataset.key : null;
        if (key === (state.picture || null)) return;
        const before = state.picture || null;
        const id = ++saving;
        state.picture = key;   // shows it straight away; put back if saving fails
        grid.querySelector(`.avatar-option[data-key="${key || ""}"]`)?.focus();
        setStatus("Saving…");
        const result = await saveAvatar(key);
        if (id !== saving) return;   // a newer pick is on its way
        if (result.error) {
            state.picture = before;
            setStatus(result.error, "error");
            return;
        }
        setStatus(key ? `Saved — your picture is the ${avatarLabel(key).toLowerCase()}.` : "Saved — your initial is shown instead of a picture.", "success");
    });

    return {
        render,
        show() { section.hidden = false; render(); },
    };
}

// ── Start ─────────────────────────────────────────────────────────────
const INIT = {
    login: initLogin,
    signup: initSignup,
    "forgot-password": initForgot,
    "update-password": initUpdatePassword,
    "auth-confirm": initConfirm,
    account: initAccount,
};

async function start() {
    const supabase = await getSupabase();
    if (!supabase) {
        if (form) form.hidden = true;
        if (page === "auth-confirm") document.querySelector(".auth-card").innerHTML = `<p class="auth-notice error">${NOT_CONFIGURED}</p>`;
        showNotice(NOT_CONFIGURED);
        return;
    }
    try {
        await INIT[page]?.(supabase);
    } catch (err) {
        showNotice(authErrorMessage(err));
    }
}

start();
