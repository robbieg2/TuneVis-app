// account-nav.js — the round account button in the page header. Signed out: a person
// icon linking to sign in. Signed in: the user's profile picture (avatars.js) or
// initial, opening a small menu: View profile, Your account, Saved rankings, Sign out.
// Nothing is shown when accounts aren't configured.
import { accountsConfigured, onUserChange, loginUrl, getSupabase } from "./supabase.js";
import { avatarSrc, rememberAvatar } from "./avatars.js";
import { esc, clearRecentCache } from "./auth.js";

const PERSON_ICON = `<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="6" r="4"/><path d="M2 19c0-4.4 3.6-7 8-7s8 2.6 8 7z"/></svg>`;

function initAccountNav() {
    if (!accountsConfigured) return;
    const header = document.querySelector("header");
    if (!header) return;

    const chip = document.createElement("a");
    chip.className = "account-chip";
    header.classList.add("has-account-chip");
    header.appendChild(chip);

    // The menu lives on <body> with position: fixed, placed under the button when it
    // opens, so no header's layout or overflow can clip it.
    const menu = document.createElement("div");
    menu.className = "account-menu";
    menu.id = "account-menu";
    menu.hidden = true;
    document.body.appendChild(menu);

    let current = null;

    function renderMenu(user) {
        const profileLink = user.username
            ? `<a class="account-menu-item" href="profile.html?u=${encodeURIComponent(user.username)}">View profile</a>`
            : `<a class="account-menu-item" href="account.html#username-form">Choose a username</a>`;
        menu.innerHTML = `
            <div class="account-menu-who">
                <span class="account-menu-name">${user.username ? `@${esc(user.username)}` : "Your account"}</span>
                <span class="account-menu-email">${esc(user.email)}</span>
            </div>
            ${profileLink}
            <a class="account-menu-item" href="account.html">Account &amp; profile picture</a>
            <a class="account-menu-item" href="rankings.html#saved-rankings">Saved rankings</a>
            <button type="button" class="account-menu-item account-menu-signout">Sign out</button>`;
        menu.querySelector(".account-menu-signout").addEventListener("click", async () => {
            const supabase = await getSupabase();
            await supabase?.auth.signOut();
            clearRecentCache();
            window.location.href = "home.html";
        });
    }

    function render(user) {
        current = user;
        closeMenu();
        chip.classList.toggle("signed-in", Boolean(user));
        if (user) {
            rememberAvatar(user.username, user.avatar);
            chip.href = "account.html";
            chip.title = user.username ? `@${user.username}` : `Your account (${user.email})`;
            chip.setAttribute("aria-label", user.username ? `Account menu, @${user.username}` : "Account menu");
            chip.setAttribute("aria-haspopup", "true");
            chip.setAttribute("aria-controls", "account-menu");
            chip.setAttribute("aria-expanded", "false");
            const src = avatarSrc(user.avatar);
            chip.classList.toggle("has-picture", Boolean(src));
            if (src) chip.innerHTML = `<img src="${esc(src)}" alt="">`;
            else chip.textContent = (user.username || user.email || "?").charAt(0).toUpperCase();
            renderMenu(user);
        } else {
            chip.href = loginUrl();
            chip.title = "Sign in";
            chip.setAttribute("aria-label", "Sign in");
            ["aria-haspopup", "aria-controls", "aria-expanded"].forEach(a => chip.removeAttribute(a));
            chip.classList.remove("has-picture");
            chip.innerHTML = PERSON_ICON;
        }
    }

    function placeMenu() {
        const r = chip.getBoundingClientRect();
        menu.style.top = `${Math.round(r.bottom + 8)}px`;
        menu.style.right = `${Math.max(8, Math.round(window.innerWidth - r.right))}px`;
    }

    function openMenu() {
        placeMenu();
        menu.hidden = false;
        chip.setAttribute("aria-expanded", "true");
        menu.querySelector(".account-menu-item")?.focus({ preventScroll: true });
    }

    function closeMenu({ focusChip = false } = {}) {
        if (menu.hidden) return;
        menu.hidden = true;
        chip.setAttribute("aria-expanded", "false");
        if (focusChip) chip.focus({ preventScroll: true });
    }

    render(null);
    chip.addEventListener("click", e => {
        // Sign-in links carry the current page (including ranking state) as ?next=, so
        // refresh the link just before it's followed.
        if (!current) { chip.href = loginUrl(); return; }
        e.preventDefault();
        if (menu.hidden) openMenu(); else closeMenu();
    });
    document.addEventListener("click", e => {
        if (!menu.hidden && !menu.contains(e.target) && !chip.contains(e.target)) closeMenu();
    });
    document.addEventListener("keydown", e => {
        if (menu.hidden) return;
        if (e.key === "Escape") { closeMenu({ focusChip: true }); return; }
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            const items = [...menu.querySelectorAll(".account-menu-item")];
            const at = items.indexOf(document.activeElement);
            const next = e.key === "ArrowDown" ? (at + 1) % items.length : (at - 1 + items.length) % items.length;
            items[next]?.focus();
            e.preventDefault();
        }
    });
    menu.addEventListener("focusout", e => {
        if (!menu.contains(e.relatedTarget) && e.relatedTarget !== chip) closeMenu();
    });
    window.addEventListener("resize", () => { if (!menu.hidden) placeMenu(); });
    window.addEventListener("scroll", () => closeMenu(), { passive: true });
    window.addEventListener("pageshow", () => closeMenu());
    onUserChange(render);
}

initAccountNav();
