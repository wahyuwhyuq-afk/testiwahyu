/* ==========================================================================
   AnimHyu — Script Utama (Lengkap + Force Update Permanen, tanpa Chat Global)
   + Fitur Tambahan: Auto Play, Progress, Bookmark, Shortcuts, Theme,
     Search History, Statistics, Filter & Sort
   + FIX: Protokol WhatsApp URL (https standar, anti ERR_UNKNOWN_URL_SCHEME)
   ========================================================================== */

(function () {
  try {
    if (!window.AbortController) throw 0;
  } catch (e) {
    window.AbortController = function () {
      this.signal = { aborted: false };
      this.abort = () => (this.signal.aborted = true);
    };
  }
  window.SafeStore = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
    remove(k) { try { localStorage.removeItem(k); } catch (e) {} }
  };
})();

const CONFIG = {
  APP_VERSION: "1.0.3",
  UPDATE_CONFIG: {
    VERSION_URL: "https://raw.githubusercontent.com/wahyuwhyuq-afk/testipratama/refs/heads/main/version.json",
    MIN_VERSION: "1.0.3",
    // FIX: pakai protokol HTTPS standar, bukan whatsapp://
    UPDATE_URL: "https://whatsapp.com/channel/0029Vb96NUnIN9imQ3nkp015",
    FORCE: true,
    MESSAGE: "Versi aplikasi kamu sudah tidak didukung. Silakan update ke versi terbaru untuk melanjutkan menonton."
  },
  API: "https://www.sankavollerei.web.id/anime",
  TIMEOUT: 9000,
  RESOLVE_TIMEOUT: 9000,
  HIST: "animhyu_hist_v1",
  NAME: "animhyu_user_v1",
  SCHED_TIME_CACHE: "animhyu_sched_time_v2",
  LAST_FETCH_KEY: "animhyu_last_fetch_v2",
  NOTIFIED_KEY: "animhyu_notified_today_v2",
  TG: "https://t.me/donghuaverse",
  POLL_INTERVAL: 12 * 60 * 60 * 1000,
  PROXIES: [
    (u) => u,
    (u) => "https://api.allorigins.win/raw?url=" + encodeURIComponent(u)
  ],
  SITE: ["https://otakudesu.cloud", "https://otakudesu.ltd", "https://otakudesu.best"]
};

let currentAnime = null;
let currentEpSlug = "";
let currentStreams = [];
let activeIdx = 0;
let hlsInst = null;
let failedServers = {};
let lastFailSlug = "";
let latestCache = [];
let imageBase = "";
let lbRange = "month";
let lbSlide = 0;
let is169Mode = false;
let isMiniMode = false;
let miniPaused = false;
let currentStreamMode = "iframe";
let frozenIframeSrc = "";
let miniVideoTime = 0;
let scheduleData = null;
let selectedDayIdx = -1;
let selectedFilter = "all";
let scheduleTimeCache = {};
try { scheduleTimeCache = JSON.parse(SafeStore.get(CONFIG.SCHED_TIME_CACHE) || "{}"); } catch (e) { scheduleTimeCache = {}; }
let pollingTimer = null;
let allMoviesPool = [];
const serverCache = {};
let isAppLockedByUpdate = false;

const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
const cleanTitle = (t) => (t ? String(t).split(/\t+/)[0].replace(/\s+/g, " ").trim() : "");
const cleanSeries = (t) => {
  const s = cleanTitle(t);
  return s.replace(/\s+Episode\s+\d+.*$/i, "").trim() || s;
};

/* ---------- HELPER URL AMAN (ANTI CUSTOM SCHEME) ---------- */
function sanitizeExternalUrl(url) {
  if (!url) return "";
  let u = String(url).trim();
  // Konversi whatsapp://channel/ID -> https://whatsapp.com/channel/ID
  if (/^whatsapp:\/\//i.test(u)) {
    u = u.replace(/^whatsapp:\/\//i, "https://whatsapp.com/");
  }
  // Konversi wa.me tanpa protokol
  if (/^wa\.me\//i.test(u)) u = "https://" + u;
  // Hanya izinkan http/https
  if (!/^https?:\/\//i.test(u)) return "";
  return u;
}

function toast(m) {
  const t = $("toast"); if (!t) return;
  t.textContent = m; t.classList.add("show");
  clearTimeout(window._tt);
  window._tt = setTimeout(() => t.classList.remove("show"), 2400);
}
function setLoading(h) {
  const l = $("videoLoading");
  if (l) { l.innerHTML = h; l.classList.remove("hide"); }
}
function timeAgo(text) {
  if (!text) return "Baru saja";
  return String(text)
    .replace(/ago/i, "lalu")
    .replace(/hours?/i, "jam")
    .replace(/minutes?/i, "menit")
    .replace(/days?/i, "hari");
}
function showComingSoon(name) {
  $("infoModalTitle").textContent = name;
  $("infoModalDesc").textContent = "Fitur " + name + " masih dalam tahap pengembangan.";
  $("infoModal").classList.add("show");
}
window.showComingSoon = showComingSoon;
function closeInfoModal() { $("infoModal").classList.remove("show"); }
window.closeInfoModal = closeInfoModal;
function showInfoModal(title, desc) {
  $("infoModalTitle").textContent = title;
  $("infoModalDesc").textContent = desc;
  $("infoModal").classList.add("show");
}

function extractText(val) {
  if (!val) return "";
  if (typeof val === "string") return val;
  if (Array.isArray(val)) return val.map(extractText).filter(Boolean).join("\n");
  if (typeof val === "object") {
    if (val.paragraphs !== undefined) return extractText(val.paragraphs);
    if (val.text !== undefined) return extractText(val.text);
    if (val.content !== undefined) return extractText(val.content);
    return Object.values(val).map(extractText).filter(Boolean).join(" ");
  }
  return String(val);
}

function extractSlug(it) {
  if (!it) return "";
  if (typeof it === "string") {
    let s = it.trim();
    if (!s || /^(episode|anime|home)$/i.test(s)) return "";
    let m = s.match(/\/(?:anime|episode)\/([^\/?#]+)/i);
    if (m) return m[1];
    if (/^[a-z0-9\-_]+$/i.test(s) && s.length > 3) return s;
    return s.replace(/\/+$/, "").split("/").pop() || "";
  }
  const keys = ["episodeId", "animeId", "slug", "episode_slug", "anime_slug", "href", "url", "link"];
  for (const k of keys) {
    const v = it[k];
    if (!v || typeof v !== "string") continue;
    let m = v.match(/\/(?:anime|episode)\/([^\/?#]+)/i);
    if (m) return m[1];
    if (/^[a-z0-9\-_]+$/i.test(v) && v.length > 3) return v;
    let p = v.replace(/\/+$/, "").split("/").pop();
    if (p && !/^(episode|anime)$/i.test(p)) return p;
  }
  return "";
}
function cleanImg(u) {
  let s = String(u || "").trim().replace(/^url\(['"]?|['"]?\)$/gi, "").replace(/&amp;/gi, "&");
  if (s.startsWith("//")) s = "https:" + s;
  if (s.startsWith("http://")) s = "https://" + s.slice(7);
  return s;
}
function isImg(s) {
  return s && (/\.(jpe?g|png|webp|gif|avif|svg)(\?.*)?$/i.test(s) || /\/uploads?\//i.test(s));
}
function getPoster(it) {
  if (!it) return "";
  if (typeof it === "string") return cleanImg(it);
  for (const k of ["poster", "thumbnail", "image", "cover", "img", "thumb"]) {
    if (it[k] && typeof it[k] === "string") return cleanImg(it[k]);
  }
  if (it.images) {
    for (const k in it.images) if (isImg(it.images[k])) return cleanImg(it.images[k]);
  }
  return "";
}
function imgProxy(u) {
  u = cleanImg(u); if (!u) return "";
  if (u.startsWith("http")) {
    return "https://wsrv.nl/?url=" + encodeURIComponent(u.replace(/^https?:\/\//, "")) + "&w=400&q=75&output=jpg";
  }
  return (imageBase || CONFIG.SITE[0]) + "/" + u.replace(/^\/+/, "");
}
function imgTag(u, alt) {
  u = cleanImg(u);
  if (!u) {
    return `<img src="data:image/svg+xml,${encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="450"><rect fill="#0e1b30" width="100%" height="100%"/><text x="50%" y="50%" fill="#38bdf8" text-anchor="middle" font-size="50">🎬</text></svg>'
    )}" alt="${esc(alt)}"/>`;
  }
  return `<img src="${esc(imgProxy(u))}" data-raw="${esc(u)}" data-tried="0" referrerpolicy="no-referrer" decoding="async" loading="lazy" alt="${esc(alt)}" onload="this.classList.add('ok');this.parentElement.classList.add('loaded')" onerror="imgRetry(this)"/>`;
}
window.imgRetry = function (el) {
  let step = parseInt(el.dataset.tried || "0") + 1;
  if (step > 2) { el.onerror = null; el.classList.add('ok'); el.parentElement.classList.add('loaded'); return; }
  el.dataset.tried = step;
  const base = CONFIG.SITE[step - 1] || CONFIG.SITE[0];
  const raw = el.dataset.raw;
  el.src = raw.startsWith("http") ? imgProxy(raw) : base + "/" + raw.replace(/^\/+/, "");
};

async function fetchTimeout(url, opt, ms) {
  const ctrl = new AbortController();
  let t;
  const timer = new Promise((_, rej) => {
    t = setTimeout(() => {
      ctrl.abort();
      const e = new Error("timeout"); e.name = "AbortError"; rej(e);
    }, ms);
  });
  opt = { ...opt, signal: ctrl.signal };
  try { return await Promise.race([fetch(url, opt), timer]); }
  finally { clearTimeout(t); }
}
async function apiGet(path) {
  const url = CONFIG.API + path;
  let lastErr;
  for (const p of CONFIG.PROXIES) {
    try {
      const res = await fetchTimeout(p(url), { cache: "no-store" }, CONFIG.TIMEOUT);
      if (!res.ok) throw new Error("HTTP " + res.status);
      const j = await res.json();
      if (j) return j;
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error("fetch gagal");
}
const API = {
  home: () => apiGet("/home"),
  schedule: () => apiGet("/schedule"),
  ongoing: (p = 1) => apiGet("/ongoing-anime?page=" + p),
  complete: (p = 1) => apiGet("/complete-anime?page=" + p),
  detail: (s) => apiGet("/anime/" + encodeURIComponent(s)),
  episode: (s) => apiGet("/episode/" + encodeURIComponent(s)),
  server: (s) => apiGet("/server/" + encodeURIComponent(s)),
  search: (q) => apiGet("/search/" + encodeURIComponent(q))
};

function extractList(json) {
  if (!json) return [];
  const d = json.data || json;
  if (Array.isArray(d)) return d;
  for (const k of ["ongoing", "complete", "latest", "popular", "slider", "anime", "animeList", "results", "list", "items", "episodes", "episode_list"]) {
    if (Array.isArray(d[k]) && d[k].length) return d[k];
  }
  let found = [];
  (function walk(o, depth) {
    if (!o || depth > 6 || found.length) return;
    if (Array.isArray(o) && o.length && typeof o[0] === "object" && (o[0].slug || o[0].title || o[0].animeId || o[0].episodeId)) {
      found = o; return;
    }
    if (typeof o === "object") for (const k in o) walk(o[k], depth + 1);
  })(json, 0);
  return found;
}

/* ---------- FORCE UPDATE SYSTEM (PERMANEN) ---------- */
const UPDATE_LOCK_KEY = "animhyu_force_update_lock_v1";
const UPDATE_INFO_KEY = "animhyu_force_update_info_v1";

function compareVersions(a, b) {
  const pa = String(a || "0").replace(/^v/i, "").split(".").map((x) => parseInt(x, 10) || 0);
  const pb = String(b || "0").replace(/^v/i, "").split(".").map((x) => parseInt(x, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const va = pa[i] || 0, vb = pb[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

function getSavedUpdateInfo() {
  try { return JSON.parse(SafeStore.get(UPDATE_INFO_KEY) || "{}"); } catch (e) { return {}; }
}
function saveUpdateInfo(info) {
  try { SafeStore.set(UPDATE_INFO_KEY, JSON.stringify(info || {})); } catch (e) {}
}

function getClientVersion() {
  try {
    const params = new URLSearchParams(location.search);
    const pv = params.get("v") || params.get("version") || params.get("appVersion");
    if (pv) return pv;
  } catch (e) {}
  return CONFIG.APP_VERSION;
}

function showForceUpdateModal(requiredVersion, info) {
  isAppLockedByUpdate = true;
  const cfg = CONFIG.UPDATE_CONFIG || {};
  const reqVer = requiredVersion || SafeStore.get(UPDATE_LOCK_KEY) || cfg.MIN_VERSION || "0.0.1";
  const merged = Object.assign({}, cfg, getSavedUpdateInfo(), info || {});
  const desc = merged.MESSAGE || merged.message || cfg.MESSAGE;
  const url = sanitizeExternalUrl(merged.updateUrl || merged.url || cfg.UPDATE_URL);

  saveUpdateInfo({ updateUrl: url, message: desc });

  const modal = $("forceUpdateModal");
  const titleEl = $("fuTitle");
  const descEl = $("fuDesc");
  const verEl = $("fuVer");
  const btnEl = $("fuUpdateBtn");

  if (titleEl) titleEl.textContent = "Update ke Versi " + reqVer;
  if (descEl) descEl.textContent = desc;
  if (verEl) verEl.innerHTML = `Versi Kamu: <b>${esc(getClientVersion())}</b> &nbsp;→&nbsp; Wajib: <b>${esc(reqVer)}</b>`;
  if (btnEl) btnEl.textContent = "Update Sekarang 🚀";

  if (modal) {
    modal.classList.add("show");
    modal.setAttribute("aria-hidden", "false");
  }
  document.body.classList.add("force-update-locked");

  if (!window._fuGuardBound) {
    window._fuGuardBound = true;
    window.addEventListener("popstate", () => {
      if (isAppLockedByUpdate) {
        try { history.pushState({ locked: 1 }, "", ""); } catch (e) {}
        if (modal) {
          modal.classList.add("show");
          modal.setAttribute("aria-hidden", "false");
        }
        document.body.classList.add("force-update-locked");
      }
    });
    document.addEventListener("keydown", (e) => {
      if (isAppLockedByUpdate && (e.key === "Escape" || e.key === "Backspace")) {
        e.preventDefault(); e.stopPropagation();
      }
    }, true);
  }
}

function hideForceUpdateModal() {
  isAppLockedByUpdate = false;
  const modal = $("forceUpdateModal");
  if (modal) {
    modal.classList.remove("show");
    modal.setAttribute("aria-hidden", "true");
  }
  document.body.classList.remove("force-update-locked");
}

window.doForceUpdateAction = function () {
  const cfg = CONFIG.UPDATE_CONFIG || {};
  const saved = getSavedUpdateInfo();
  const rawUrl = saved.updateUrl || cfg.UPDATE_URL || CONFIG.TG;
  // FIX: sanitasi ulang supaya tidak pernah ada custom scheme
  const url = sanitizeExternalUrl(rawUrl);

  if (url) {
    try { window.open(url, "_blank"); } catch (e) { try { location.href = url; } catch (_) {} }
    setTimeout(() => {
      try {
        const clean = location.href.split("?")[0].split("#")[0];
        location.href = clean + "?v=" + Date.now();
      } catch (e) {}
    }, 1500);
  } else {
    try { location.reload(); } catch (e) {}
  }
};

function checkForceUpdateSync() {
  const cfg = CONFIG.UPDATE_CONFIG || {};
  const clientVer = getClientVersion();
  let lockedVer = SafeStore.get(UPDATE_LOCK_KEY);

  try {
    const params = new URLSearchParams(location.search);
    const forceParam = params.get("forceUpdate");
    if (forceParam && compareVersions(forceParam, clientVer) > 0) {
      SafeStore.set(UPDATE_LOCK_KEY, forceParam);
      lockedVer = forceParam;
    }
  } catch (e) {}

  if (lockedVer) {
    if (compareVersions(lockedVer, clientVer) > 0) {
      showForceUpdateModal(lockedVer, getSavedUpdateInfo());
      return true;
    } else {
      SafeStore.remove(UPDATE_LOCK_KEY);
      SafeStore.remove(UPDATE_INFO_KEY);
      hideForceUpdateModal();
    }
  }

  if (cfg.FORCE && cfg.MIN_VERSION && compareVersions(cfg.MIN_VERSION, clientVer) > 0) {
    SafeStore.set(UPDATE_LOCK_KEY, cfg.MIN_VERSION);
    saveUpdateInfo({ updateUrl: sanitizeExternalUrl(cfg.UPDATE_URL), message: cfg.MESSAGE });
    showForceUpdateModal(cfg.MIN_VERSION, cfg);
    return true;
  }

  return false;
}

async function checkForceUpdateRemote() {
  const cfg = CONFIG.UPDATE_CONFIG || {};
  const clientVer = getClientVersion();
  try {
    const vUrl = cfg.VERSION_URL || "version.json";
    const res = await fetchTimeout(vUrl + "?t=" + Date.now(), { cache: "no-store" }, 6000);
    if (!res.ok) return false;
    let data = null;
    try { data = await res.json(); } catch (e) {
      const txt = await res.text();
      if (txt && /^\d+(\.\d+)+$/.test(txt.trim())) data = { minVersion: txt.trim() };
    }
    if (!data) return false;

    const required = String(data.minVersion || data.latestVersion || data.version || "").trim();
    const force = data.force !== undefined ? !!data.force : !!cfg.FORCE;
    if (required && force && compareVersions(required, clientVer) > 0) {
      SafeStore.set(UPDATE_LOCK_KEY, required);
      saveUpdateInfo({
        updateUrl: sanitizeExternalUrl(data.updateUrl || data.url || cfg.UPDATE_URL),
        message: data.message || cfg.MESSAGE
      });
      showForceUpdateModal(required, data);
      return true;
    }
  } catch (e) {}
  return false;
}

/* ---------- NOTIFIKASI HP ---------- */
function canUseSystemNotif() { return "Notification" in window; }
function requestNotifPermission() {
  if (isAppLockedByUpdate) return;
  if (!canUseSystemNotif()) { toast("Browser tidak mendukung notifikasi HP"); return; }
  if (Notification.permission === "granted") { toast("Notifikasi HP sudah aktif ✅"); return; }
  Notification.requestPermission().then((p) => {
    updatePermBanner();
    toast(p === "granted" ? "Notifikasi HP aktif ✅" : "Izin notifikasi ditolak");
  }).catch(() => {});
}
window.requestNotifPermission = requestNotifPermission;
function updatePermBanner() {
  const b = $("permBanner"); if (!b) return;
  b.style.display = (canUseSystemNotif() && Notification.permission === "default") ? "flex" : "none";
}
function sendSystemNotif(title, body, tag) {
  try {
    if (canUseSystemNotif() && Notification.permission === "granted") {
      const n = new Notification(title, {
        body: body || "",
        tag: tag || "animhyu",
        icon: "https://i.ibb.co.com/GvZ2TMm1/file-000000002f5c91fab93d5b95e427ea97.png",
        badge: "https://i.ibb.co.com/GvZ2TMm1/file-000000002f5c91fab93d5b95e427ea97.png"
      });
      n.onclick = () => { try { window.focus(); } catch (e) {} };
      return true;
    }
  } catch (e) {}
  return false;
}
function getTodayKey() {
  const d = new Date();
  return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate();
}
function getNotifiedToday() {
  const day = getTodayKey();
  let obj = {};
  try { obj = JSON.parse(SafeStore.get(CONFIG.NOTIFIED_KEY) || "{}"); } catch (e) { obj = {}; }
  if (obj._day !== day) obj = { _day: day };
  return obj;
}
function saveNotifiedToday(obj) { SafeStore.set(CONFIG.NOTIFIED_KEY, JSON.stringify(obj)); }

/* ---------- LEADERBOARD LOKAL ---------- */
const LS_WATCH = "animhyu_lb_watch_v1";
const LS_DONOR = "animhyu_lb_donor_v1";
function getUserName() {
  let n = SafeStore.get(CONFIG.NAME);
  if (!n) { n = "User" + Math.floor(Math.random() * 900 + 100); SafeStore.set(CONFIG.NAME, n); }
  return n;
}
function loadStats(key) { try { return JSON.parse(SafeStore.get(key) || "{}"); } catch (e) { return {}; } }
function saveStats(key, obj) { SafeStore.set(key, JSON.stringify(obj)); }
function getMonthKey() {
  const d = new Date();
  return d.getFullYear() + "-" + (d.getMonth() + 1);
}
function addWatchPoint() {
  if (isAppLockedByUpdate) return;
  const user = getUserName(), today = getTodayKey(), month = getMonthKey();
  const db = loadStats(LS_WATCH);
  if (!db[user]) db[user] = { today: 0, month: 0, all: 0, lastDay: "", lastMonth: "" };
  if (db[user].lastDay !== today) { db[user].today = 0; db[user].lastDay = today; }
  if (db[user].lastMonth !== month) { db[user].month = 0; db[user].lastMonth = month; }
  db[user].today += 1; db[user].month += 1; db[user].all += 1;
  saveStats(LS_WATCH, db);
  renderLeaderboards();
}
function getRankedList(dbKey, range) {
  const db = loadStats(dbKey), arr = [];
  for (const name in db) {
    const score = Number(db[name][range] || 0);
    if (score > 0) arr.push({ name, score });
  }
  arr.sort((a, b) => b.score - a.score);
  return arr;
}
function renderPodiumAndStrip(podiumEl, stripEl, list, emptyText) {
  if (!podiumEl || !stripEl) return;
  if (!list.length) {
    podiumEl.innerHTML = `<div class="state-box" style="padding:28px 10px;font-size:12px;">${esc(emptyText)}</div>`;
    stripEl.innerHTML = "";
    return;
  }
  const p1 = list[0], p2 = list[1], p3 = list[2];
  podiumEl.innerHTML = `
    ${p2 ? `<div class="pod-item pod-2"><div class="pod-avatar">${esc(p2.name[0].toUpperCase())}</div><div class="pod-rank">#2</div><div class="pod-name">${esc(p2.name)}</div></div>` : '<div class="pod-item pod-2" style="opacity:.25"><div class="pod-avatar">?</div><div class="pod-rank">#2</div><div class="pod-name">-</div></div>'}
    <div class="pod-item pod-1">
      <div class="pod-crown">👑</div>
      <div class="pod-avatar">${esc(p1.name[0].toUpperCase())}</div>
      <div class="pod-rank">#1</div>
      <div class="pod-name">${esc(p1.name)}</div>
    </div>
    ${p3 ? `<div class="pod-item pod-3"><div class="pod-avatar">${esc(p3.name[0].toUpperCase())}</div><div class="pod-rank">#3</div><div class="pod-name">${esc(p3.name)}</div></div>` : '<div class="pod-item pod-3" style="opacity:.25"><div class="pod-avatar">?</div><div class="pod-rank">#3</div><div class="pod-name">-</div></div>'}
  `;
  stripEl.innerHTML = "";
  list.slice(0, 6).forEach((u, i) => {
    const d = document.createElement("div");
    d.className = "lb-strip";
    d.innerHTML = `
      <span class="lb-strip-rank">#${i + 1}</span>
      <div class="lb-strip-av">${esc(u.name[0].toUpperCase())}</div>
      <span class="lb-strip-name">${esc(u.name)}</span>
      <span class="lb-strip-score">${u.score.toLocaleString("id-ID")}</span>
    `;
    stripEl.appendChild(d);
  });
}
function renderLeaderboards() {
  document.querySelectorAll(".lb-tab").forEach((b) => b.classList.toggle("active", b.dataset.range === lbRange));
  renderPodiumAndStrip($("lbPodiumWatch"), $("lbStripWatch"), getRankedList(LS_WATCH, lbRange), "Belum ada penonton tercatat.");
  renderPodiumAndStrip($("lbPodiumDonor"), $("lbStripDonor"), getRankedList(LS_DONOR, lbRange), "Belum ada donatur.");
  updateLeaderboardSlide();
}
function goLeaderboardSlide(idx) {
  if (isAppLockedByUpdate) return;
  lbSlide = Math.max(0, Math.min(1, idx));
  updateLeaderboardSlide();
}
function updateLeaderboardSlide() {
  const track = $("lbTrack");
  if (track) track.style.transform = `translateX(-${lbSlide * 50}%)`;
  document.querySelectorAll("#lbDots .lb-dot").forEach((d, i) => d.classList.toggle("active", i === lbSlide));
  const title = $("lbTitle");
  if (title) title.innerHTML = (lbSlide === 0 ? "Top Nonton Terlama" : "Top Donatur") + " <span>›</span>";
}
window.goLeaderboardSlide = goLeaderboardSlide;
function bindLeaderboardSwipe() {
  const vp = $("lbViewport"); if (!vp) return;
  let sx = 0, dx = 0, dragging = false;
  vp.addEventListener("touchstart", (e) => { sx = e.touches[0].clientX; dx = 0; dragging = true; }, { passive: true });
  vp.addEventListener("touchmove", (e) => { if (!dragging) return; dx = e.touches[0].clientX - sx; }, { passive: true });
  vp.addEventListener("touchend", () => {
    if (!dragging) return; dragging = false;
    if (dx < -40) goLeaderboardSlide(lbSlide + 1);
    else if (dx > 40) goLeaderboardSlide(lbSlide - 1);
  });
}

/* ---------- JADWAL RILIS ---------- */
const DAYS_ID = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"];
const DAYS_SHORT = ["SEN", "SEL", "RAB", "KAM", "JUM", "SAB", "MIN"];
function getCurrentDayIdx() {
  const js = new Date().getDay();
  return js === 0 ? 6 : js - 1;
}
function getDatesForWeek() {
  const now = new Date(), curIdx = getCurrentDayIdx(), dates = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(now);
    d.setDate(now.getDate() + (i - curIdx));
    dates.push({ idx: i, dayFull: DAYS_ID[i], dayShort: DAYS_SHORT[i], date: d.getDate(), isToday: i === curIdx });
  }
  return dates;
}
function isDonghua(it) {
  if (!it) return false;
  const t = String((it.type || it.genre || it.title || "") + " " + (it.category || "")).toLowerCase();
  return t.includes("donghua");
}
function parseReleaseTime(it) {
  const raw = String(it?.time || it?.release_time || it?.schedule_time || it?.aired || "").trim();
  const m = raw.match(/(\d{1,2})[:.](\d{2})/);
  if (!m) return { hh: 12, mm: 0, raw: "12:00 WIB", unknown: true };
  return {
    hh: parseInt(m[1], 10),
    mm: parseInt(m[2], 10),
    raw: String(raw).replace(/^.*?(\d{1,2}[:.]\d{2}).*$/, "$1") + " WIB",
    unknown: false
  };
}
function isAlreadyAiredNow(it, dayName) {
  if (!it) return false;
  const status = String(it.status || it.release_status || "").toLowerCase();
  if (status.includes("sudah") || status.includes("aired") || status.includes("released")) return true;
  if (it.airing === false) return true;
  if (it.already_aired === true) return true;

  const now = new Date();
  const curDayIdx = getCurrentDayIdx();
  const targetDayIdx = DAYS_ID.indexOf(dayName);
  if (targetDayIdx === -1) return false;
  if (targetDayIdx < curDayIdx) return true;
  if (targetDayIdx > curDayIdx) return false;

  const { hh, mm, unknown } = parseReleaseTime(it);
  const nowMins = now.getHours() * 60 + now.getMinutes();
  const relMins = unknown ? 12 * 60 : hh * 60 + mm;
  return nowMins >= relMins;
}
function parseScheduleJSON(json) {
  const result = {};
  DAYS_ID.forEach((d) => (result[d] = []));
  if (!json) return result;
  const d = json.data || json;

  if (Array.isArray(d)) {
    d.forEach((group) => {
      const dayName = String(group.day || group.hari || "").trim();
      let matchDay = DAYS_ID.find((x) => x.toLowerCase() === dayName.toLowerCase() || x.toLowerCase().startsWith(dayName.toLowerCase()));
      if (!matchDay && dayName.toLowerCase() === "random") matchDay = "Minggu";
      const list = group.animeList || group.anime_list || group.list || group.items || group.anime || [];
      if (matchDay && Array.isArray(list)) {
        list.forEach((it) => {
          if (!isDonghua(it)) {
            const sl = extractSlug(it);
            if (sl && scheduleTimeCache[sl]) it.time = scheduleTimeCache[sl].raw;
            result[matchDay].push(it);
          }
        });
      }
    });
  } else if (typeof d === "object") {
    for (const k in d) {
      let dayName = DAYS_ID.find((x) => x.toLowerCase() === String(k).toLowerCase());
      if (!dayName && String(k).toLowerCase() === "random") dayName = "Minggu";
      if (dayName && Array.isArray(d[k])) {
        d[k].forEach((it) => {
          if (!isDonghua(it)) {
            const sl = extractSlug(it);
            if (sl && scheduleTimeCache[sl]) it.time = scheduleTimeCache[sl].raw;
            result[dayName].push(it);
          }
        });
      }
    }
  }
  return result;
}
function getAiredTodaySchedule() {
  if (!scheduleData) return [];
  const todayName = DAYS_ID[getCurrentDayIdx()];
  const list = (scheduleData[todayName] || []).filter((it) => !isDonghua(it));
  return list.filter((it) => isAlreadyAiredNow(it, todayName));
}

async function openSchedulePage() {
  if (isAppLockedByUpdate) return;
  $("homeContent").style.display = "none";
  $("notifPage").classList.remove("show");
  $("bookmarkPage").classList.remove("show");
  $("statsPage").classList.remove("show");
  $("schedulePage").classList.add("show");
  setNav("navSchedule");
  renderScheduleDays();
  if (!scheduleData) {
    $("schedTimeline").innerHTML = '<div class="state-box">⏳ Memuat jadwal rilis...</div>';
    try {
      const j = await API.schedule();
      scheduleData = parseScheduleJSON(j);
      selectedDayIdx = getCurrentDayIdx();
      renderScheduleDays();
      renderScheduleList();
      syncAiredScheduleToHomeAndNotif();
    } catch (e) {
      $("schedTimeline").innerHTML = `<div class="state-box">❌ Gagal memuat jadwal.<br><small>${esc(e.message)}</small><br><br><button class="btn primary" style="max-width:160px;margin:auto" onclick="retrySchedule()">Coba Lagi</button></div>`;
    }
  } else {
    if (selectedDayIdx < 0) selectedDayIdx = getCurrentDayIdx();
    renderScheduleDays();
    renderScheduleList();
  }
}
window.openSchedulePage = openSchedulePage;
window.retrySchedule = function () { scheduleData = null; openSchedulePage(); };
window.forceRefreshSchedule = async function () {
  if (isAppLockedByUpdate) return;
  try {
    toast("Memuat ulang jadwal...");
    const j = await API.schedule();
    scheduleData = parseScheduleJSON(j);
    setLastFetch(Date.now());
    renderScheduleDays();
    renderScheduleList();
    syncAiredScheduleToHomeAndNotif();
    toast("Jadwal diperbarui ✅");
  } catch (e) { toast("Gagal: " + e.message); }
};
function closeSchedulePage() {
  $("schedulePage").classList.remove("show");
  $("homeContent").style.display = "block";
  setNav("navHome");
}
window.closeSchedulePage = closeSchedulePage;

function renderScheduleDays() {
  const box = $("schedDays"); if (!box) return;
  if (selectedDayIdx < 0) selectedDayIdx = getCurrentDayIdx();
  const dates = getDatesForWeek();
  box.innerHTML = "";
  dates.forEach((d) => {
    const rawList = scheduleData ? (scheduleData[d.dayFull] || []).filter((it) => !isDonghua(it)) : [];
    const list = d.isToday ? rawList.filter((it) => !isAlreadyAiredNow(it, d.dayFull)) : rawList;
    const div = document.createElement("div");
    div.className = "day-card" + (d.idx === selectedDayIdx ? " active" : "");
    div.innerHTML = `
      <div class="dc-day">${esc(d.dayShort)}</div>
      <div class="dc-date">${d.date}</div>
      ${d.isToday ? '<span class="dc-tag">HARI INI</span>' : `<span class="dc-count">${list.length} rilis</span>`}
    `;
    div.onclick = () => { selectedDayIdx = d.idx; renderScheduleDays(); renderScheduleList(); };
    box.appendChild(div);
  });
}

function renderScheduleList() {
  const box = $("schedTimeline"); if (!box) return;
  if (!scheduleData) { box.innerHTML = '<div class="state-box">⏳ Memuat...</div>'; return; }
  const dayIdx = Math.max(0, selectedDayIdx);
  const dayName = DAYS_ID[dayIdx] || DAYS_ID[getCurrentDayIdx()];
  const isToday = dayIdx === getCurrentDayIdx();

  let list = (scheduleData[dayName] || []).slice().filter((it) => !isDonghua(it));
  if (isToday) { list = list.filter((it) => !isAlreadyAiredNow(it, dayName)); }
  if (selectedFilter === "Sudah Rilis") { list = list.filter((it) => isAlreadyAiredNow(it, dayName)); }

  if (!list.length) {
    box.innerHTML = `<div class="state-box">${isToday ? "✅ Semua jadwal hari ini sudah tayang." : `😕 Belum ada jadwal untuk hari ${esc(dayName)}.`}</div>`;
    return;
  }

  box.innerHTML = "";
  list.forEach((it) => {
    const poster = getPoster(it);
    const title = cleanSeries(it.title || it.name || "Anime");
    const slug = extractSlug(it);
    const epNum = it.episode || it.eps || it.current_episode || "";
    const timeInfo = parseReleaseTime(it);
    const timeStr = timeInfo.raw;
    const score = it.score || it.rating || "";
    const aired = isAlreadyAiredNow(it, dayName);

    const row = document.createElement("div");
    row.className = "sched-row";
    row.innerHTML = `
      <div class="sched-time">${esc(timeStr)}</div>
      <div class="sched-dot-col"><div class="sched-dot"></div><div class="sched-line"></div></div>
      <div class="sched-card">
        <div class="sched-poster">
          ${imgTag(poster, title)}
          <span class="sched-type-tag">ANIME</span>
          ${epNum ? `<span class="sched-ep-tag">Ep ${esc(String(epNum))}</span>` : ""}
        </div>
        <div class="sched-info">
          <span class="sched-status-pill ${aired ? "done" : "air"}">${aired ? "Sudah Rilis" : "Belum Rilis"}</span>
          <div class="sched-title">${esc(title)}</div>
          <div class="sched-badges">
            ${score ? `<span class="sched-badge">★ ${Number(score).toFixed(2)}</span>` : ""}
            <span class="sched-badge time">🕒 ${esc(timeStr)}</span>
          </div>
        </div>
      </div>
    `;
    row.querySelector(".sched-card").onclick = () => {
      if (isAppLockedByUpdate) return;
      if (!aired) {
        showInfoModal("Belum Rilis", `"${title}" belum rilis. Jadwal: ${dayName} pukul ${timeStr}.`);
        return;
      }
      toast("✅ Video sudah masuk beranda");
      if (slug) { closeSchedulePage(); openDetail(slug); }
      else toast("Slug tidak ditemukan");
    };
    box.appendChild(row);
  });
}

function syncAiredScheduleToHomeAndNotif() {
  if (!scheduleData) return;
  const airedToday = getAiredTodaySchedule();
  if (!airedToday.length) return;

  const seenSlugs = new Set(latestCache.map((x) => extractSlug(x) || x.title));
  const notified = getNotifiedToday();
  let changed = false, notifiedNew = 0;

  airedToday.forEach((it) => {
    const slug = extractSlug(it) || cleanSeries(it.title);
    if (!slug) return;
    if (!seenSlugs.has(slug)) {
      seenSlugs.add(slug);
      latestCache.unshift(Object.assign({}, it, { _ts: Date.now() }));
      changed = true;
    }
    if (!notified[slug]) {
      notified[slug] = true;
      notifiedNew++;
      const title = "Rilis Baru: " + cleanSeries(it.title || it.name || "Anime");
      sendSystemNotif(title, "Episode terbaru sudah tersedia di AnimHyu!", "rilis_" + slug);
      toast("🔔 " + title);
    }
  });

  if (changed) { renderGrid(latestCache); updateBadge(); }
  if (notifiedNew > 0) saveNotifiedToday(notified);
}

/* ---------- HALAMAN NOTIFIKASI ---------- */
function openNotifPage() {
  if (isAppLockedByUpdate) return;
  $("homeContent").style.display = "none";
  $("schedulePage").classList.remove("show");
  $("bookmarkPage").classList.remove("show");
  $("statsPage").classList.remove("show");
  $("notifPage").classList.add("show");
  setNav("navNotif");
  renderNotifPage();
}
window.openNotifPage = openNotifPage;
function closeNotifPage() {
  $("notifPage").classList.remove("show");
  $("homeContent").style.display = "block";
  setNav("navHome");
}
window.closeNotifPage = closeNotifPage;
function clearAllNotifs() {
  $("notifBody").innerHTML = '<div class="state-box">Belum ada notifikasi.</div>';
  const b = $("topNotifBadge"); if (b) b.textContent = "0";
  toast("Notifikasi dibersihkan");
}
window.clearAllNotifs = clearAllNotifs;

function renderNotifPage() {
  const body = $("notifBody"); if (!body) return;
  const items = [], seen = {};

  items.unshift({
    key: "wahyu_info", group: "Info Terbaru", icon: "📢", label: "Saluran Wahyu",
    time: "Baru saja",
    text: `Info terbaru seputar Anime & update server masuk ke <b>Saluran Wahyu</b> (Telegram). Ketuk untuk bergabung!`,
    ts: Date.now(), isChannel: true
  });

  const aired = getAiredTodaySchedule();
  aired.forEach((it) => {
    const slug = extractSlug(it) || cleanSeries(it.title);
    const key = "aired_" + slug;
    if (seen[key]) return; seen[key] = true;
    const title = cleanSeries(it.title || it.name);
    const ep = it.episode || it.eps || "";
    items.push({
      key, group: "Hari Ini", icon: "🔔", label: "Notifikasi Rilis",
      time: parseReleaseTime(it).raw,
      text: `<b>${esc(title)}</b> ${ep ? `Episode ${esc(String(ep))}` : ""} sudah rilis sesuai jadwal!`,
      ts: Date.now() - Math.floor(Math.random() * 3600000), slug
    });
  });

  latestCache.slice(0, 20).forEach((it, idx) => {
    const slug = extractSlug(it) || cleanSeries(it.title);
    if (!slug || seen[slug]) return; seen[slug] = true;
    const title = cleanSeries(it.title || it.name);
    const ep = it.episode || it.eps || "";
    items.push({
      key: "latest_" + slug, group: "Episode Terbaru", icon: "📺", label: "AnimHyu",
      time: it.release_time || timeAgo(it.date || ""),
      text: `<b>${esc(title)}</b> ${ep ? `Episode ${esc(String(ep))}` : ""} tersedia di AnimHyu!`,
      ts: Date.now() - (idx + 1) * 60000, slug
    });
  });

  if (!items.length) { body.innerHTML = '<div class="state-box">Belum ada notifikasi.</div>'; return; }
  if ($("notifCntAll")) $("notifCntAll").textContent = items.length;
  if ($("topNotifBadge")) $("topNotifBadge").textContent = items.length > 99 ? "99+" : items.length;

  let html = "";
  const groups = {};
  items.forEach((it) => { if (!groups[it.group]) groups[it.group] = []; groups[it.group].push(it); });

  for (const g in groups) {
    html += `<div class="notif-group-title">${esc(g)}</div>`;
    groups[g].forEach((it) => {
      const tm = new Date(it.ts || Date.now());
      const hm = tm.getHours().toString().padStart(2, "0") + ":" + tm.getMinutes().toString().padStart(2, "0");
      html += `
        <div class="notif-real-item" onclick="onNotifClick('${esc(it.slug || "")}',${it.isChannel ? "true" : "false"})">
          <div class="nri-icon">${it.icon}</div>
          <div class="nri-main">
            <div class="nri-meta">
              <span>${esc(it.label)}</span>
              <span>${esc(it.time || hm)}<span class="nri-dot"></span></span>
            </div>
            <div class="nri-text">${it.text}</div>
          </div>
        </div>
      `;
    });
  }
  html += `<div class="notif-mark-all-wrap"><button class="notif-mark-all" onclick="markAllNotifRead()">✓ Tandai Semua Dibaca</button></div>`;
  body.innerHTML = html;
}
function onNotifClick(slug, isChannel) {
  if (isAppLockedByUpdate) return;
  if (isChannel) { openTelegram(); return; }
  if (slug) { closeNotifPage(); openDetail(slug); }
}
window.onNotifClick = onNotifClick;
function markAllNotifRead() {
  const b = $("topNotifBadge"); if (b) b.textContent = "0";
  if ($("notifCntAll")) $("notifCntAll").textContent = "0";
  toast("Semua notifikasi ditandai dibaca");
}
window.markAllNotifRead = markAllNotifRead;

/* ---------- STREAM & RESOLVE (FIX MEGA) ---------- */
function extractStreams(ep) {
  const out = [], seen = {};
  const push = (name, url, serverId, href, kind) => {
    if (!url && !serverId && !href) return;
    const key = (serverId || href || "") + "|" + (url || "");
    if (seen[key]) return; seen[key] = true;
    out.push({ key, server: name || "Mega", serverId: serverId || "", href: href || "", url: url || "", kind: kind || "" });
  };
  const megaList = [], directList = [];
  (function findNodes(node, depth) {
    depth = depth || 0; if (!node || depth > 7) return;
    if (Array.isArray(node)) { node.forEach((it) => findNodes(it, depth + 1)); return; }
    if (typeof node === "string") {
      let s = node.trim();
      try { if (/%2F|%3A/i.test(s) && !/^https?:\/\//i.test(s)) s = decodeURIComponent(s); } catch (e) {}
      if (/\.m3u8(\?|$)|\.mp4(\?|$)/i.test(s)) directList.push({ server: "Direct", url: s, kind: "direct" });
      else if (/mega\.nz\//i.test(s)) megaList.push({ server: "Mega", url: s, kind: "mega" });
      return;
    }
    if (typeof node === "object") {
      const nm = String(node.title || node.name || node.provider || node.server || "").toLowerCase().trim();
      const sid = node.serverId || node.server_id || node.id || "";
      const href = node.href || node.url || node.link || "";
      const rawUrl = node.embedUrl || node.embed_url || node.stream_url || node.url || node.iframe || node.src || node.link || "";
      if (/\.m3u8(\?|$)|\.mp4(\?|$)/i.test(rawUrl)) directList.push({ server: "Direct", url: rawUrl, kind: "direct" });
      if (/mega\.nz\//i.test(rawUrl)) megaList.push({ server: "Mega", serverId: sid, href, url: rawUrl, kind: "mega" });
      if (nm === "mega" || nm.includes("mega")) {
        if (sid || href || rawUrl) megaList.push({ server: "Mega", serverId: sid, href, url: rawUrl, kind: "mega" });
      }
      for (const k in node) if (node[k] && typeof node[k] === "object") findNodes(node[k], depth + 1);
    }
  })(ep, 0);
  directList.forEach((d) => push(d.server, d.url, "", "", "direct"));
  megaList.forEach((m) => push(m.server, m.url, m.serverId, m.href, "mega"));
  return out;
}

function toMegaEmbed(u) {
  u = String(u || "").trim(); if (!u) return "";
  try { if (/%2F|%3A/i.test(u) && !/^https?:\/\//i.test(u)) u = decodeURIComponent(u); } catch (e) {}
  try {
    if (!/^https?:\/\//i.test(u) && /^[A-Za-z0-9+/=]+$/.test(u)) {
      const dec = atob(u);
      if (/^https?:\/\//i.test(dec)) u = dec;
    }
  } catch (e) {}
  let m = u.match(/mega\.nz\/(?:file|embed)\/([A-Za-z0-9_-]+)(?:[#!]([A-Za-z0-9_-]+))?/i);
  if (m) return "https://mega.nz/embed/" + m[1] + (m[2] ? "#" + m[2] : "");
  m = u.match(/mega\.nz\/#!([A-Za-z0-9_-]+)(?:!([A-Za-z0-9_-]+))?/i);
  if (m) return "https://mega.nz/embed/" + m[1] + (m[2] ? "#" + m[2] : "");
  if (/^https?:\/\/(?:www\.)?mega\.nz\//i.test(u)) return u.replace(/\/file\//i, "/embed/");
  return u;
}
function isMegaEmbedUrl(u) { return /mega\.nz\/embed\//i.test(u) || /m\.mega\.nz\//i.test(u); }
function isDirectUrl(u) { return /\.m3u8(\?|$)|\.mp4(\?|$)/i.test(String(u || "")); }

function filterStreams(list) {
  const mega = list.filter((s) => {
    const nm = String(s.server || "").toLowerCase();
    return (nm.includes("mega") || /mega\.nz/i.test(s.url || "")) && s.kind !== "direct";
  });
  let out = mega;
  if (!out.length) out = list.filter((s) => s.kind === "direct" || isDirectUrl(s.url));
  if (!out.length) out = list;

  const uniq = [], seen = {};
  out.forEach((s) => {
    const k = (s.serverId || s.href || "") + "|" + (s.url || "");
    if (!k || seen[k]) return; seen[k] = true; uniq.push(s);
  });
  return uniq.slice(0, 3);
}

async function resolveServerUrl(s) {
  const sid = s.serverId || extractSlug(s.href);
  if (!sid) return "";
  if (serverCache[sid]) return serverCache[sid];
  try {
    const j = await apiGet("/server/" + encodeURIComponent(sid));
    let foundDirect = "", foundMega = "";
    (function walk(o, d) {
      if (!o || d > 8 || (foundDirect && foundMega)) return;
      if (typeof o === "string") {
        let str = o.trim();
        try { if (/%2F|%3A/i.test(str) && !/^https?:\/\//i.test(str)) str = decodeURIComponent(str); } catch (e) {}
        if (/\.m3u8(\?|$)|\.mp4(\?|$)/i.test(str) && !foundDirect) { foundDirect = str; return; }
        if (/https?:\/\/(?:www\.|m\.)?mega\.nz\/(?:file|embed|#!)/i.test(str) && !foundMega) { foundMega = str; return; }
      } else if (Array.isArray(o)) {
        o.forEach((x) => walk(x, d + 1));
      } else if (typeof o === "object") {
        for (const k of ["url", "embed", "iframe", "src", "stream_url", "link", "embed_url", "file", "embedUrl"]) {
          const v = o[k];
          if (typeof v === "string") {
            if (/\.m3u8(\?|$)|\.mp4(\?|$)/i.test(v) && !foundDirect) { foundDirect = v; return; }
            if (/https?:\/\/(?:www\.|m\.)?mega\.nz\//i.test(v) && !foundMega) { foundMega = v; return; }
          }
        }
        for (const k in o) walk(o[k], d + 1);
      }
    })(j, 0);
    let result = foundDirect || toMegaEmbed(foundMega);
    if (!result) {
      (function fb(o, d) {
        if (!o || d > 8 || result) return;
        if (typeof o === "string" && /^https?:\/\//i.test(o) && !isImg(o)) { result = o; return; }
        if (Array.isArray(o)) o.forEach((x) => fb(x, d + 1));
        else if (typeof o === "object") for (const k in o) fb(o[k], d + 1);
      })(j, 0);
    }
    if (result && !isDirectUrl(result)) result = toMegaEmbed(result);
    serverCache[sid] = result;
    return result;
  } catch (e) {
    serverCache[sid] = "";
    return "";
  }
}

function resetFail() { failedServers = {}; }
function activeServer() { return currentStreams[activeIdx] || currentStreams[0]; }

function renderServers() {
  const row = $("serverRow"); if (!row) return; row.innerHTML = "";
  currentStreams.forEach((s, i) => {
    const failed = !!failedServers[s.key];
    let label = s.server || "Server " + (i + 1);
    if (s.kind === "direct" || isDirectUrl(s.url)) label = "Direct " + label.replace(/^Direct\s*/i, "");
    else if (/mega/i.test(label)) label = "Mega Embed";
    const b = document.createElement("button");
    b.className = "server-btn" + (i === activeIdx ? " active" : "") + (failed ? " failed" : "");
    b.textContent = (failed ? "❌ " : "") + label;
    b.onclick = () => {
      if (isAppLockedByUpdate) return;
      delete failedServers[s.key]; activeIdx = i; renderServers(); resolveAndPlay(s);
    };
    row.appendChild(b);
  });
}

function markFail(reason) {
  const s = activeServer(); if (s) failedServers[s.key] = true;
  renderServers();
  let nx = -1;
  for (let i = 0; i < currentStreams.length; i++) {
    if (!failedServers[currentStreams[i].key]) { nx = i; break; }
  }
  if (nx !== -1) {
    activeIdx = nx; renderServers();
    toast("⚠️ " + (reason || "Server gagal") + " — coba " + (currentStreams[nx].server || "server lain"));
    resolveAndPlay(currentStreams[nx]);
    return;
  }
  allFailed(reason);
}
function allFailed(reason) {
  stopVideo();
  $("videoEl").style.display = "none";
  $("iframeEl").style.display = "none";
  setLoading(`⚠️ <b>Semua server gagal dimuat</b><br><small>${esc(reason || "Coba lagi")}</small><br><br>
    <button class="btn primary" style="max-width:180px;margin:30px auto 0" onclick="retryMega()">🔄 Coba Ulang</button>`);
}
window.retryMega = function () {
  if (isAppLockedByUpdate) return;
  resetFail();
  if (currentStreams.length) { activeIdx = 0; renderServers(); resolveAndPlay(currentStreams[0]); }
};

async function resolveAndPlay(s) {
  if (!s) return;
  if (s.url) return playStreamSmart(s.url, s);
  if (s.serverId || s.href) {
    setLoading("⏳ Mengambil link stream...");
    const u = await resolveServerUrl(s);
    if (u) { s.url = u; return playStreamSmart(u, s); }
  }
  markFail("Gagal ambil link stream");
}

function playStreamSmart(url, s) {
  let u = String(url || "").trim();
  if (!u) { markFail("URL kosong"); return; }
  if (isDirectUrl(u)) {
    currentStreamMode = "direct";
    playVideo(u, /\.m3u8(\?|$)/i.test(u));
    return;
  }
  u = toMegaEmbed(u);
  if (isMegaEmbedUrl(u) || /^https?:\/\//i.test(u)) {
    currentStreamMode = "iframe";
    playIframe(u, u, "Mega Embed");
    return;
  }
  markFail("Link stream tidak valid");
}

function playVideo(url, isHls) {
  const v = $("videoEl"), f = $("iframeEl"), l = $("videoLoading");
  f.style.display = "none"; f.src = "about:blank";
  v.style.display = "block";
  l.classList.remove("hide"); l.innerHTML = "⏳ Memuat video direct...";
  if (hlsInst) { hlsInst.destroy(); hlsInst = null; }
  let loaded = false;
  function ok() { loaded = true; l.classList.add("hide"); v.play().catch(() => {}); }
  function fail() { if (!loaded) markFail("Video direct gagal dimuat"); }
  if (isHls && window.Hls && Hls.isSupported()) {
    hlsInst = new Hls({ maxBufferLength: 30 });
    hlsInst.loadSource(url);
    hlsInst.attachMedia(v);
    hlsInst.on(Hls.Events.MANIFEST_PARSED, ok);
    hlsInst.on(Hls.Events.ERROR, (_, data) => { if (data && data.fatal) fail(); });
  } else {
    v.src = url;
    v.onloadedmetadata = ok;
    v.onerror = fail;
  }
}

function playIframe(embed, orig, name) {
  const v = $("videoEl"), f = $("iframeEl"), l = $("videoLoading");
  stopVideo();
  v.style.display = "none"; f.style.display = "block";
  l.classList.remove("hide"); l.innerHTML = "⏳ Memuat " + esc(name || "Mega") + "...";
  let loaded = false;
  f.setAttribute("allow", "autoplay; fullscreen; encrypted-media; picture-in-picture");
  f.setAttribute("allowfullscreen", "true");
  f.setAttribute("referrerpolicy", "no-referrer-when-downgrade");
  f.onload = () => { loaded = true; l.classList.add("hide"); };
  f.onerror = () => { setTimeout(() => { if (!loaded) markFail("Mega gagal dimuat"); }, 1500); };
  f.src = embed;
  clearTimeout(window._wd);
  window._wd = setTimeout(() => {
    if (!loaded && f.style.display !== "none") {
      l.classList.remove("hide");
      l.innerHTML = `⏳ Embed lambat...<br><small>Mencoba server lain...</small>`;
      markFail("Embed lambat");
    }
  }, 10000);
}

function stopVideo() {
  const v = $("videoEl"), f = $("iframeEl");
  clearTimeout(window._wd);
  if (hlsInst) { hlsInst.destroy(); hlsInst = null; }
  if (v) { v.pause(); v.removeAttribute("src"); v.load(); }
  if (f) { f.onload = null; f.onerror = null; f.src = "about:blank"; }
}

/* ---------- MODE 16:9 ---------- */
function toggleRotate169() {
  if (isAppLockedByUpdate) return;
  is169Mode = !is169Mode;
  document.body.classList.toggle("landscape-169", is169Mode);
  const btn = $("expandIconBtn");
  if (btn) btn.classList.toggle("active", is169Mode);
  const wrap = $("videoWrap");

  if (is169Mode) {
    try {
      if (wrap && wrap.requestFullscreen) wrap.requestFullscreen().catch(() => {});
      else if (wrap && wrap.webkitRequestFullscreen) wrap.webkitRequestFullscreen();
      if (screen.orientation && screen.orientation.lock) screen.orientation.lock("landscape").catch(() => {});
      else if (screen.lockOrientation) screen.lockOrientation("landscape");
    } catch (e) {}
  } else {
    try {
      if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
      else if (document.webkitFullscreenElement && document.webkitExitFullscreen) document.webkitExitFullscreen();
      if (screen.orientation && screen.orientation.unlock) screen.orientation.unlock();
      else if (screen.unlockOrientation) screen.unlockOrientation();
    } catch (e) {}
  }
}
window.toggleRotate169 = toggleRotate169;

document.addEventListener("fullscreenchange", () => {
  if (!document.fullscreenElement && is169Mode) {
    is169Mode = false;
    document.body.classList.remove("landscape-169");
    const btn = $("expandIconBtn");
    if (btn) btn.classList.remove("active");
    try { if (screen.orientation && screen.orientation.unlock) screen.orientation.unlock(); } catch (e) {}
  }
});

/* ---------- MINI PLAYER ---------- */
function resetMiniState() {
  isMiniMode = false; miniPaused = false; frozenIframeSrc = ""; miniVideoTime = 0;
  document.body.classList.remove("mini-mode");
  document.body.classList.remove("landscape-169");
  const pv = $("playerView"), mc = $("miniControls");
  if (pv) {
    pv.classList.remove("dragged");
    pv.style.left = ""; pv.style.top = ""; pv.style.right = ""; pv.style.bottom = "";
    pv.style.width = ""; pv.style.height = "";
  }
  if (mc) {
    mc.classList.remove("dragged");
    mc.style.left = ""; mc.style.top = ""; mc.style.right = ""; mc.style.bottom = "";
    mc.style.width = ""; mc.style.height = "";
  }
  updateMiniPauseIcon(false);
  const ov = $("miniPauseOverlay"); if (ov) ov.style.display = "none";
}
function enterMiniPlayer() {
  if (isAppLockedByUpdate) return;
  if (!currentEpSlug) return;
  const hasVideo = $("videoEl").style.display !== "none" && $("videoEl").src;
  const hasIframe = $("iframeEl").style.display !== "none" && $("iframeEl").src && $("iframeEl").src !== "about:blank";
  if (!hasVideo && !hasIframe) return;
  isMiniMode = true; miniPaused = false;
  updateMiniPauseIcon(false);
  if (is169Mode) toggleRotate169();
  document.body.classList.add("mini-mode");
  $("playerView").classList.add("show");
  $("playerView").classList.remove("dragged");
  $("miniControls").classList.remove("dragged");
  $("miniControls").style.left = ""; $("miniControls").style.top = "";
  $("miniControls").style.right = ""; $("miniControls").style.bottom = "";
}
window.enterMiniPlayer = enterMiniPlayer;

function sendIframePlay(f) {
  if (!f || !f.contentWindow) return;
  try {
    f.contentWindow.postMessage(JSON.stringify({ event: "command", func: "playVideo", args: [] }), "*");
    f.contentWindow.postMessage({ event: "command", func: "playVideo", args: [] }, "*");
    f.contentWindow.postMessage("play", "*");
  } catch (e) {}
}
function restoreFromMini() {
  if (isAppLockedByUpdate) return;
  if (!isMiniMode) return;
  resetMiniState();
  $("playerView").classList.add("show");
  if (currentStreamMode === "direct") {
    const v = $("videoEl");
    if (v && v.style.display !== "none") {
      try { if (miniVideoTime && v.currentTime === 0) v.currentTime = miniVideoTime; } catch (e) {}
      v.play().catch(() => {});
    }
  } else {
    const f = $("iframeEl");
    if (f) {
      if (frozenIframeSrc) { f.src = frozenIframeSrc; frozenIframeSrc = ""; }
      else if (activeServer()?.url) f.src = toMegaEmbed(activeServer().url);
      setTimeout(() => { sendIframePlay(f); }, 350);
    }
  }
}
window.restoreFromMini = restoreFromMini;
function closeMiniPlayer() {
  resetMiniState();
  stopVideo();
  const pv = $("playerView");
  if (pv) { pv.classList.remove("show"); pv.classList.remove("dragged"); }
}
window.closeMiniPlayer = closeMiniPlayer;
function updateMiniPauseIcon(paused) {
  const ic = $("miniPauseIcon"); if (!ic) return;
  ic.innerHTML = paused
    ? '<path d="M8 5v14l11-7z"/>'
    : '<rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/>';
}
function toggleMiniPause() {
  if (isAppLockedByUpdate) return;
  miniPaused = !miniPaused;
  updateMiniPauseIcon(miniPaused);
  const ov = $("miniPauseOverlay"); if (ov) ov.style.display = miniPaused ? "flex" : "none";
  const v = $("videoEl"), f = $("iframeEl");
  if (currentStreamMode === "direct" && v && v.style.display !== "none") {
    if (miniPaused) { miniVideoTime = v.currentTime; v.pause(); }
    else {
      try { if (miniVideoTime && v.currentTime === 0) v.currentTime = miniVideoTime; } catch (e) {}
      v.play().catch(() => {});
    }
    return;
  }
  if (currentStreamMode === "iframe" && f) {
    if (miniPaused) {
      if (f.src && f.src !== "about:blank") { frozenIframeSrc = f.src; f.src = "about:blank"; }
    } else {
      if (frozenIframeSrc) { f.src = frozenIframeSrc; frozenIframeSrc = ""; }
      else if (activeServer()?.url) f.src = toMegaEmbed(activeServer().url);
      setTimeout(() => { sendIframePlay(f); }, 300);
    }
  }
}
window.toggleMiniPause = toggleMiniPause;

function bindMiniDrag() {
  const mini = $("playerView"), ctrl = $("miniControls"), handle = $("miniDragHandle");
  if (!mini || !ctrl || !handle) return;
  let startX = 0, startY = 0, origLeft = 0, origTop = 0, dragging = false, moved = false;

  function beginDrag(pt) {
    if (!isMiniMode || is169Mode || isAppLockedByUpdate) return;
    dragging = true; moved = false;
    startX = pt.clientX; startY = pt.clientY;
    const rect = mini.getBoundingClientRect();
    origLeft = rect.left; origTop = rect.top;
    mini.style.right = "auto"; mini.style.bottom = "auto";
    mini.style.left = origLeft + "px"; mini.style.top = origTop + "px";
    mini.classList.add("dragged");
    ctrl.style.right = "auto"; ctrl.style.bottom = "auto";
    ctrl.style.left = origLeft + "px"; ctrl.style.top = origTop + "px";
    ctrl.classList.add("dragged");
  }
  function moveDrag(pt, e) {
    if (!dragging) return;
    const dx = pt.clientX - startX, dy = pt.clientY - startY;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) moved = true;
    if (!moved) return;
    if (e && e.cancelable) e.preventDefault();
    const nl = Math.max(8, Math.min(window.innerWidth - mini.offsetWidth - 8, origLeft + dx));
    const nt = Math.max(70, Math.min(window.innerHeight - mini.offsetHeight - 100, origTop + dy));
    mini.style.left = nl + "px"; mini.style.top = nt + "px";
    ctrl.style.left = nl + "px"; ctrl.style.top = nt + "px";
  }
  function endDrag() { if (!dragging) return; dragging = false; }

  handle.addEventListener("touchstart", (e) => { e.stopPropagation(); beginDrag(e.touches[0]); }, { passive: true });
  handle.addEventListener("touchmove", (e) => { if (!dragging) return; moveDrag(e.touches[0], e); }, { passive: false });
  handle.addEventListener("touchend", endDrag);
  handle.addEventListener("touchcancel", endDrag);
  handle.addEventListener("mousedown", (e) => { e.stopPropagation(); beginDrag(e); });
  window.addEventListener("mousemove", (e) => { if (dragging) moveDrag(e, e); });
  window.addEventListener("mouseup", endDrag);
}

/* ---------- TOMBOL BACK HP ---------- */
function bindBackButton() {
  try {
    history.pushState({ animhyu: 1 }, "", "");
    window.addEventListener("popstate", () => {
      if (isAppLockedByUpdate) {
        history.pushState({ animhyu: 1 }, "", "");
        const lv = SafeStore.get(UPDATE_LOCK_KEY) || CONFIG.UPDATE_CONFIG.MIN_VERSION;
        showForceUpdateModal(lv, getSavedUpdateInfo());
        return;
      }
      history.pushState({ animhyu: 1 }, "", "");
      if (is169Mode) { toggleRotate169(); return; }
      if ($("playerView").classList.contains("show") && !isMiniMode) {
        if (currentEpSlug) enterMiniPlayer();
        else { stopVideo(); $("playerView").classList.remove("show"); }
        return;
      }
      if (isMiniMode) { restoreFromMini(); return; }
      if ($("notifPage").classList.contains("show")) { closeNotifPage(); return; }
      if ($("schedulePage").classList.contains("show")) { closeSchedulePage(); return; }
      if ($("bookmarkPage").classList.contains("show")) { closeBookmarkPage(); return; }
      if ($("statsPage").classList.contains("show")) { closeStatsPage(); return; }
    });
  } catch (e) {}
}
function ensureMiniClosedForNewVideo() {
  resetMiniState();
  stopVideo();
  const pv = $("playerView");
  if (pv) { pv.classList.remove("dragged"); pv.classList.add("show"); }
}

/* ---------- MOVIE ROW ---------- */
function isMovieItem(it) {
  if (!it) return false;
  const t = String(it.type || it.category || it.title || "").toLowerCase();
  if (/\bmovie\b|\bfilm\b|the movie/i.test(t)) return true;
  const st = String(it.status || "").toLowerCase();
  return st.includes("movie");
}
async function loadMovies() {
  try {
    const res = await Promise.allSettled([API.complete(1), API.complete(2)]);
    const pool = [], seen = {};
    res.forEach((r) => {
      if (r.status !== "fulfilled") return;
      extractList(r.value).forEach((it) => {
        if (!it || isDonghua(it)) return;
        const k = extractSlug(it) || it.title;
        if (!k || seen[k]) return; seen[k] = true;
        pool.push(it);
      });
    });
    let movies = pool.filter(isMovieItem);
    if (movies.length < 4) {
      movies = pool.slice().sort((a, b) => {
        const ra = Number(a.rating || a.score || a.rate || 0);
        const rb = Number(b.rating || b.score || b.rate || 0);
        return rb - ra;
      });
    }
    allMoviesPool = movies;
    const best = movies.slice().sort((a, b) => {
      const ra = Number(a.rating || a.score || a.rate || 0);
      const rb = Number(b.rating || b.score || b.rate || 0);
      return rb - ra;
    }).slice(0, 10);
    const fav = movies.slice(0, 10);

    renderMovieRow($("favRow"), fav, "★");
    renderMovieRow($("bestRow"), best, "★");
    if (fav.length) $("favSection").style.display = "block";
    if (best.length) $("bestSection").style.display = "block";
  } catch (e) {
    $("favSection").style.display = "none";
    $("bestSection").style.display = "none";
  }
}
function renderMovieRow(rowEl, list, badgeChar) {
  if (!rowEl) return;
  rowEl.innerHTML = "";
  if (!list.length) { rowEl.innerHTML = '<div class="state-box">Belum ada data.</div>'; return; }
  list.forEach((it) => {
    const t = cleanSeries(it.title || it.name), p = getPoster(it), s = extractSlug(it);
    const score = Number(it.rating || it.score || it.rate || 0);
    const card = document.createElement("div");
    card.className = "movie-card";
    card.innerHTML = `
      <div class="movie-thumb">${imgTag(p, t)}${score > 0 ? `<div class="movie-score">${badgeChar} ${score.toFixed(2)}</div>` : ""}</div>
      <div class="movie-title">${esc(t)}</div>
    `;
    card.onclick = () => {
      if (isAppLockedByUpdate) return;
      s ? openDetail(s) : toast("Slug tidak ditemukan");
    };
    rowEl.appendChild(card);
  });
}

/* ---------- HOME & SEARCH ---------- */
function getLastFetch() { return parseInt(SafeStore.get(CONFIG.LAST_FETCH_KEY) || "0", 10); }
function setLastFetch(ts) { SafeStore.set(CONFIG.LAST_FETCH_KEY, String(ts)); }

async function loadHome(showToast) {
  if (isAppLockedByUpdate) return;
  if ($("schedulePage").classList.contains("show")) closeSchedulePage();
  if ($("notifPage").classList.contains("show")) closeNotifPage();
  if ($("bookmarkPage").classList.contains("show")) closeBookmarkPage();
  if ($("statsPage").classList.contains("show")) closeStatsPage();
  setNav("navHome");
  if ($("listHeading")) $("listHeading").textContent = "Episode Terbaru";
  $("epGrid").innerHTML = '<div class="state-box">⏳ Memuat episode...</div>';

  try {
    const results = await Promise.allSettled([API.home(), API.ongoing(1)]);
    const latest = [], seen = {};
    const add = (arr) => arr.forEach((it) => {
      if (!it || isDonghua(it)) return;
      const k = extractSlug(it) || it.title;
      if (!k || seen[k]) return; seen[k] = true; latest.push(it);
    });

    if (results[0].status === "fulfilled") {
      const j = results[0].value, d = j.data || j;
      if (Array.isArray(d.latest)) add(d.latest);
      if (Array.isArray(d.ongoing)) add(d.ongoing);
      if (Array.isArray(d.popular)) add(d.popular);
      if (Array.isArray(d.slider)) add(d.slider);
      if (latest.length < 3) add(extractList(j));
    }
    if (results[1].status === "fulfilled") add(extractList(results[1].value));

    const aired = getAiredTodaySchedule();
    aired.forEach((it) => {
      const k = extractSlug(it) || it.title;
      if (!k || seen[k]) return; seen[k] = true; latest.unshift(it);
    });

    if (!latest.length) {
      $("epGrid").innerHTML = '<div class="state-box">😕 Episode tidak ditemukan.</div>';
      return;
    }

    const now = Date.now();
    latestCache = latest.map((it, i) => ({ ...it, _ts: now - i * 1000 }));
    renderGrid(latest);
    renderContinue();
    updateBadge();
    setLastFetch(now);
    if (showToast) toast("✅ " + latest.length + " episode dimuat");
    loadMovies();
  } catch (e) {
    $("epGrid").innerHTML = `<div class="state-box">❌ Gagal memuat.<br><small>${esc(e.message)}</small></div>`;
  }
}

function renderGrid(list) {
  const g = $("epGrid"); g.innerHTML = "";
  if (!list.length) { g.innerHTML = '<div class="state-box">😕 Tidak ada data.</div>'; return; }
  list.forEach((it) => {
    if (isDonghua(it)) return;
    const t = cleanSeries(it.title), p = getPoster(it), s = extractSlug(it);
    const ep = it.episode ? "Ep " + it.episode : (it.eps ? "Ep " + it.eps : "Episode");
    const time = timeAgo(it.release_time || it.date || "");
    const rating = it.rating || it.score || it.rate;
    const card = document.createElement("div");
    card.className = "ep-card";
    card.innerHTML = `
      <div class="ep-thumb">
        ${imgTag(p, t)}
        ${rating ? `<div class="rating-tag">★ ${Number(rating).toFixed(2)}</div>` : ""}
        ${(it.episode || it.eps) ? '<div class="update-tag">Sudah Update!</div>' : ""}
        <div class="ep-meta"><div class="ep-num">${esc(ep)}</div><div class="ep-time">${esc(time)}</div></div>
      </div>
      <div class="ep-title">${esc(t)}</div>
    `;
    card.onclick = () => {
      if (isAppLockedByUpdate) return;
      s ? openDetail(s) : toast("Slug tidak ditemukan");
    };
    g.appendChild(card);
  });
}

async function doSearch() {
  if (isAppLockedByUpdate) return;
  if ($("schedulePage").classList.contains("show")) closeSchedulePage();
  if ($("notifPage").classList.contains("show")) closeNotifPage();
  if ($("bookmarkPage").classList.contains("show")) closeBookmarkPage();
  if ($("statsPage").classList.contains("show")) closeStatsPage();
  setNav("navSearch");
  const q = $("searchInput").value.trim();
  if (!q) { loadHome(false); return; }
  addSearchHistory(q);
  const sh = $("searchHistory"); if (sh) sh.classList.remove("show");
  $("listHeading").textContent = 'Hasil: "' + q + '"';
  $("epGrid").innerHTML = '<div class="state-box">⏳ Mencari...</div>';
  try {
    const j = await API.search(q);
    renderGrid(extractList(j));
  } catch (e) {
    $("epGrid").innerHTML = `<div class="state-box">❌ ${esc(e.message)}</div>`;
  }
}

function focusSearch() {
  if (isAppLockedByUpdate) return;
  if ($("schedulePage").classList.contains("show")) closeSchedulePage();
  if ($("notifPage").classList.contains("show")) closeNotifPage();
  if ($("bookmarkPage").classList.contains("show")) closeBookmarkPage();
  if ($("statsPage").classList.contains("show")) closeStatsPage();
  setNav("navSearch");
  $("searchBar").classList.add("show");
  $("searchInput").focus();
  scrollTo({ top: 0, behavior: "smooth" });
}

/* ---------- DETAIL & EPISODE ---------- */
async function openDetail(slug) {
  if (isAppLockedByUpdate) return;
  if (!slug || /^(episode|anime)$/i.test(slug)) { toast("Slug invalid"); return; }
  ensureMiniClosedForNewVideo();
  $("playerView").classList.add("show"); setLoading("⏳ Memuat detail...");
  $("epList").innerHTML = ""; $("serverRow").innerHTML = "";
  try {
    const j = await API.detail(slug);
    let d = j.data || {};

    if (!d.episodeList && !d.episode_list && !d.episodes) {
      const animeId = d.animeId || d.anime_id || "";
      if (animeId && animeId !== slug) {
        try {
          const aj = await API.detail(animeId);
          const ad = aj.data || aj;
          if (ad.episodeList || ad.episode_list || ad.episodes) d = ad;
        } catch (e) {}
      }
    }

    let rawEps = d.episodeList || d.episode_list || d.episodes || [];
    if (!rawEps.length) {
      const f = extractList(d);
      if (f.length && f[0].slug) rawEps = f;
    }
    currentAnime = {
      slug: d.animeId || d.slug || slug,
      title: d.title || "Anime",
      poster: getPoster(d),
      desc: extractText(d.synopsis) || extractText(d.description) || "Tidak ada deskripsi.",
      episodes: rawEps.map((e, i) => ({
        episode: Number(e.eps || e.episode || e.number || (rawEps.length - i)),
        slug: extractSlug(e)
      })).filter((e) => e.slug).sort((a, b) => a.episode - b.episode)
    };
    updateInfo(); renderEps("");
    if (!currentAnime.episodes.length) { setLoading("😕 Episode tidak ada."); return; }
    const hist = getHist().find((h) => h.series === currentAnime.slug);
    let start = currentAnime.episodes[currentAnime.episodes.length - 1].slug;
    if (hist && currentAnime.episodes.find((e) => e.slug === hist.ep)) start = hist.ep;
    playEp(start);
  } catch (e) {
    setLoading("❌ " + esc(e.message));
  }
}

async function playEp(slug) {
  if (isAppLockedByUpdate) return;
  if (!slug || /^(episode|anime)$/i.test(slug)) { setLoading("❌ Slug invalid"); return; }
  ensureMiniClosedForNewVideo();
  currentEpSlug = slug; resetFail(); renderEps(slug); setLoading("⏳ Memuat stream...");
  try {
    const j = await API.episode(slug);
    const ep = j.data || {};
    const t = cleanTitle(ep.title) || ("Episode " + slug);
    $("playerHeaderTitle").textContent = (currentAnime ? currentAnime.title : "") + " — " + t;
    currentStreams = filterStreams(extractStreams(ep));
    activeIdx = 0; renderServers();
    if (!currentStreams.length) { setLoading("❌ Stream tidak ditemukan di episode ini."); return; }
    resolveAndPlay(currentStreams[0]);
    const epObj = currentAnime?.episodes?.find((e) => e.slug === slug);
    saveHist(currentAnime, slug, epObj ? "Ep " + epObj.episode : t);
    addWatchPoint();
    recordStat("episode");
    updateNav();
    updateBookmarkUI();
    updateProgressUI();
    setTimeout(() => restoreWatchProgress(slug), 1500);
  } catch (e) {
    setLoading("❌ " + esc(e.message));
  }
}

function updateInfo() {
  if (!currentAnime) return;
  $("playerTitle").textContent = currentAnime.title;
  $("playerDesc").textContent = currentAnime.desc;
}
function renderEps(active) {
  const l = $("epList"); l.innerHTML = "";
  if (!currentAnime?.episodes) return;
  currentAnime.episodes.forEach((e) => {
    const b = document.createElement("button");
    b.className = "ep-btn" + (e.slug === active ? " current" : "");
    b.textContent = "Ep " + e.episode;
    b.onclick = () => playEp(e.slug);
    l.appendChild(b);
  });
  if (active) {
    updateBookmarkUI();
    updateProgressUI();
  }
}
function updateNav() {
  let idx = -1;
  if (currentAnime?.episodes) idx = currentAnime.episodes.findIndex((e) => e.slug === currentEpSlug);
  $("prevEpBtn").disabled = idx <= 0;
  $("nextEpBtn").disabled = idx < 0 || idx >= currentAnime.episodes.length - 1;
}

/* ---------- HISTORY ---------- */
function getHist() { try { return JSON.parse(SafeStore.get(CONFIG.HIST) || "[]"); } catch (e) { return []; } }
function saveHist(a, ep, label) {
  if (!a) return;
  const h = getHist().filter((x) => x.series !== a.slug);
  h.unshift({ series: a.slug, title: a.title, poster: a.poster, ep, label, ts: Date.now() });
  SafeStore.set(CONFIG.HIST, JSON.stringify(h.slice(0, 10)));
  renderContinue();
}
function renderContinue() {
  const sec = $("continueSection"), row = $("continueRow");
  const h = getHist();
  if (!h.length) { sec.style.display = "none"; return; }
  sec.style.display = "block"; row.innerHTML = "";
  h.forEach((x) => {
    const c = document.createElement("div"); c.className = "continue-card";
    c.innerHTML = `${imgTag(x.poster, x.title)}<div class="play-circle">▶</div>
      <div class="overlay"><span class="badge">Lanjutkan</span>
      <div><div class="ep-label">${esc(x.label)}</div><div class="sub-label">${esc(x.title)}</div></div></div>`;
    c.onclick = () => openEpDirect(x.ep, x.title);
    row.appendChild(c);
  });
}
function clearHistory() {
  if (isAppLockedByUpdate) return;
  SafeStore.remove(CONFIG.HIST); renderContinue(); toast("Riwayat dihapus");
}
window.clearHistory = clearHistory;

async function openEpDirect(slug, title) {
  if (isAppLockedByUpdate) return;
  ensureMiniClosedForNewVideo();
  $("playerView").classList.add("show"); setLoading("⏳ Memuat stream...");
  try {
    const j = await API.episode(slug);
    const ep = j.data || {};
    const allSlug = ep.animeId || extractSlug(ep.navigation?.all_slug) || "";
    let det = null;
    if (allSlug) { try { det = (await API.detail(allSlug)).data; } catch (e) {} }
    currentAnime = {
      slug: allSlug || det?.animeId || "",
      title: det?.title || cleanSeries(title || ep.title),
      poster: getPoster(det) || "",
      desc: extractText(det?.synopsis) || "",
      episodes: (det?.episodeList || []).map((e, i) => ({ episode: Number(e.eps || i + 1), slug: extractSlug(e) })).filter((e) => e.slug).sort((a, b) => a.episode - b.episode)
    };
    updateInfo(); renderEps(slug);
    currentEpSlug = slug; resetFail();
    currentStreams = filterStreams(extractStreams(ep));
    activeIdx = 0; renderServers();
    if (currentStreams.length) resolveAndPlay(currentStreams[0]);
    else setLoading("❌ Stream tidak ditemukan");
    addWatchPoint();
    recordStat("episode");
    updateNav();
    updateBookmarkUI();
    updateProgressUI();
    setTimeout(() => restoreWatchProgress(slug), 1500);
  } catch (e) {
    setLoading("❌ " + esc(e.message));
  }
}

/* ---------- BADGE & PROFILE ---------- */
function updateBadge() {
  const count = Math.min(latestCache.length, 20);
  const b = $("topNotifBadge");
  if (b) b.textContent = count > 99 ? "99+" : count;
}
function openProfileModal() { if (isAppLockedByUpdate) return; $("profileModal").classList.add("show"); }
function closeProfileModal() { $("profileModal").classList.remove("show"); }
function openTelegram() {
  try {
    const url = sanitizeExternalUrl(CONFIG.TG);
    if (url) window.open(url, "_blank");
    toast("Membuka Saluran Wahyu...");
  } catch (e) { toast("Gagal"); }
}
window.openTelegram = openTelegram;
function scrollToLeaderboard() { if (isAppLockedByUpdate) return; $("leaderboardSection").scrollIntoView({ behavior: "smooth", block: "start" }); }

function setNav(id) { ["navHome", "navSchedule", "navSearch", "navNotif"].forEach((x) => $(x)?.classList.toggle("active", x === id)); }
function goHome() {
  if (isAppLockedByUpdate) return;
  if ($("schedulePage").classList.contains("show")) closeSchedulePage();
  if ($("notifPage").classList.contains("show")) closeNotifPage();
  if ($("bookmarkPage").classList.contains("show")) closeBookmarkPage();
  if ($("statsPage").classList.contains("show")) closeStatsPage();
  $("searchInput").value = ""; $("searchBar").classList.remove("show");
  loadHome(false); scrollTo({ top: 0, behavior: "smooth" });
}

/* ---------- POLLING HEMAT 12 JAM ---------- */
async function pollRealtime() {
  if (isAppLockedByUpdate) return;
  const now = Date.now();

  if (scheduleData) {
    syncAiredScheduleToHomeAndNotif();
    if ($("schedulePage").classList.contains("show")) {
      renderScheduleDays();
      renderScheduleList();
    }
  }

  if (now - getLastFetch() < CONFIG.POLL_INTERVAL) return;

  try {
    const [sched, ong, comp] = await Promise.allSettled([
      API.schedule(), API.ongoing(1), API.complete(1)
    ]);

    if (sched.status === "fulfilled") {
      scheduleData = parseScheduleJSON(sched.value);
    }

    let fresh = [];
    if (ong.status === "fulfilled") fresh = fresh.concat(extractList(ong.value));
    if (comp.status === "fulfilled") fresh = fresh.concat(extractList(comp.value));
    fresh = fresh.filter((it) => !isDonghua(it));

    const seen = new Set(latestCache.map((x) => extractSlug(x) || x.title));
    let added = 0;
    fresh.forEach((it) => {
      const k = extractSlug(it) || it.title;
      if (!k || seen.has(k)) return;
      seen.add(k);
      latestCache.unshift(Object.assign({}, it, { _ts: Date.now() }));
      added++;
    });

    if (added > 0) { renderGrid(latestCache); updateBadge(); }
    setLastFetch(now);
    syncAiredScheduleToHomeAndNotif();
  } catch (e) {}
}

function startRealtimePolling() {
  if (pollingTimer) clearInterval(pollingTimer);
  pollingTimer = setInterval(pollRealtime, CONFIG.POLL_INTERVAL);
}

/* ==========================================================================
   FITUR TAMBAHAN
   ========================================================================== */

const LS_BOOKMARK = "animhyu_bookmark_v1";
const LS_PROGRESS = "animhyu_progress_v1";
const LS_THEME = "animhyu_theme_v1";
const LS_SEARCH_HIST = "animhyu_search_hist_v1";
const LS_STATS = "animhyu_stats_v1";
const LS_AUTOPLAY = "animhyu_autoplay_v1";

let autoPlayEnabled = false;
let autoplayTimer = null;
let autoplayCountdown = 0;
let progressSaveTimer = null;

/* ---------- AUTO PLAY NEXT ---------- */
function initAutoPlay() {
  autoPlayEnabled = SafeStore.get(LS_AUTOPLAY) === "1";
  updateAutoPlayUI();
}
function toggleAutoPlay() {
  if (isAppLockedByUpdate) return;
  autoPlayEnabled = !autoPlayEnabled;
  SafeStore.set(LS_AUTOPLAY, autoPlayEnabled ? "1" : "0");
  updateAutoPlayUI();
  toast(autoPlayEnabled ? "▶️ Auto Play Next: ON" : "⏸️ Auto Play Next: OFF");
}
window.toggleAutoPlay = toggleAutoPlay;
function updateAutoPlayUI() {
  const btn = $("autoplayBtn");
  const txt = $("autoplayBtnText");
  if (btn) btn.classList.toggle("active", autoPlayEnabled);
  if (txt) txt.textContent = autoPlayEnabled ? "Auto Next: ON" : "Auto Next: OFF";
}
function startAutoPlayCountdown() {
  if (!autoPlayEnabled || isAppLockedByUpdate) return;
  if (!currentAnime?.episodes) return;
  const idx = currentAnime.episodes.findIndex((e) => e.slug === currentEpSlug);
  if (idx < 0 || idx >= currentAnime.episodes.length - 1) return;
  clearInterval(autoplayTimer);
  autoplayCountdown = 5;
  const wrap = $("videoWrap");
  if (!wrap) return;
  let overlay = $("autoplayOverlay");
  if (!overlay) {
    overlay = document.createElement("div");
    overlay.id = "autoplayOverlay";
    overlay.className = "autoplay-countdown";
    overlay.innerHTML = `
      <div class="countdown-num" id="autoplayNum">5</div>
      <div class="countdown-text">Episode berikutnya dalam...</div>
      <button class="countdown-cancel" onclick="cancelAutoPlay()">Batal</button>
    `;
    wrap.appendChild(overlay);
  }
  overlay.style.display = "flex";
  const numEl = $("autoplayNum");
  if (numEl) numEl.textContent = autoplayCountdown;
  autoplayTimer = setInterval(() => {
    autoplayCountdown--;
    const n = $("autoplayNum");
    if (n) n.textContent = autoplayCountdown;
    if (autoplayCountdown <= 0) {
      clearInterval(autoplayTimer);
      overlay.style.display = "none";
      const nextIdx = idx + 1;
      if (nextIdx < currentAnime.episodes.length) {
        playEp(currentAnime.episodes[nextIdx].slug);
      }
    }
  }, 1000);
}
function cancelAutoPlay() {
  clearInterval(autoplayTimer);
  const overlay = $("autoplayOverlay");
  if (overlay) overlay.style.display = "none";
  toast("Auto play dibatalkan");
}
window.cancelAutoPlay = cancelAutoPlay;
function checkAutoPlayTrigger() {
  if (!autoPlayEnabled) return;
  const v = $("videoEl");
  if (v && v.style.display !== "none" && v.duration && v.currentTime >= v.duration - 2) {
    startAutoPlayCountdown();
  }
}

/* ---------- PROGRESS NONTON ---------- */
function getProgressDB() {
  try { return JSON.parse(SafeStore.get(LS_PROGRESS) || "{}"); } catch (e) { return {}; }
}
function saveProgressDB(db) { SafeStore.set(LS_PROGRESS, JSON.stringify(db)); }
function saveWatchProgress(slug, time, duration) {
  if (!slug || !duration || duration <= 0) return;
  const db = getProgressDB();
  db[slug] = {
    time: Math.floor(time),
    duration: Math.floor(duration),
    percent: Math.min(100, Math.round((time / duration) * 100)),
    ts: Date.now()
  };
  saveProgressDB(db);
  updateProgressUI();
}
function getWatchProgress(slug) {
  const db = getProgressDB();
  return db[slug] || null;
}
function restoreWatchProgress(slug) {
  const p = getWatchProgress(slug);
  if (!p || p.percent < 2 || p.percent > 95) return;
  const v = $("videoEl");
  if (!v) return;
  const apply = () => {
    if (v.duration && p.time < v.duration) {
      try { v.currentTime = p.time; } catch (e) {}
    }
  };
  if (v.readyState >= 1) apply();
  else v.addEventListener("loadedmetadata", apply, { once: true });
}
function updateProgressUI() {
  const txt = $("progressBtnText");
  if (!txt || !currentEpSlug) return;
  const p = getWatchProgress(currentEpSlug);
  txt.textContent = p ? p.percent + "%" : "0%";
}
function showProgressInfo() {
  if (isAppLockedByUpdate) return;
  const p = getWatchProgress(currentEpSlug);
  if (!p) { toast("Belum ada progress untuk episode ini"); return; }
  showInfoModal("Progress Nonton",
    `Episode ini sudah ditonton ${p.percent}%.\nWaktu: ${formatTime(p.time)} / ${formatTime(p.duration)}`);
}
window.showProgressInfo = showProgressInfo;
function formatTime(sec) {
  sec = Math.floor(sec || 0);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return (h > 0 ? h + ":" : "") + String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0");
}
function bindVideoProgressEvents() {
  const v = $("videoEl");
  if (!v) return;
  v.addEventListener("timeupdate", () => {
    if (!currentEpSlug) return;
    if (v.duration && v.currentTime > 0) {
      updateProgressUI();
      if (progressSaveTimer) clearTimeout(progressSaveTimer);
      progressSaveTimer = setTimeout(() => {
        saveWatchProgress(currentEpSlug, v.currentTime, v.duration);
      }, 2000);
    }
    checkAutoPlayTrigger();
  });
  v.addEventListener("ended", () => {
    if (currentEpSlug && v.duration) {
      saveWatchProgress(currentEpSlug, v.duration, v.duration);
    }
    if (autoPlayEnabled) startAutoPlayCountdown();
  });
}

/* ---------- BOOKMARK ---------- */
function getBookmarks() {
  try { return JSON.parse(SafeStore.get(LS_BOOKMARK) || "[]"); } catch (e) { return []; }
}
function saveBookmarks(arr) { SafeStore.set(LS_BOOKMARK, JSON.stringify(arr)); }
function isBookmarked(slug) { return getBookmarks().some((b) => b.slug === slug); }
function toggleBookmark() {
  if (isAppLockedByUpdate) return;
  if (!currentAnime || !currentEpSlug) { toast("Tidak ada episode aktif"); return; }
  const bookmarks = getBookmarks();
  const idx = bookmarks.findIndex((b) => b.slug === currentEpSlug);
  if (idx >= 0) {
    bookmarks.splice(idx, 1);
    toast("💔 Dihapus dari Watch Later");
  } else {
    const epObj = currentAnime.episodes?.find((e) => e.slug === currentEpSlug);
    bookmarks.unshift({
      slug: currentEpSlug,
      series: currentAnime.slug,
      title: currentAnime.title,
      poster: currentAnime.poster,
      episode: epObj ? epObj.episode : "",
      ts: Date.now()
    });
    toast("🔖 Disimpan ke Watch Later");
  }
  saveBookmarks(bookmarks);
  updateBookmarkUI();
}
window.toggleBookmark = toggleBookmark;
function updateBookmarkUI() {
  const btn = $("bookmarkBtn");
  const txt = $("bookmarkBtnText");
  if (!btn || !currentEpSlug) return;
  const saved = isBookmarked(currentEpSlug);
  btn.classList.toggle("active", saved);
  if (txt) txt.textContent = saved ? "Tersimpan" : "Simpan";
}
function renderBookmarkPage() {
  const body = $("bookmarkBody");
  if (!body) return;
  const bookmarks = getBookmarks();
  if (!bookmarks.length) {
    body.innerHTML = '<div class="state-box">📭 Belum ada bookmark.<br><small>Tambahkan episode favoritmu!</small></div>';
    return;
  }
  body.innerHTML = "";
  bookmarks.forEach((b) => {
    const item = document.createElement("div");
    item.className = "bookmark-item";
    item.innerHTML = `
      <div class="bookmark-thumb">${imgTag(b.poster, b.title)}</div>
      <div class="bookmark-info">
        <div class="bookmark-title">${esc(b.title)}</div>
        <div class="bookmark-meta">${b.episode ? "Episode " + b.episode : "Episode"}</div>
        <div class="bookmark-actions">
          <button onclick="event.stopPropagation();openEpDirect('${esc(b.slug)}','${esc(b.title)}')">▶ Tonton</button>
          <button class="danger" onclick="event.stopPropagation();removeBookmark('${esc(b.slug)}')">🗑 Hapus</button>
        </div>
      </div>
    `;
    item.onclick = () => openEpDirect(b.slug, b.title);
    body.appendChild(item);
  });
}
function removeBookmark(slug) {
  const bookmarks = getBookmarks().filter((b) => b.slug !== slug);
  saveBookmarks(bookmarks);
  renderBookmarkPage();
  updateBookmarkUI();
  toast("Bookmark dihapus");
}
window.removeBookmark = removeBookmark;
function clearBookmarks() {
  if (isAppLockedByUpdate) return;
  saveBookmarks([]);
  renderBookmarkPage();
  toast("Semua bookmark dihapus");
}
window.clearBookmarks = clearBookmarks;
function openBookmarkPage() {
  if (isAppLockedByUpdate) return;
  $("homeContent").style.display = "none";
  $("schedulePage").classList.remove("show");
  $("notifPage").classList.remove("show");
  $("statsPage").classList.remove("show");
  $("bookmarkPage").classList.add("show");
  setNav("");
  renderBookmarkPage();
}
window.openBookmarkPage = openBookmarkPage;
function closeBookmarkPage() {
  $("bookmarkPage").classList.remove("show");
  $("homeContent").style.display = "block";
  setNav("navHome");
}
window.closeBookmarkPage = closeBookmarkPage;

/* ---------- KEYBOARD SHORTCUTS ---------- */
function bindKeyboardShortcuts() {
  document.addEventListener("keydown", (e) => {
    if (isAppLockedByUpdate) return;
    const tag = (e.target.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select") return;

    const playerOpen = $("playerView")?.classList.contains("show");

    switch (e.key.toLowerCase()) {
      case " ":
        if (playerOpen) {
          e.preventDefault();
          const v = $("videoEl");
          if (v && v.style.display !== "none") {
            if (v.paused) v.play().catch(() => {});
            else v.pause();
          }
        }
        break;
      case "arrowleft":
        if (playerOpen) {
          e.preventDefault();
          const prev = $("prevEpBtn");
          if (prev && !prev.disabled) prev.click();
        }
        break;
      case "arrowright":
        if (playerOpen) {
          e.preventDefault();
          const next = $("nextEpBtn");
          if (next && !next.disabled) next.click();
        }
        break;
      case "f":
        if (playerOpen) { e.preventDefault(); toggleRotate169(); }
        break;
      case "m":
        if (playerOpen) {
          e.preventDefault();
          if (isMiniMode) restoreFromMini();
          else enterMiniPlayer();
        }
        break;
      case "b":
        if (playerOpen) { e.preventDefault(); toggleBookmark(); }
        break;
      case "a":
        e.preventDefault();
        toggleAutoPlay();
        break;
      case "t":
        e.preventDefault();
        toggleTheme();
        break;
      case "escape":
        closeInfoModal();
        closeProfileModal();
        closeShortcutsModal();
        break;
    }
  });
}
function openShortcutsModal() {
  if (isAppLockedByUpdate) return;
  $("shortcutsModal").classList.add("show");
}
function closeShortcutsModal() {
  $("shortcutsModal").classList.remove("show");
}
window.openShortcutsModal = openShortcutsModal;
window.closeShortcutsModal = closeShortcutsModal;

/* ---------- THEME TOGGLE ---------- */
function initTheme() {
  const saved = SafeStore.get(LS_THEME);
  if (saved === "light") {
    document.body.classList.add("light-theme");
    updateThemeIcon(true);
  }
}
function toggleTheme() {
  if (isAppLockedByUpdate) return;
  const isLight = document.body.classList.toggle("light-theme");
  SafeStore.set(LS_THEME, isLight ? "light" : "dark");
  updateThemeIcon(isLight);
  toast(isLight ? "☀️ Tema Terang" : "🌙 Tema Gelap");
}
window.toggleTheme = toggleTheme;
function updateThemeIcon(isLight) {
  const ic = $("themeIcon");
  if (!ic) return;
  if (isLight) {
    ic.innerHTML = '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>';
  } else {
    ic.innerHTML = '<circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>';
  }
}

/* ---------- SEARCH HISTORY ---------- */
function getSearchHistory() {
  try { return JSON.parse(SafeStore.get(LS_SEARCH_HIST) || "[]"); } catch (e) { return []; }
}
function saveSearchHistory(arr) { SafeStore.set(LS_SEARCH_HIST, JSON.stringify(arr.slice(0, 10))); }
function addSearchHistory(q) {
  if (!q || q.length < 2) return;
  const hist = getSearchHistory().filter((x) => x.toLowerCase() !== q.toLowerCase());
  hist.unshift(q);
  saveSearchHistory(hist);
  renderSearchHistory();
}
function renderSearchHistory() {
  const box = $("searchHistory");
  if (!box) return;
  const hist = getSearchHistory();
  if (!hist.length) { box.classList.remove("show"); return; }
  box.innerHTML = "";
  hist.forEach((q) => {
    const item = document.createElement("div");
    item.className = "search-history-item";
    item.innerHTML = `
      <span class="sh-text">🕘 ${esc(q)}</span>
      <span class="sh-del" onclick="event.stopPropagation();removeSearchHistory('${esc(q)}')">×</span>
    `;
    item.onclick = () => {
      $("searchInput").value = q;
      box.classList.remove("show");
      doSearch();
    };
    box.appendChild(item);
  });
  box.classList.add("show");
}
function removeSearchHistory(q) {
  const hist = getSearchHistory().filter((x) => x !== q);
  saveSearchHistory(hist);
  renderSearchHistory();
}
window.removeSearchHistory = removeSearchHistory;

/* ---------- STATISTIK ---------- */
function getStatsDB() {
  try { return JSON.parse(SafeStore.get(LS_STATS) || "{}"); } catch (e) { return {}; }
}
function saveStatsDB(db) { SafeStore.set(LS_STATS, JSON.stringify(db)); }
function recordStat(event, data) {
  const db = getStatsDB();
  const today = getTodayKey();
  if (!db.daily) db.daily = {};
  if (!db.daily[today]) db.daily[today] = { watch: 0, episodes: 0, minutes: 0 };
  if (event === "episode") {
    db.daily[today].episodes = (db.daily[today].episodes || 0) + 1;
    db.totalEpisodes = (db.totalEpisodes || 0) + 1;
  }
  if (event === "minutes") {
    db.daily[today].minutes = (db.daily[today].minutes || 0) + (data || 0);
    db.totalMinutes = (db.totalMinutes || 0) + (data || 0);
  }
  saveStatsDB(db);
}
function renderStatsPage() {
  const body = $("statsBody");
  if (!body) return;
  const db = getStatsDB();
  const daily = db.daily || {};
  const days = Object.keys(daily).sort().slice(-7);

  const totalEpisodes = db.totalEpisodes || 0;
  const totalMinutes = db.totalMinutes || 0;
  const totalHours = Math.floor(totalMinutes / 60);
  const avgPerDay = days.length ? Math.round(totalEpisodes / days.length) : 0;

  const dayNames = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];
  const chartData = days.map((d) => {
    const dt = new Date(d);
    return { label: dayNames[dt.getDay()], value: daily[d].episodes || 0 };
  });
  const maxVal = Math.max(1, ...chartData.map((c) => c.value));

  body.innerHTML = `
    <div class="stats-grid">
      <div class="stat-card">
        <div class="stat-value">${totalEpisodes}</div>
        <div class="stat-label">Total Episode Ditonton</div>
      </div>
      <div class="stat-card">
        <div class="stat-value">${totalHours}</div>
        <div class="stat-label">Jam Menonton</div>
      </div>
      <div class="stat-card">
        <div class="stat-value">${totalMinutes}</div>
        <div class="stat-label">Total Menit</div>
      </div>
      <div class="stat-card">
        <div class="stat-value">${avgPerDay}</div>
        <div class="stat-label">Rata-rata / Hari</div>
      </div>
    </div>
    <div class="stat-chart">
      <h4>📊 Aktivitas 7 Hari Terakhir</h4>
      ${chartData.length ? chartData.map((c) => `
        <div class="chart-bar-row">
          <span class="chart-bar-label">${esc(c.label)}</span>
          <div class="chart-bar-track">
            <div class="chart-bar-fill" style="width:${(c.value / maxVal) * 100}%"></div>
          </div>
          <span class="chart-bar-value">${c.value}</span>
        </div>
      `).join("") : '<div class="state-box" style="padding:20px">Belum ada data.</div>'}
    </div>
    <div class="stat-chart">
      <h4>🕐 Aktivitas Hari Ini</h4>
      <div class="chart-bar-row">
        <span class="chart-bar-label">Episode</span>
        <div class="chart-bar-track">
          <div class="chart-bar-fill" style="width:${Math.min(100, (daily[getTodayKey()]?.episodes || 0) * 20)}%"></div>
        </div>
        <span class="chart-bar-value">${daily[getTodayKey()]?.episodes || 0}</span>
      </div>
      <div class="chart-bar-row">
        <span class="chart-bar-label">Menit</span>
        <div class="chart-bar-track">
          <div class="chart-bar-fill" style="width:${Math.min(100, (daily[getTodayKey()]?.minutes || 0) * 2)}%"></div>
        </div>
        <span class="chart-bar-value">${daily[getTodayKey()]?.minutes || 0}</span>
      </div>
    </div>
  `;
}
function openStatsPage() {
  if (isAppLockedByUpdate) return;
  $("homeContent").style.display = "none";
  $("schedulePage").classList.remove("show");
  $("notifPage").classList.remove("show");
  $("bookmarkPage").classList.remove("show");
  $("statsPage").classList.add("show");
  setNav("");
  renderStatsPage();
}
window.openStatsPage = openStatsPage;
function closeStatsPage() {
  $("statsPage").classList.remove("show");
  $("homeContent").style.display = "block";
  setNav("navHome");
}
window.closeStatsPage = closeStatsPage;
function resetStats() {
  if (isAppLockedByUpdate) return;
  saveStatsDB({});
  renderStatsPage();
  toast("Statistik direset");
}
window.resetStats = resetStats;

/* ---------- FILTER & SORT ---------- */
function applyFilterSort() {
  const genre = $("genreFilter")?.value || "all";
  const sort = $("sortSelect")?.value || "latest";
  let list = latestCache.slice();
  if (genre !== "all") {
    list = list.filter((it) => {
      const g = String(it.genre || it.genres || it.category || "").toLowerCase();
      return g.includes(genre.toLowerCase());
    });
  }
  if (sort === "rating") {
    list.sort((a, b) => Number(b.rating || b.score || 0) - Number(a.rating || a.score || 0));
  } else if (sort === "title") {
    list.sort((a, b) => cleanSeries(a.title).localeCompare(cleanSeries(b.title)));
  } else if (sort === "episode") {
    list.sort((a, b) => Number(b.episode || b.eps || 0) - Number(a.episode || a.eps || 0));
  }
  renderGrid(list);
  toast(list.length + " episode ditampilkan");
}
window.applyFilterSort = applyFilterSort;

/* ---------- HOOK KE FUNGSI YANG ADA ---------- */
const _origStopVideo = stopVideo;
stopVideo = function () {
  const v = $("videoEl");
  if (v && currentEpSlug && v.duration && v.currentTime > 0) {
    saveWatchProgress(currentEpSlug, v.currentTime, v.duration);
  }
  return _origStopVideo();
};

/* ---------- INISIALISASI FITUR TAMBAHAN ---------- */
function initExtraFeatures() {
  initAutoPlay();
  initTheme();
  bindKeyboardShortcuts();
  bindVideoProgressEvents();
  const sm = $("shortcutsModal");
  if (sm) sm.addEventListener("click", (e) => { if (e.target.id === "shortcutsModal") closeShortcutsModal(); });

  const inp = $("searchInput");
  if (inp) {
    inp.addEventListener("focus", () => {
      if (getSearchHistory().length) renderSearchHistory();
    });
    inp.addEventListener("blur", () => {
      setTimeout(() => $("searchHistory")?.classList.remove("show"), 200);
    });
  }
  if ($("genreFilter")) $("genreFilter").value = "all";
  if ($("sortSelect")) $("sortSelect").value = "latest";

  setInterval(() => {
    const v = $("videoEl");
    if (v && v.style.display !== "none" && !v.paused && currentEpSlug) {
      recordStat("minutes", 1);
    }
  }, 60000);

  const cp = $("closePlayer");
  if (cp) {
    cp.addEventListener("click", () => {
      const v = $("videoEl");
      if (v && currentEpSlug && v.duration && v.currentTime > 0) {
        saveWatchProgress(currentEpSlug, v.currentTime, v.duration);
      }
    });
  }
}

/* ---------- BIND + INIT ---------- */
function bind() {
  $("searchBtn").onclick = doSearch;
  $("searchInput").addEventListener("keydown", (e) => { if (e.key === "Enter") doSearch(); });
  $("closePlayer").onclick = () => {
    if (isAppLockedByUpdate) return;
    if (is169Mode) { toggleRotate169(); return; }
    if (!isMiniMode && currentEpSlug) { enterMiniPlayer(); }
    else { stopVideo(); $("playerView").classList.remove("show"); }
  };
  $("prevEpBtn").onclick = () => {
    if (isAppLockedByUpdate) return;
    const i = currentAnime?.episodes?.findIndex((e) => e.slug === currentEpSlug);
    if (i > 0) playEp(currentAnime.episodes[i - 1].slug);
  };
  $("nextEpBtn").onclick = () => {
    if (isAppLockedByUpdate) return;
    const i = currentAnime?.episodes?.findIndex((e) => e.slug === currentEpSlug);
    if (i >= 0 && i < currentAnime.episodes.length - 1) playEp(currentAnime.episodes[i + 1].slug);
  };
  $("profileModal").addEventListener("click", (e) => { if (e.target.id === "profileModal") closeProfileModal(); });
  $("infoModal").addEventListener("click", (e) => { if (e.target.id === "infoModal") closeInfoModal(); });
  document.querySelectorAll(".lb-tab").forEach((b) => {
    b.onclick = () => { if (isAppLockedByUpdate) return; lbRange = b.dataset.range; renderLeaderboards(); };
  });
  document.querySelectorAll(".sched-filter").forEach((b) => {
    b.onclick = () => {
      if (isAppLockedByUpdate) return;
      selectedFilter = b.dataset.filter;
      document.querySelectorAll(".sched-filter").forEach((x) => x.classList.toggle("active", x === b));
      renderScheduleList();
    };
  });
  bindLeaderboardSwipe();
  bindMiniDrag();
  bindBackButton();
  addEventListener("pagehide", () => { if (!isMiniMode) stopVideo(); });
}

function init() {
  bind();
  $("greeting").textContent = "Selamat Datang di";
  renderLeaderboards();
  renderContinue();
  updatePermBanner();

  const lockedSync = checkForceUpdateSync();
  if (lockedSync) return;

  checkForceUpdateRemote().then((lockedRemote) => {
    if (lockedRemote) return;

    (async () => {
      try {
        const j = await API.schedule();
        scheduleData = parseScheduleJSON(j);
        selectedDayIdx = getCurrentDayIdx();
        syncAiredScheduleToHomeAndNotif();
        setLastFetch(Date.now());
      } catch (e) {}
      loadHome(false);
      startRealtimePolling();
      setTimeout(initExtraFeatures, 800);
    })();
  });
}

try { init(); } catch (e) { console.error(e); }