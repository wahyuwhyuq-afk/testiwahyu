/* ==========================================================================
   AnimHyu — Script Utama (LENGKAP FINAL)
   + Sistem MAINTENANCE PERMANEN (kontrol via version.json)
   + Dub Indo (Muse Indonesia / YouTube)
   + Semua link Telegram -> Saluran WhatsApp
   + Credit: WahyuDev
   + Mini Player 300px, tombol menempel saat drag, 1 tombol fullscreen
   + Auto Play, Progress, Bookmark, Shortcuts, Theme, Search History,
     Statistics, Filter & Sort, Audio/Subtitle Track (HLS)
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
  APP_VERSION: "1.0.0",
  AUTHOR: "WahyuDev",
  MAINTENANCE_CONFIG: {
    VERSION_URL: "https://raw.githubusercontent.com/wahyuwhyuq-afk/testipratama/refs/heads/main/version.json",
    CHECK_INTERVAL: 15000,
    TIMEOUT: 6000
  },
  API: "https://www.sankavollerei.web.id/anime",
  TIMEOUT: 9000,
  RESOLVE_TIMEOUT: 9000,
  HIST: "animhyu_hist_v1",
  NAME: "animhyu_user_v1",
  SCHED_TIME_CACHE: "animhyu_sched_time_v2",
  LAST_FETCH_KEY: "animhyu_last_fetch_v2",
  NOTIFIED_KEY: "animhyu_notified_today_v2",
  TG: "https://whatsapp.com/channel/0029Vb96NUnIN9imQ3nkp015",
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
let isAppLockedByMaintenance = false;
let maintenanceCheckTimer = null;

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

function sanitizeExternalUrl(url) {
  if (!url) return "";
  let u = String(url).trim();
  if (/^whatsapp:\/\//i.test(u)) u = u.replace(/^whatsapp:\/\//i, "https://whatsapp.com/");
  if (/^wa\.me\//i.test(u)) u = "https://" + u;
  if (!/^https?:\/\//i.test(u)) return "";
  return u;
}

function toast(m) {
  if (isAppLockedByMaintenance) return;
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
  if (isAppLockedByMaintenance) return;
  $("infoModalTitle").textContent = name;
  $("infoModalDesc").textContent = "Fitur " + name + " masih dalam tahap pengembangan.";
  $("infoModal").classList.add("show");
}
window.showComingSoon = showComingSoon;
function closeInfoModal() { if (isAppLockedByMaintenance) return; $("infoModal").classList.remove("show"); }
window.closeInfoModal = closeInfoModal;
function showInfoModal(title, desc) {
  if (isAppLockedByMaintenance) return;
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

/* ==========================================================================
   MAINTENANCE MODE PERMANEN
   ========================================================================== */
function applyMaintenanceStyles() {
  if ($("maintenance-style")) return;
  const style = document.createElement("style");
  style.id = "maintenance-style";
  style.textContent = `
    body.maintenance-locked {
      overflow: hidden !important;
      position: fixed !important;
      inset: 0 !important;
      width: 100% !important;
      height: 100% !important;
      touch-action: none !important;
      user-select: none !important;
      -webkit-user-select: none !important;
    }
    body.maintenance-locked > *:not(#maintenanceModal) {
      pointer-events: none !important;
      filter: blur(8px) brightness(0.4) !important;
    }
    .maint-backdrop {
      position: fixed; inset: 0; z-index: 2147483647;
      display: none; align-items: center; justify-content: center;
      background: rgba(3, 8, 18, 0.94);
      backdrop-filter: blur(16px); -webkit-backdrop-filter: blur(16px);
      padding: 20px; box-sizing: border-box;
      pointer-events: auto !important;
      filter: none !important;
    }
    .maint-backdrop.show { display: flex !important; }
    .maint-card {
      width: 100%; max-width: 390px;
      background: linear-gradient(160deg, #0d1b31, #07101f);
      border: 1px solid #21416b;
      border-radius: 24px;
      padding: 28px 22px 22px;
      text-align: center;
      box-shadow: 0 20px 60px rgba(0,0,0,0.85), 0 0 30px rgba(56,189,248,0.16);
      color: #f0f9ff;
      box-sizing: border-box;
    }
    .maint-icon { font-size: 52px; line-height: 1; margin-bottom: 14px; animation: maintPulse 2s ease-in-out infinite; }
    @keyframes maintPulse { 0%,100% { transform: scale(1); } 50% { transform: scale(1.08); } }
    .maint-title { font-size: 21px; font-weight: 900; color: #fff; margin-bottom: 10px; }
    .maint-desc { font-size: 13.5px; line-height: 1.6; color: #b8d4f2; margin-bottom: 14px; }
    .maint-eta { display: none; background: rgba(56,189,248,0.14); border: 1px solid rgba(56,189,248,0.35); border-radius: 12px; padding: 10px 14px; font-size: 12.5px; color: #7dd3fc; margin-bottom: 12px; }
    .maint-info { font-size: 11.5px; color: #6b8bb0; margin-bottom: 16px; }
    .maint-btn { display: inline-flex; align-items: center; justify-content: center; width: 100%; padding: 12px 18px; border-radius: 14px; border: none; background: linear-gradient(135deg, #38bdf8, #0284c7); color: #04121f; font-weight: 800; font-size: 13.5px; cursor: pointer; }
    .maint-btn:active { transform: scale(0.97); }
    .maint-credit { margin-top: 14px; padding: 8px 10px; background: rgba(10, 23, 43, 0.8); border: 1px solid #1e3a5f; border-radius: 10px; font-size: 10.5px; color: #8aa8c7; font-weight: 700; }
    .maint-credit b { color: #38bdf8; font-weight: 900; }
    .maint-note { margin-top: 14px; font-size: 11px; color: #5b7899; line-height: 1.4; }
  `;
  document.head.appendChild(style);
}

function showMaintenancePermanent(data) {
  applyMaintenanceStyles();
  isAppLockedByMaintenance = true;
  const message = data.message || "Server sedang dalam perbaikan. Silakan kembali beberapa saat lagi.";
  const eta = data.eta || "";
  const contactUrl = sanitizeExternalUrl(data.contactUrl || data.url || CONFIG.TG);
  try { stopVideo(); } catch (e) {}

  let modal = $("maintenanceModal");
  if (!modal) {
    modal = document.createElement("div");
    modal.id = "maintenanceModal";
    modal.className = "maint-backdrop";
    modal.setAttribute("aria-hidden", "false");
    modal.innerHTML = `
      <div class="maint-card">
        <div class="maint-icon">🛠️</div>
        <div class="maint-title">Mode Maintenance</div>
        <div class="maint-desc" id="maintDesc"></div>
        <div class="maint-eta" id="maintEta"></div>
        <div class="maint-info" id="maintInfo"></div>
        <button class="maint-btn" id="maintContactBtn">Hubungi Admin (Saluran WA)</button>
        <div class="maint-credit">AnimHyu by <b>WahyuDev</b> · © 2025</div>
        <div class="maint-note">Aplikasi terkunci permanen. Maintenance hanya dapat diakhiri oleh admin melalui version.json.</div>
      </div>
    `;
    document.body.appendChild(modal);
  }
  const descEl = $("maintDesc"), etaEl = $("maintEta"), infoEl = $("maintInfo"), contactBtn = $("maintContactBtn");
  if (descEl) descEl.textContent = message;
  if (etaEl) {
    if (eta) { etaEl.style.display = "block"; etaEl.innerHTML = `⏳ Estimasi selesai: <b>${esc(eta)}</b>`; }
    else etaEl.style.display = "none";
  }
  if (infoEl) {
    const now = new Date();
    const hm = now.getHours().toString().padStart(2, "0") + ":" + now.getMinutes().toString().padStart(2, "0");
    infoEl.textContent = `Status dicek pada ${hm} WIB. Halaman akan otomatis terbuka kembali saat maintenance selesai.`;
  }
  if (contactBtn) {
    if (contactUrl) { contactBtn.style.display = "inline-flex"; contactBtn.onclick = () => { try { window.open(contactUrl, "_blank"); } catch (e) {} }; }
    else contactBtn.style.display = "none";
  }

  modal.classList.add("show");
  modal.setAttribute("aria-hidden", "false");
  document.body.classList.add("maintenance-locked");
  try { history.pushState({ maint: 1 }, "", ""); } catch (e) {}

  if (!window._maintGuardBound) {
    window._maintGuardBound = true;
    window.addEventListener("popstate", () => {
      if (isAppLockedByMaintenance) {
        try { history.pushState({ maint: 1 }, "", ""); } catch (e) {}
        const m = $("maintenanceModal");
        if (m) { m.classList.add("show"); m.setAttribute("aria-hidden", "false"); }
        document.body.classList.add("maintenance-locked");
      }
    });
    document.addEventListener("keydown", (e) => {
      if (isAppLockedByMaintenance) { e.preventDefault(); e.stopPropagation(); }
    }, true);
    document.addEventListener("click", (e) => {
      if (isAppLockedByMaintenance) {
        const modal2 = $("maintenanceModal");
        if (modal2 && !modal2.contains(e.target)) { e.preventDefault(); e.stopPropagation(); }
      }
    }, true);
    document.addEventListener("contextmenu", (e) => {
      if (isAppLockedByMaintenance) { e.preventDefault(); return false; }
    }, true);
    document.addEventListener("touchmove", (e) => {
      if (isAppLockedByMaintenance) {
        const modal2 = $("maintenanceModal");
        if (modal2 && !modal2.contains(e.target)) e.preventDefault();
      }
    }, { passive: false, capture: true });
  }
}

function hideMaintenancePermanent() {
  isAppLockedByMaintenance = false;
  const modal = $("maintenanceModal");
  if (modal) { modal.classList.remove("show"); modal.setAttribute("aria-hidden", "true"); }
  document.body.classList.remove("maintenance-locked");
  if (maintenanceCheckTimer) { clearInterval(maintenanceCheckTimer); maintenanceCheckTimer = null; }
}

async function fetchVersionJsonFresh() {
  const cfg = CONFIG.MAINTENANCE_CONFIG || {};
  const base = cfg.VERSION_URL;
  const bust = "?t=" + Date.now() + "&r=" + Math.random().toString(36).slice(2);
  const urls = [
    base + bust,
    "https://api.allorigins.win/raw?url=" + encodeURIComponent(base + bust),
    "https://corsproxy.io/?" + encodeURIComponent(base + bust)
  ];
  for (const u of urls) {
    try {
      const res = await fetchTimeout(u, {
        cache: "no-store",
        headers: { "Cache-Control": "no-cache, no-store, must-revalidate", "Pragma": "no-cache", "Expires": "0" }
      }, cfg.TIMEOUT || 6000);
      if (!res.ok) continue;
      const txt = await res.text();
      if (!txt) continue;
      try { const j = JSON.parse(txt); if (j && typeof j === "object") return j; } catch (e) {}
    } catch (e) {}
  }
  return null;
}

async function checkMaintenanceRemoteOnce() {
  const data = await fetchVersionJsonFresh();
  if (!data) return false;
  const isMaint = data.maintenance === true || data.maintenance === "true" || data.maintenance === 1 || data.maintenance === "1";
  if (isMaint) {
    showMaintenancePermanent({
      message: data.maintenanceMessage || data.message || "Server sedang dalam perbaikan. Silakan kembali beberapa saat lagi.",
      eta: data.maintenanceEta || data.eta || "",
      contactUrl: data.contactUrl || data.url || CONFIG.TG
    });
    return true;
  }
  return false;
}

async function startMaintenanceGuard() {
  const locked = await checkMaintenanceRemoteOnce();
  if (locked) {
    if (maintenanceCheckTimer) clearInterval(maintenanceCheckTimer);
    maintenanceCheckTimer = setInterval(async () => {
      const data = await fetchVersionJsonFresh();
      if (!data) return;
      const isMaint = data.maintenance === true || data.maintenance === "true" || data.maintenance === 1 || data.maintenance === "1";
      if (!isMaint) {
        hideMaintenancePermanent();
        toast("✅ Maintenance selesai — memuat ulang...");
        setTimeout(() => { try { location.reload(); } catch (e) {} }, 1000);
      }
    }, CONFIG.MAINTENANCE_CONFIG.CHECK_INTERVAL || 15000);
    return true;
  }
  return false;
}

/* ---------- NOTIFIKASI HP ---------- */
function canUseSystemNotif() { return "Notification" in window; }
function requestNotifPermission() {
  if (isAppLockedByMaintenance) return;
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
        body: body || "", tag: tag || "animhyu",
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

/* ---------- LEADERBOARD ---------- */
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
  if (isAppLockedByMaintenance) return;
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
  if (isAppLockedByMaintenance) return;
  lbSlide = Math.max(0, Math.min(1, idx));
  updateLeaderboardSlide();
}
function updateLeaderboardSlide() {
  const track = $("lbTrack");
  if (track) track.style.transform = `translateX(-${lbSlide * 50}%)`;
  document.querySelectorAll("#lbDots .lb-dot").forEach((d, i) => d.classList.toggle("active", i === lbSlide));
  const title = $("lbTitle");
  if (title) title.innerHTML = (lbSlide === 0 ? "Terbanyak Nonton" : "Donatur Teratas") + " <span>›</span>";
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

/* ---------- JADWAL ---------- */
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
  if (isAppLockedByMaintenance) return;
  $("homeContent").style.display = "none";
  $("notifPage").classList.remove("show");
  $("bookmarkPage").classList.remove("show");
  $("statsPage").classList.remove("show");
  $("dubPage").classList.remove("show");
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
window.retrySchedule = function () { if (isAppLockedByMaintenance) return; scheduleData = null; openSchedulePage(); };
window.forceRefreshSchedule = async function () {
  if (isAppLockedByMaintenance) return;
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
  if (isAppLockedByMaintenance) return;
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
    div.onclick = () => { if (isAppLockedByMaintenance) return; selectedDayIdx = d.idx; renderScheduleDays(); renderScheduleList(); };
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
      if (isAppLockedByMaintenance) return;
      if (!aired) { showInfoModal("Belum Rilis", `"${title}" belum rilis. Jadwal: ${dayName} pukul ${timeStr}.`); return; }
      toast("✅ Video sudah masuk beranda");
      if (slug) { closeSchedulePage(); openDetail(slug); }
      else toast("Slug tidak ditemukan");
    };
    box.appendChild(row);
  });
}

function syncAiredScheduleToHomeAndNotif() {
  if (isAppLockedByMaintenance) return;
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

/* ---------- NOTIF PAGE ---------- */
function openNotifPage() {
  if (isAppLockedByMaintenance) return;
  $("homeContent").style.display = "none";
  $("schedulePage").classList.remove("show");
  $("bookmarkPage").classList.remove("show");
  $("statsPage").classList.remove("show");
  $("dubPage").classList.remove("show");
  $("notifPage").classList.add("show");
  setNav("navNotif");
  renderNotifPage();
  setTimeout(injectNotifCredit, 80);
}
window.openNotifPage = openNotifPage;
function closeNotifPage() {
  if (isAppLockedByMaintenance) return;
  $("notifPage").classList.remove("show");
  $("homeContent").style.display = "block";
  setNav("navHome");
}
window.closeNotifPage = closeNotifPage;
function clearAllNotifs() {
  if (isAppLockedByMaintenance) return;
  $("notifBody").innerHTML = '<div class="state-box">Belum ada notifikasi.</div>';
  const b = $("topNotifBadge"); if (b) b.textContent = "0";
  toast("Notifikasi dibersihkan");
  injectNotifCredit();
}
window.clearAllNotifs = clearAllNotifs;

function renderNotifPage() {
  const body = $("notifBody"); if (!body) return;
  const items = [], seen = {};
  items.unshift({
    key: "wa_info", group: "Info Terbaru", icon: "📢", label: "Saluran WhatsApp",
    time: "Baru saja",
    text: `Info terbaru seputar Anime & update server masuk ke <b>Saluran WhatsApp</b>. Ketuk untuk bergabung!`,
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
function injectNotifCredit() {
  const body = $("notifBody");
  if (!body) return;
  if (body.querySelector(".notif-credit-card")) return;
  const card = document.createElement("div");
  card.className = "notif-credit-card";
  card.innerHTML = `
    <div class="notif-credit-avatar">W</div>
    <div class="notif-credit-info">
      <div class="notif-credit-name">Anim<span class="b">Hyu</span> · <span class="b">WahyuDev</span></div>
      <div class="notif-credit-sub">Dibuat oleh WahyuDev. Dilarang mengaku-ngaku sebagai pembuat aplikasi ini.</div>
    </div>
  `;
  body.insertBefore(card, body.firstChild);
}
function onNotifClick(slug, isChannel) {
  if (isAppLockedByMaintenance) return;
  if (isChannel) { openTelegram(); return; }
  if (slug) { closeNotifPage(); openDetail(slug); }
}
window.onNotifClick = onNotifClick;
function markAllNotifRead() {
  if (isAppLockedByMaintenance) return;
  const b = $("topNotifBadge"); if (b) b.textContent = "0";
  if ($("notifCntAll")) $("notifCntAll").textContent = "0";
  toast("Semua notifikasi ditandai dibaca");
}
window.markAllNotifRead = markAllNotifRead;

/* ---------- STREAM & RESOLVE ---------- */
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
    const isDub = /dub|indo|indonesia|id\b/i.test(label);
    if (isDub) label = "🇮🇩 " + label;
    if (s.kind === "direct" || isDirectUrl(s.url)) label = "Direct " + label.replace(/^Direct\s*/i, "");
    else if (/mega/i.test(label) && !isDub) label = "Mega Embed";
    const b = document.createElement("button");
    b.className = "server-btn" + (i === activeIdx ? " active" : "") + (failed ? " failed" : "") + (isDub ? " dub" : "");
    b.textContent = (failed ? "❌ " : "") + label;
    b.onclick = () => {
      if (isAppLockedByMaintenance) return;
      delete failedServers[s.key]; activeIdx = i; renderServers(); resolveAndPlay(s);
    };
    row.appendChild(b);
  });
}

function markFail(reason) {
  if (isAppLockedByMaintenance) return;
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
  if (isAppLockedByMaintenance) return;
  resetFail();
  if (currentStreams.length) { activeIdx = 0; renderServers(); resolveAndPlay(currentStreams[0]); }
};

async function resolveAndPlay(s) {
  if (isAppLockedByMaintenance) return;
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
  if (isAppLockedByMaintenance) return;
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
  if (isAppLockedByMaintenance) return;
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
  // Update tombol audio/sub
  const btn = $("audioTrackBtn");
  if (btn) {
    if (isHls && window.Hls && Hls.isSupported()) {
      btn.style.display = "inline-flex";
      setTimeout(() => {
        if (hlsInst) {
          const total = (hlsInst.audioTracks?.length || 0) + (hlsInst.subtitleTracks?.length || 0);
          const txt = $("audioTrackText");
          if (txt) txt.textContent = total > 1 ? `Audio/Sub (${total})` : "Audio/Sub";
        }
      }, 1500);
    } else {
      btn.style.display = "none";
    }
  }
}

function playIframe(embed, orig, name) {
  if (isAppLockedByMaintenance) return;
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
  const btn = $("audioTrackBtn");
  if (btn) btn.style.display = "none";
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
  if (isAppLockedByMaintenance) return;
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

/* ==========================================================================
   MINI PLAYER (FIXED: 300px, tombol menempel, 1 tombol fullscreen)
   ========================================================================== */
function buildMiniOverlay() {
  const wrap = $("videoWrap");
  if (!wrap) return;
  if (wrap.querySelector(".mini-overlay-controls")) return;

  const ov = document.createElement("div");
  ov.className = "mini-overlay-controls";
  ov.innerHTML = `
    <button class="mini-ctrl-btn mini-drag-btn" id="miniDragHandle" title="Geser">
      <svg viewBox="0 0 24 24" fill="currentColor" stroke="none">
        <circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/>
        <circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/>
        <circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/>
      </svg>
    </button>
    <button class="mini-ctrl-btn mini-pause-btn" id="miniPauseBtn" onclick="toggleMiniPause()" title="Jeda / Putar">
      <svg id="miniPauseIcon" viewBox="0 0 24 24">
        <rect x="6" y="5" width="4" height="14" rx="1"/>
        <rect x="14" y="5" width="4" height="14" rx="1"/>
      </svg>
    </button>
    <button class="mini-ctrl-btn mini-close-btn" onclick="closeMiniPlayer()" title="Tutup">
      <svg viewBox="0 0 24 24">
        <path d="M18 6L6 18M6 6l12 12" stroke="currentColor" stroke-width="2.6" fill="none" stroke-linecap="round"/>
      </svg>
    </button>
    <button class="mini-ctrl-btn mini-fs-btn-in" onclick="restoreFromMini()" title="Kembali ke Layar Penuh">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
        <path d="M15 3h6v6"/>
        <path d="M9 21H3v-6"/>
        <path d="M21 3l-7 7"/>
        <path d="M3 21l7-7"/>
      </svg>
    </button>
    <div class="mini-pause-overlay" id="miniPauseOverlay">▶</div>
  `;
  wrap.appendChild(ov);
}

function enterMiniPlayer() {
  if (isAppLockedByMaintenance) return;
  if (!currentEpSlug) return;
  const v = $("videoEl"), f = $("iframeEl");
  const hasVideo = v && v.style.display !== "none" && v.src;
  const hasIframe = f && f.style.display !== "none" && f.src && f.src !== "about:blank";
  if (!hasVideo && !hasIframe) return;

  isMiniMode = true;
  miniPaused = false;
  updateMiniPauseIcon(false);
  if (is169Mode) toggleRotate169();
  document.body.classList.add("mini-mode");
  $("playerView").classList.add("show");
  $("playerView").classList.remove("dragged");
  $("playerView").style.left = "";
  $("playerView").style.top = "";
  $("playerView").style.right = "";
  $("playerView").style.bottom = "";

  buildMiniOverlay();
}
window.enterMiniPlayer = enterMiniPlayer;

function bindMiniDrag() {
  let startX = 0, startY = 0, origLeft = 0, origTop = 0, dragging = false, moved = false;
  const mini = $("playerView");
  if (!mini) return;

  function beginDrag(pt) {
    if (!isMiniMode || is169Mode || isAppLockedByMaintenance) return;
    dragging = true; moved = false;
    startX = pt.clientX; startY = pt.clientY;
    const rect = mini.getBoundingClientRect();
    origLeft = rect.left; origTop = rect.top;
    mini.style.right = "auto"; mini.style.bottom = "auto";
    mini.style.left = origLeft + "px"; mini.style.top = origTop + "px";
    mini.classList.add("dragged");
  }
  function moveDrag(pt, e) {
    if (!dragging) return;
    const dx = pt.clientX - startX, dy = pt.clientY - startY;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) moved = true;
    if (!moved) return;
    if (e && e.cancelable) e.preventDefault();
    const nl = Math.max(6, Math.min(window.innerWidth - mini.offsetWidth - 6, origLeft + dx));
    const nt = Math.max(60, Math.min(window.innerHeight - mini.offsetHeight - 60, origTop + dy));
    mini.style.left = nl + "px"; mini.style.top = nt + "px";
  }
  function endDrag() { if (!dragging) return; dragging = false; }

  document.addEventListener("touchstart", (e) => {
    if (e.target && e.target.closest && e.target.closest("#miniDragHandle")) {
      e.stopPropagation();
      beginDrag(e.touches[0]);
    }
  }, { passive: true });
  document.addEventListener("touchmove", (e) => {
    if (!dragging) return;
    moveDrag(e.touches[0], e);
  }, { passive: false });
  document.addEventListener("touchend", endDrag);
  document.addEventListener("touchcancel", endDrag);
  document.addEventListener("mousedown", (e) => {
    if (e.target && e.target.closest && e.target.closest("#miniDragHandle")) {
      e.stopPropagation();
      beginDrag(e);
    }
  });
  window.addEventListener("mousemove", (e) => { if (dragging) moveDrag(e, e); });
  window.addEventListener("mouseup", endDrag);
}

function updateMiniPauseIcon(paused) {
  const ic = $("miniPauseIcon"); if (!ic) return;
  ic.innerHTML = paused
    ? '<path d="M8 5v14l11-7z"/>'
    : '<rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/>';
}

function toggleMiniPause() {
  if (isAppLockedByMaintenance) return;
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

function restoreFromMini() {
  if (isAppLockedByMaintenance) return;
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
  if (isAppLockedByMaintenance) return;
  resetMiniState();
  stopVideo();
  const pv = $("playerView");
  if (pv) { pv.classList.remove("show"); pv.classList.remove("dragged"); }
}
window.closeMiniPlayer = closeMiniPlayer;

function resetMiniState() {
  isMiniMode = false; miniPaused = false; frozenIframeSrc = ""; miniVideoTime = 0;
  document.body.classList.remove("mini-mode");
  document.body.classList.remove("landscape-169");
  const pv = $("playerView");
  if (pv) {
    pv.classList.remove("dragged");
    pv.style.left = ""; pv.style.top = ""; pv.style.right = ""; pv.style.bottom = "";
    pv.style.width = ""; pv.style.height = "";
  }
  updateMiniPauseIcon(false);
  const ov = $("miniPauseOverlay"); if (ov) ov.style.display = "none";
}

function sendIframePlay(f) {
  if (!f || !f.contentWindow) return;
  try {
    f.contentWindow.postMessage(JSON.stringify({ event: "command", func: "playVideo", args: [] }), "*");
    f.contentWindow.postMessage({ event: "command", func: "playVideo", args: [] }, "*");
    f.contentWindow.postMessage("play", "*");
  } catch (e) {}
}

/* ---------- BACK BUTTON ---------- */
function bindBackButton() {
  try {
    history.pushState({ animhyu: 1 }, "", "");
    window.addEventListener("popstate", () => {
      if (isAppLockedByMaintenance) {
        history.pushState({ maint: 1 }, "", "");
        const m = $("maintenanceModal");
        if (m) { m.classList.add("show"); m.setAttribute("aria-hidden", "false"); }
        document.body.classList.add("maintenance-locked");
        return;
      }
      history.pushState({ animhyu: 1 }, "", "");
      if ($("ytPlayerModal").classList.contains("show")) { closeYoutubeDub(); return; }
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
      if ($("dubPage").classList.contains("show")) { closeDubPage(); return; }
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
  if (isAppLockedByMaintenance) return;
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
      if (isAppLockedByMaintenance) return;
      s ? openDetail(s) : toast("Slug tidak ditemukan");
    };
    rowEl.appendChild(card);
  });
}

/* ---------- HOME & SEARCH ---------- */
function getLastFetch() { return parseInt(SafeStore.get(CONFIG.LAST_FETCH_KEY) || "0", 10); }
function setLastFetch(ts) { SafeStore.set(CONFIG.LAST_FETCH_KEY, String(ts)); }

async function loadHome(showToast) {
  if (isAppLockedByMaintenance) return;
  if ($("schedulePage").classList.contains("show")) closeSchedulePage();
  if ($("notifPage").classList.contains("show")) closeNotifPage();
  if ($("bookmarkPage").classList.contains("show")) closeBookmarkPage();
  if ($("statsPage").classList.contains("show")) closeStatsPage();
  if ($("dubPage").classList.contains("show")) closeDubPage();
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
      if (isAppLockedByMaintenance) return;
      s ? openDetail(s) : toast("Slug tidak ditemukan");
    };
    g.appendChild(card);
  });
}

async function doSearch() {
  if (isAppLockedByMaintenance) return;
  if ($("schedulePage").classList.contains("show")) closeSchedulePage();
  if ($("notifPage").classList.contains("show")) closeNotifPage();
  if ($("bookmarkPage").classList.contains("show")) closeBookmarkPage();
  if ($("statsPage").classList.contains("show")) closeStatsPage();
  if ($("dubPage").classList.contains("show")) closeDubPage();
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
  if (isAppLockedByMaintenance) return;
  if ($("schedulePage").classList.contains("show")) closeSchedulePage();
  if ($("notifPage").classList.contains("show")) closeNotifPage();
  if ($("bookmarkPage").classList.contains("show")) closeBookmarkPage();
  if ($("statsPage").classList.contains("show")) closeStatsPage();
  if ($("dubPage").classList.contains("show")) closeDubPage();
  setNav("navSearch");
  $("searchBar").classList.add("show");
  $("searchInput").focus();
  scrollTo({ top: 0, behavior: "smooth" });
}

/* ---------- DETAIL & EPISODE ---------- */
async function openDetail(slug) {
  if (isAppLockedByMaintenance) return;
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
  if (isAppLockedByMaintenance) return;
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
    b.onclick = () => { if (isAppLockedByMaintenance) return; playEp(e.slug); };
    l.appendChild(b);
  });
  if (active) { updateBookmarkUI(); updateProgressUI(); }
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
    c.onclick = () => { if (isAppLockedByMaintenance) return; openEpDirect(x.ep, x.title); };
    row.appendChild(c);
  });
}
function clearHistory() {
  if (isAppLockedByMaintenance) return;
  SafeStore.remove(CONFIG.HIST); renderContinue(); toast("Riwayat dihapus");
}
window.clearHistory = clearHistory;

async function openEpDirect(slug, title) {
  if (isAppLockedByMaintenance) return;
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
function openProfileModal() { if (isAppLockedByMaintenance) return; $("profileModal").classList.add("show"); }
function closeProfileModal() { if (isAppLockedByMaintenance) return; $("profileModal").classList.remove("show"); }
function openTelegram() {
  if (isAppLockedByMaintenance) return;
  try {
    const url = sanitizeExternalUrl(CONFIG.TG);
    if (url) window.open(url, "_blank");
    toast("Membuka Saluran WhatsApp...");
  } catch (e) { toast("Gagal"); }
}
window.openTelegram = openTelegram;
function scrollToLeaderboard() { if (isAppLockedByMaintenance) return; $("leaderboardSection").scrollIntoView({ behavior: "smooth", block: "start" }); }
window.scrollToLeaderboard = scrollToLeaderboard;
window.openProfileModal = openProfileModal;
window.closeProfileModal = closeProfileModal;

function setNav(id) { ["navHome", "navSchedule", "navSearch", "navNotif"].forEach((x) => $(x)?.classList.toggle("active", x === id)); }
function goHome() {
  if (isAppLockedByMaintenance) return;
  if ($("schedulePage").classList.contains("show")) closeSchedulePage();
  if ($("notifPage").classList.contains("show")) closeNotifPage();
  if ($("bookmarkPage").classList.contains("show")) closeBookmarkPage();
  if ($("statsPage").classList.contains("show")) closeStatsPage();
  if ($("dubPage").classList.contains("show")) closeDubPage();
  $("searchInput").value = ""; $("searchBar").classList.remove("show");
  loadHome(false); scrollTo({ top: 0, behavior: "smooth" });
}
window.goHome = goHome;

/* ---------- POLLING ---------- */
async function pollRealtime() {
  if (isAppLockedByMaintenance) return;
  const now = Date.now();
  if (scheduleData) {
    syncAiredScheduleToHomeAndNotif();
    if ($("schedulePage").classList.contains("show")) { renderScheduleDays(); renderScheduleList(); }
  }
  if (now - getLastFetch() < CONFIG.POLL_INTERVAL) return;
  try {
    const [sched, ong, comp] = await Promise.allSettled([API.schedule(), API.ongoing(1), API.complete(1)]);
    if (sched.status === "fulfilled") scheduleData = parseScheduleJSON(sched.value);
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

function initAutoPlay() { autoPlayEnabled = SafeStore.get(LS_AUTOPLAY) === "1"; updateAutoPlayUI(); }
function toggleAutoPlay() {
  if (isAppLockedByMaintenance) return;
  autoPlayEnabled = !autoPlayEnabled;
  SafeStore.set(LS_AUTOPLAY, autoPlayEnabled ? "1" : "0");
  updateAutoPlayUI();
  toast(autoPlayEnabled ? "▶️ Lanjut Otomatis: AKTIF" : "⏸️ Lanjut Otomatis: MATI");
}
window.toggleAutoPlay = toggleAutoPlay;
function updateAutoPlayUI() {
  const btn = $("autoplayBtn"), txt = $("autoplayBtnText");
  if (btn) btn.classList.toggle("active", autoPlayEnabled);
  if (txt) txt.textContent = autoPlayEnabled ? "Lanjut Otomatis: AKTIF" : "Lanjut Otomatis: MATI";
}
function startAutoPlayCountdown() {
  if (!autoPlayEnabled || isAppLockedByMaintenance) return;
  if (!currentAnime?.episodes) return;
  const idx = currentAnime.episodes.findIndex((e) => e.slug === currentEpSlug);
  if (idx < 0 || idx >= currentAnime.episodes.length - 1) return;
  clearInterval(autoplayTimer);
  autoplayCountdown = 5;
  const wrap = $("videoWrap"); if (!wrap) return;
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
  const numEl = $("autoplayNum"); if (numEl) numEl.textContent = autoplayCountdown;
  autoplayTimer = setInterval(() => {
    autoplayCountdown--;
    const n = $("autoplayNum"); if (n) n.textContent = autoplayCountdown;
    if (autoplayCountdown <= 0) {
      clearInterval(autoplayTimer);
      overlay.style.display = "none";
      const nextIdx = idx + 1;
      if (nextIdx < currentAnime.episodes.length) playEp(currentAnime.episodes[nextIdx].slug);
    }
  }, 1000);
}
function cancelAutoPlay() {
  clearInterval(autoplayTimer);
  const overlay = $("autoplayOverlay"); if (overlay) overlay.style.display = "none";
  toast("Auto play dibatalkan");
}
window.cancelAutoPlay = cancelAutoPlay;
function checkAutoPlayTrigger() {
  if (!autoPlayEnabled || isAppLockedByMaintenance) return;
  const v = $("videoEl");
  if (v && v.style.display !== "none" && v.duration && v.currentTime >= v.duration - 2) startAutoPlayCountdown();
}

/* PROGRESS */
function getProgressDB() { try { return JSON.parse(SafeStore.get(LS_PROGRESS) || "{}"); } catch (e) { return {}; } }
function saveProgressDB(db) { SafeStore.set(LS_PROGRESS, JSON.stringify(db)); }
function saveWatchProgress(slug, time, duration) {
  if (!slug || !duration || duration <= 0) return;
  const db = getProgressDB();
  db[slug] = { time: Math.floor(time), duration: Math.floor(duration), percent: Math.min(100, Math.round((time / duration) * 100)), ts: Date.now() };
  saveProgressDB(db); updateProgressUI();
}
function getWatchProgress(slug) { const db = getProgressDB(); return db[slug] || null; }
function restoreWatchProgress(slug) {
  const p = getWatchProgress(slug);
  if (!p || p.percent < 2 || p.percent > 95) return;
  const v = $("videoEl"); if (!v) return;
  const apply = () => { if (v.duration && p.time < v.duration) { try { v.currentTime = p.time; } catch (e) {} } };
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
  if (isAppLockedByMaintenance) return;
  const p = getWatchProgress(currentEpSlug);
  if (!p) { toast("Belum ada progress untuk episode ini"); return; }
  showInfoModal("Progress Nonton", `Episode ini sudah ditonton ${p.percent}%.\nWaktu: ${formatTime(p.time)} / ${formatTime(p.duration)}`);
}
window.showProgressInfo = showProgressInfo;
function formatTime(sec) {
  sec = Math.floor(sec || 0);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return (h > 0 ? h + ":" : "") + String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0");
}
function bindVideoProgressEvents() {
  const v = $("videoEl"); if (!v) return;
  v.addEventListener("timeupdate", () => {
    if (!currentEpSlug || isAppLockedByMaintenance) return;
    if (v.duration && v.currentTime > 0) {
      updateProgressUI();
      if (progressSaveTimer) clearTimeout(progressSaveTimer);
      progressSaveTimer = setTimeout(() => { saveWatchProgress(currentEpSlug, v.currentTime, v.duration); }, 2000);
    }
    checkAutoPlayTrigger();
  });
  v.addEventListener("ended", () => {
    if (isAppLockedByMaintenance) return;
    if (currentEpSlug && v.duration) saveWatchProgress(currentEpSlug, v.duration, v.duration);
    if (autoPlayEnabled) startAutoPlayCountdown();
  });
}

/* BOOKMARK */
function getBookmarks() { try { return JSON.parse(SafeStore.get(LS_BOOKMARK) || "[]"); } catch (e) { return []; } }
function saveBookmarks(arr) { SafeStore.set(LS_BOOKMARK, JSON.stringify(arr)); }
function isBookmarked(slug) { return getBookmarks().some((b) => b.slug === slug); }
function toggleBookmark() {
  if (isAppLockedByMaintenance) return;
  if (!currentAnime || !currentEpSlug) { toast("Tidak ada episode aktif"); return; }
  const bookmarks = getBookmarks();
  const idx = bookmarks.findIndex((b) => b.slug === currentEpSlug);
  if (idx >= 0) { bookmarks.splice(idx, 1); toast("💔 Dihapus dari Tonton Nanti"); }
  else {
    const epObj = currentAnime.episodes?.find((e) => e.slug === currentEpSlug);
    bookmarks.unshift({ slug: currentEpSlug, series: currentAnime.slug, title: currentAnime.title, poster: currentAnime.poster, episode: epObj ? epObj.episode : "", ts: Date.now() });
    toast("🔖 Disimpan ke Tonton Nanti");
  }
  saveBookmarks(bookmarks); updateBookmarkUI();
}
window.toggleBookmark = toggleBookmark;
function updateBookmarkUI() {
  const btn = $("bookmarkBtn"), txt = $("bookmarkBtnText");
  if (!btn || !currentEpSlug) return;
  const saved = isBookmarked(currentEpSlug);
  btn.classList.toggle("active", saved);
  if (txt) txt.textContent = saved ? "Tersimpan" : "Simpan";
}
function renderBookmarkPage() {
  const body = $("bookmarkBody"); if (!body) return;
  const bookmarks = getBookmarks();
  if (!bookmarks.length) { body.innerHTML = '<div class="state-box">📭 Belum ada bookmark.<br><small>Tambahkan episode favoritmu!</small></div>'; return; }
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
    item.onclick = () => { if (isAppLockedByMaintenance) return; openEpDirect(b.slug, b.title); };
    body.appendChild(item);
  });
}
function removeBookmark(slug) {
  const bookmarks = getBookmarks().filter((b) => b.slug !== slug);
  saveBookmarks(bookmarks); renderBookmarkPage(); updateBookmarkUI(); toast("Bookmark dihapus");
}
window.removeBookmark = removeBookmark;
function clearBookmarks() {
  if (isAppLockedByMaintenance) return;
  saveBookmarks([]); renderBookmarkPage(); toast("Semua bookmark dihapus");
}
window.clearBookmarks = clearBookmarks;
function openBookmarkPage() {
  if (isAppLockedByMaintenance) return;
  $("homeContent").style.display = "none";
  $("schedulePage").classList.remove("show");
  $("notifPage").classList.remove("show");
  $("statsPage").classList.remove("show");
  $("dubPage").classList.remove("show");
  $("bookmarkPage").classList.add("show");
  setNav(""); renderBookmarkPage();
}
window.openBookmarkPage = openBookmarkPage;
function closeBookmarkPage() {
  if (isAppLockedByMaintenance) return;
  $("bookmarkPage").classList.remove("show");
  $("homeContent").style.display = "block";
  setNav("navHome");
}
window.closeBookmarkPage = closeBookmarkPage;

/* KEYBOARD SHORTCUTS */
function bindKeyboardShortcuts() {
  document.addEventListener("keydown", (e) => {
    if (isAppLockedByMaintenance) return;
    const tag = (e.target.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select") return;
    const playerOpen = $("playerView")?.classList.contains("show");
    switch (e.key.toLowerCase()) {
      case " ":
        if (playerOpen) { e.preventDefault(); const v = $("videoEl"); if (v && v.style.display !== "none") { if (v.paused) v.play().catch(() => {}); else v.pause(); } }
        break;
      case "arrowleft":
        if (playerOpen) { e.preventDefault(); const prev = $("prevEpBtn"); if (prev && !prev.disabled) prev.click(); }
        break;
      case "arrowright":
        if (playerOpen) { e.preventDefault(); const next = $("nextEpBtn"); if (next && !next.disabled) next.click(); }
        break;
      case "f": if (playerOpen) { e.preventDefault(); toggleRotate169(); } break;
      case "m": if (playerOpen) { e.preventDefault(); if (isMiniMode) restoreFromMini(); else enterMiniPlayer(); } break;
      case "b": if (playerOpen) { e.preventDefault(); toggleBookmark(); } break;
      case "a": e.preventDefault(); toggleAutoPlay(); break;
      case "t": e.preventDefault(); toggleTheme(); break;
      case "escape": closeInfoModal(); closeProfileModal(); closeShortcutsModal(); closeTrackModal(); break;
    }
  });
}
function openShortcutsModal() { if (isAppLockedByMaintenance) return; $("shortcutsModal").classList.add("show"); }
function closeShortcutsModal() { if (isAppLockedByMaintenance) return; $("shortcutsModal").classList.remove("show"); }
window.openShortcutsModal = openShortcutsModal;
window.closeShortcutsModal = closeShortcutsModal;

/* THEME */
function initTheme() {
  const saved = SafeStore.get(LS_THEME);
  if (saved === "light") { document.body.classList.add("light-theme"); updateThemeIcon(true); }
}
function toggleTheme() {
  if (isAppLockedByMaintenance) return;
  const isLight = document.body.classList.toggle("light-theme");
  SafeStore.set(LS_THEME, isLight ? "light" : "dark");
  updateThemeIcon(isLight);
  toast(isLight ? "☀️ Tema Terang" : "🌙 Tema Gelap");
}
window.toggleTheme = toggleTheme;
function updateThemeIcon(isLight) {
  const ic = $("themeIcon"); if (!ic) return;
  if (isLight) ic.innerHTML = '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>';
  else ic.innerHTML = '<circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>';
}

/* SEARCH HISTORY */
function getSearchHistory() { try { return JSON.parse(SafeStore.get(LS_SEARCH_HIST) || "[]"); } catch (e) { return []; } }
function saveSearchHistory(arr) { SafeStore.set(LS_SEARCH_HIST, JSON.stringify(arr.slice(0, 10))); }
function addSearchHistory(q) {
  if (!q || q.length < 2) return;
  const hist = getSearchHistory().filter((x) => x.toLowerCase() !== q.toLowerCase());
  hist.unshift(q); saveSearchHistory(hist); renderSearchHistory();
}
function renderSearchHistory() {
  const box = $("searchHistory"); if (!box) return;
  const hist = getSearchHistory();
  if (!hist.length) { box.classList.remove("show"); return; }
  box.innerHTML = "";
  hist.forEach((q) => {
    const item = document.createElement("div");
    item.className = "search-history-item";
    item.innerHTML = `<span class="sh-text">🕘 ${esc(q)}</span><span class="sh-del" onclick="event.stopPropagation();removeSearchHistory('${esc(q)}')">×</span>`;
    item.onclick = () => { $("searchInput").value = q; box.classList.remove("show"); doSearch(); };
    box.appendChild(item);
  });
  box.classList.add("show");
}
function removeSearchHistory(q) {
  const hist = getSearchHistory().filter((x) => x !== q);
  saveSearchHistory(hist); renderSearchHistory();
}
window.removeSearchHistory = removeSearchHistory;

/* STATISTIK */
function getStatsDB() { try { return JSON.parse(SafeStore.get(LS_STATS) || "{}"); } catch (e) { return {}; } }
function saveStatsDB(db) { SafeStore.set(LS_STATS, JSON.stringify(db)); }
function recordStat(event, data) {
  if (isAppLockedByMaintenance) return;
  const db = getStatsDB(); const today = getTodayKey();
  if (!db.daily) db.daily = {};
  if (!db.daily[today]) db.daily[today] = { watch: 0, episodes: 0, minutes: 0 };
  if (event === "episode") { db.daily[today].episodes = (db.daily[today].episodes || 0) + 1; db.totalEpisodes = (db.totalEpisodes || 0) + 1; }
  if (event === "minutes") { db.daily[today].minutes = (db.daily[today].minutes || 0) + (data || 0); db.totalMinutes = (db.totalMinutes || 0) + (data || 0); }
  saveStatsDB(db);
}
function renderStatsPage() {
  const body = $("statsBody"); if (!body) return;
  const db = getStatsDB(); const daily = db.daily || {};
  const days = Object.keys(daily).sort().slice(-7);
  const totalEpisodes = db.totalEpisodes || 0;
  const totalMinutes = db.totalMinutes || 0;
  const totalHours = Math.floor(totalMinutes / 60);
  const avgPerDay = days.length ? Math.round(totalEpisodes / days.length) : 0;
  const dayNames = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];
  const chartData = days.map((d) => { const dt = new Date(d); return { label: dayNames[dt.getDay()], value: daily[d].episodes || 0 }; });
  const maxVal = Math.max(1, ...chartData.map((c) => c.value));
  body.innerHTML = `
    <div class="stats-grid">
      <div class="stat-card"><div class="stat-value">${totalEpisodes}</div><div class="stat-label">Total Episode Ditonton</div></div>
      <div class="stat-card"><div class="stat-value">${totalHours}</div><div class="stat-label">Jam Menonton</div></div>
      <div class="stat-card"><div class="stat-value">${totalMinutes}</div><div class="stat-label">Total Menit</div></div>
      <div class="stat-card"><div class="stat-value">${avgPerDay}</div><div class="stat-label">Rata-rata / Hari</div></div>
    </div>
    <div class="stat-chart">
      <h4>📊 Aktivitas 7 Hari Terakhir</h4>
      ${chartData.length ? chartData.map((c) => `
        <div class="chart-bar-row">
          <span class="chart-bar-label">${esc(c.label)}</span>
          <div class="chart-bar-track"><div class="chart-bar-fill" style="width:${(c.value / maxVal) * 100}%"></div></div>
          <span class="chart-bar-value">${c.value}</span>
        </div>
      `).join("") : '<div class="state-box" style="padding:20px">Belum ada data.</div>'}
    </div>
    <div class="stat-chart">
      <h4>🕐 Aktivitas Hari Ini</h4>
      <div class="chart-bar-row"><span class="chart-bar-label">Episode</span><div class="chart-bar-track"><div class="chart-bar-fill" style="width:${Math.min(100, (daily[getTodayKey()]?.episodes || 0) * 20)}%"></div></div><span class="chart-bar-value">${daily[getTodayKey()]?.episodes || 0}</span></div>
      <div class="chart-bar-row"><span class="chart-bar-label">Menit</span><div class="chart-bar-track"><div class="chart-bar-fill" style="width:${Math.min(100, (daily[getTodayKey()]?.minutes || 0) * 2)}%"></div></div><span class="chart-bar-value">${daily[getTodayKey()]?.minutes || 0}</span></div>
    </div>
  `;
}
function openStatsPage() {
  if (isAppLockedByMaintenance) return;
  $("homeContent").style.display = "none";
  $("schedulePage").classList.remove("show");
  $("notifPage").classList.remove("show");
  $("bookmarkPage").classList.remove("show");
  $("dubPage").classList.remove("show");
  $("statsPage").classList.add("show");
  setNav(""); renderStatsPage();
}
window.openStatsPage = openStatsPage;
function closeStatsPage() {
  if (isAppLockedByMaintenance) return;
  $("statsPage").classList.remove("show");
  $("homeContent").style.display = "block";
  setNav("navHome");
}
window.closeStatsPage = closeStatsPage;
function resetStats() { if (isAppLockedByMaintenance) return; saveStatsDB({}); renderStatsPage(); toast("Statistik direset"); }
window.resetStats = resetStats;

/* FILTER & SORT */
function applyFilterSort() {
  if (isAppLockedByMaintenance) return;
  const genre = $("genreFilter")?.value || "all";
  const sort = $("sortSelect")?.value || "latest";
  let list = latestCache.slice();
  if (genre !== "all") list = list.filter((it) => String(it.genre || it.genres || it.category || "").toLowerCase().includes(genre.toLowerCase()));
  if (sort === "rating") list.sort((a, b) => Number(b.rating || b.score || 0) - Number(a.rating || a.score || 0));
  else if (sort === "title") list.sort((a, b) => cleanSeries(a.title).localeCompare(cleanSeries(b.title)));
  else if (sort === "episode") list.sort((a, b) => Number(b.episode || b.eps || 0) - Number(a.episode || a.eps || 0));
  renderGrid(list);
  toast(list.length + " episode ditampilkan");
}
window.applyFilterSort = applyFilterSort;

/* HOOK STOP VIDEO */
const _origStopVideo = stopVideo;
stopVideo = function () {
  const v = $("videoEl");
  if (v && currentEpSlug && v.duration && v.currentTime > 0) saveWatchProgress(currentEpSlug, v.currentTime, v.duration);
  return _origStopVideo();
};

/* ==========================================================================
   AUDIO / SUBTITLE TRACK SELECTOR (HLS only)
   ========================================================================== */
function openTrackModal() {
  if (isAppLockedByMaintenance) return;
  const v = $("videoEl");
  if (!v || v.style.display === "none") { toast("Track hanya tersedia untuk video direct (m3u8)"); return; }
  if (!hlsInst) { toast("Tidak ada HLS aktif untuk episode ini"); return; }
  const body = $("trackModalBody"); if (!body) return;
  body.innerHTML = "";
  const audioTracks = hlsInst.audioTracks || [];
  if (audioTracks.length) {
    const label = document.createElement("div");
    label.style.cssText = "font-size:11px;color:var(--muted);font-weight:800;text-align:left;margin-bottom:2px;";
    label.textContent = "AUDIO";
    body.appendChild(label);
    audioTracks.forEach((t, i) => {
      const b = document.createElement("button");
      b.className = "btn" + (hlsInst.audioTrack === i ? " primary" : "");
      b.textContent = t.name || t.lang || "Audio " + (i + 1);
      b.onclick = () => { hlsInst.audioTrack = i; toast("🔊 Audio: " + b.textContent); openTrackModal(); };
      body.appendChild(b);
    });
  }
  const subTracks = hlsInst.subtitleTracks || [];
  if (subTracks.length) {
    const label = document.createElement("div");
    label.style.cssText = "font-size:11px;color:var(--muted);font-weight:800;text-align:left;margin-top:8px;margin-bottom:2px;";
    label.textContent = "SUBTITLE";
    body.appendChild(label);
    const offBtn = document.createElement("button");
    offBtn.className = "btn" + (hlsInst.subtitleTrack === -1 ? " primary" : "");
    offBtn.textContent = "Matikan Subtitle";
    offBtn.onclick = () => { hlsInst.subtitleTrack = -1; hlsInst.subtitleDisplay = false; toast("Subtitle dimatikan"); openTrackModal(); };
    body.appendChild(offBtn);
    subTracks.forEach((t, i) => {
      const b = document.createElement("button");
      b.className = "btn" + (hlsInst.subtitleTrack === i ? " primary" : "");
      b.textContent = (t.name || t.lang || "Subtitle " + (i + 1)) + (t.lang ? " (" + t.lang + ")" : "");
      b.onclick = () => { hlsInst.subtitleTrack = i; hlsInst.subtitleDisplay = true; toast("💬 Subtitle: " + b.textContent); openTrackModal(); };
      body.appendChild(b);
    });
  }
  if (!audioTracks.length && !subTracks.length) {
    body.innerHTML = '<div class="state-box" style="padding:18px">Stream ini tidak punya track audio/subtitle tambahan.</div>';
  }
  $("trackModal").classList.add("show");
}
function closeTrackModal() { $("trackModal").classList.remove("show"); }
window.openTrackModal = openTrackModal;
window.closeTrackModal = closeTrackModal;

/* ==========================================================================
   DUB INDO — MUSE INDONESIA (YouTube)
   ========================================================================== */
const MUSE_CHANNEL_ID = "UC9d-bc6iN8tqQ8H7r3r5JbA";
const MUSE_CHANNEL_HANDLE = "@MuseIndonesia";
const LS_DUB_CACHE = "animhyu_dub_cache_v1";
let dubVideosCache = [];
let dubFilter = "all";

async function resolveMuseChannelId() {
  try {
    const res = await fetchTimeout("https://www.youtube.com/" + MUSE_CHANNEL_HANDLE, { cache: "no-store" }, 8000);
    const txt = await res.text();
    const m = txt.match(/"channelId":"(UC[\w-]{22})"/);
    if (m) return m[1];
  } catch (e) {}
  return MUSE_CHANNEL_ID;
}

async function fetchMuseRSS(channelId) {
  const url = "https://www.youtube.com/feeds/videos.xml?channel_id=" + channelId;
  const proxies = [
    url,
    "https://api.allorigins.win/raw?url=" + encodeURIComponent(url),
    "https://corsproxy.io/?" + encodeURIComponent(url)
  ];
  for (const u of proxies) {
    try {
      const res = await fetchTimeout(u + "&t=" + Date.now(), { cache: "no-store" }, 8000);
      if (!res.ok) continue;
      const xml = await res.text();
      if (xml && xml.includes("<feed")) return xml;
    } catch (e) {}
  }
  return null;
}

function parseMuseRSS(xml) {
  const videos = [];
  if (!xml) return videos;
  const entries = xml.split("<entry>").slice(1);
  entries.forEach((entry) => {
    const get = (tag) => {
      const m = entry.match(new RegExp("<" + tag + "[^>]*>([\\s\\S]*?)<\\/" + tag + ">"));
      return m ? m[1].replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').trim() : "";
    };
    const videoId = get("yt:videoId");
    const title = get("title");
    const published = get("published");
    const desc = get("media:description");
    const thumbMatch = entry.match(/<media:thumbnail[^>]*url="([^"]+)"/);
    const thumb = thumbMatch ? thumbMatch[1] : (videoId ? "https://i.ytimg.com/vi/" + videoId + "/hqdefault.jpg" : "");
    if (!videoId || !title) return;
    videos.push({ videoId, title, published, desc, thumb });
  });
  return videos;
}

function classifyDubVideo(v) {
  const t = String(v.title || "").toLowerCase();
  if (/movie|film|the movie/.test(t)) return "movie";
  if (/ep\s*\d|episode\s*\d|\beps\b/.test(t)) return "series";
  return "ongoing";
}

async function loadDubVideos(showToast) {
  if (isAppLockedByMaintenance) return;
  const grid = $("dubGrid"); if (!grid) return;
  grid.innerHTML = '<div class="state-box">⏳ Memuat katalog Dub Indo dari Muse Indonesia...</div>';
  try {
    let cached = null;
    try { cached = JSON.parse(SafeStore.get(LS_DUB_CACHE) || "null"); } catch (e) {}
    if (cached && cached.ts && Date.now() - cached.ts < 5 * 60 * 1000 && cached.videos && cached.videos.length) {
      dubVideosCache = cached.videos;
      renderDubGrid();
      return;
    }
    const channelId = await resolveMuseChannelId();
    const xml = await fetchMuseRSS(channelId);
    if (!xml) { grid.innerHTML = '<div class="state-box">❌ Gagal memuat feed YouTube.<br><small>Coba muat ulang.</small></div>'; return; }
    const videos = parseMuseRSS(xml);
    if (!videos.length) { grid.innerHTML = '<div class="state-box">😕 Tidak ada video Dub Indo ditemukan.</div>'; return; }
    dubVideosCache = videos;
    SafeStore.set(LS_DUB_CACHE, JSON.stringify({ ts: Date.now(), videos }));
    renderDubGrid();
    if (showToast) toast("✅ " + videos.length + " video Dub Indo dimuat");
  } catch (e) {
    grid.innerHTML = `<div class="state-box">❌ Gagal memuat.<br><small>${esc(e.message)}</small></div>`;
  }
}

function renderDubGrid() {
  const grid = $("dubGrid"); if (!grid) return;
  let list = dubVideosCache.slice();
  if (dubFilter !== "all") list = list.filter((v) => classifyDubVideo(v) === dubFilter);
  if (!list.length) { grid.innerHTML = '<div class="state-box">😕 Belum ada video di kategori ini.</div>'; return; }
  grid.innerHTML = "";
  list.forEach((v) => {
    const card = document.createElement("div");
    card.className = "dub-card";
    const dateStr = v.published ? formatDubDate(v.published) : "";
    card.innerHTML = `
      <div class="dub-thumb">
        <img src="${esc(v.thumb)}" alt="${esc(v.title)}" loading="lazy" referrerpolicy="no-referrer"/>
        <span class="dub-badge">🇮🇩 DUB INDO</span>
        <div class="dub-play-overlay">
          <div class="dub-play-btn">▶</div>
        </div>
      </div>
      <div class="dub-info">
        <div class="dub-title">${esc(v.title)}</div>
        ${dateStr ? `<div class="dub-date">📅 ${esc(dateStr)}</div>` : ""}
      </div>
    `;
    card.onclick = () => { if (isAppLockedByMaintenance) return; openYoutubeDub(v); };
    grid.appendChild(card);
  });
}

function formatDubDate(iso) {
  try {
    const d = new Date(iso), now = new Date(), diff = now - d;
    const mins = Math.floor(diff / 60000);
    if (mins < 60) return mins + " menit lalu";
    const hours = Math.floor(mins / 60);
    if (hours < 24) return hours + " jam lalu";
    const days = Math.floor(hours / 24);
    if (days < 30) return days + " hari lalu";
    return d.toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" });
  } catch (e) { return ""; }
}

function openYoutubeDub(v) {
  if (isAppLockedByMaintenance) return;
  if (!v || !v.videoId) return;
  const titleEl = $("ytPlayerTitle");
  const vidTitleEl = $("ytVideoTitle");
  const descEl = $("ytVideoDesc");
  if (titleEl) titleEl.textContent = v.title;
  if (vidTitleEl) vidTitleEl.textContent = v.title;
  if (descEl) descEl.textContent = v.desc || "Tayangan Dub Indo resmi dari Muse Indonesia.";
  const frame = $("ytFrame");
  if (frame) frame.src = "https://www.youtube.com/embed/" + encodeURIComponent(v.videoId) + "?autoplay=1&rel=0&modestbranding=1";
  $("ytPlayerModal").classList.add("show");
}
window.openYoutubeDub = openYoutubeDub;

function closeYoutubeDub() {
  const frame = $("ytFrame");
  if (frame) frame.src = "about:blank";
  $("ytPlayerModal").classList.remove("show");
}
window.closeYoutubeDub = closeYoutubeDub;

function openDubPage() {
  if (isAppLockedByMaintenance) return;
  $("homeContent").style.display = "none";
  $("schedulePage").classList.remove("show");
  $("notifPage").classList.remove("show");
  $("bookmarkPage").classList.remove("show");
  $("statsPage").classList.remove("show");
  $("dubPage").classList.add("show");
  setNav("");
  loadDubVideos(false);
}
window.openDubPage = openDubPage;

function closeDubPage() {
  $("dubPage").classList.remove("show");
  $("homeContent").style.display = "block";
  setNav("navHome");
}
window.closeDubPage = closeDubPage;

/* INISIALISASI FITUR TAMBAHAN */
function initExtraFeatures() {
  if (isAppLockedByMaintenance) return;
  initAutoPlay();
  initTheme();
  bindKeyboardShortcuts();
  bindVideoProgressEvents();
  const sm = $("shortcutsModal");
  if (sm) sm.addEventListener("click", (e) => { if (e.target.id === "shortcutsModal") closeShortcutsModal(); });
  const inp = $("searchInput");
  if (inp) {
    inp.addEventListener("focus", () => { if (isAppLockedByMaintenance) return; if (getSearchHistory().length) renderSearchHistory(); });
    inp.addEventListener("blur", () => { setTimeout(() => $("searchHistory")?.classList.remove("show"), 200); });
  }
  if ($("genreFilter")) $("genreFilter").value = "all";
  if ($("sortSelect")) $("sortSelect").value = "latest";
  setInterval(() => {
    if (isAppLockedByMaintenance) return;
    const v = $("videoEl");
    if (v && v.style.display !== "none" && !v.paused && currentEpSlug) recordStat("minutes", 1);
  }, 60000);
  const cp = $("closePlayer");
  if (cp) {
    cp.addEventListener("click", () => {
      const v = $("videoEl");
      if (v && currentEpSlug && v.duration && v.currentTime > 0) saveWatchProgress(currentEpSlug, v.currentTime, v.duration);
    });
  }
  // Bind filter dub & close yt
  const closeYtBtn = $("ytCloseBtn");
  if (closeYtBtn) closeYtBtn.onclick = closeYoutubeDub;
  document.querySelectorAll(".dub-filters .sched-filter").forEach((b) => {
    b.onclick = () => {
      if (isAppLockedByMaintenance) return;
      dubFilter = b.dataset.dub || "all";
      document.querySelectorAll(".dub-filters .sched-filter").forEach((x) => x.classList.toggle("active", x === b));
      renderDubGrid();
    };
  });
}

/* ---------- BIND + INIT ---------- */
function bind() {
  $("searchBtn").onclick = doSearch;
  $("searchInput").addEventListener("keydown", (e) => { if (e.key === "Enter") doSearch(); });
  $("closePlayer").onclick = () => {
    if (isAppLockedByMaintenance) return;
    if (is169Mode) { toggleRotate169(); return; }
    if (!isMiniMode && currentEpSlug) enterMiniPlayer();
    else { stopVideo(); $("playerView").classList.remove("show"); }
  };
  $("prevEpBtn").onclick = () => {
    if (isAppLockedByMaintenance) return;
    const i = currentAnime?.episodes?.findIndex((e) => e.slug === currentEpSlug);
    if (i > 0) playEp(currentAnime.episodes[i - 1].slug);
  };
  $("nextEpBtn").onclick = () => {
    if (isAppLockedByMaintenance) return;
    const i = currentAnime?.episodes?.findIndex((e) => e.slug === currentEpSlug);
    if (i >= 0 && i < currentAnime.episodes.length - 1) playEp(currentAnime.episodes[i + 1].slug);
  };
  $("profileModal").addEventListener("click", (e) => { if (e.target.id === "profileModal") closeProfileModal(); });
  $("infoModal").addEventListener("click", (e) => { if (e.target.id === "infoModal") closeInfoModal(); });
  $("trackModal").addEventListener("click", (e) => { if (e.target.id === "trackModal") closeTrackModal(); });
  document.querySelectorAll(".lb-tab").forEach((b) => {
    b.onclick = () => { if (isAppLockedByMaintenance) return; lbRange = b.dataset.range; renderLeaderboards(); };
  });
  document.querySelectorAll(".sched-filter").forEach((b) => {
    if (b.closest(".dub-filters")) return;
    b.onclick = () => {
      if (isAppLockedByMaintenance) return;
      selectedFilter = b.dataset.filter;
      document.querySelectorAll(".sched-filters .sched-filter").forEach((x) => x.classList.toggle("active", x === b));
      renderScheduleList();
    };
  });
  bindLeaderboardSwipe();
  bindMiniDrag();
  bindBackButton();
  addEventListener("pagehide", () => { if (!isMiniMode) stopVideo(); });
}

/* ---------- CREDIT WAHYUDEV ---------- */
(function initWahyuDevCredit() {
  try {
    console.log(
      "%c🎬 AnimHyu %cby WahyuDev",
      "background:#38bdf8;color:#04121f;padding:4px 10px;border-radius:6px;font-weight:900;font-size:13px;",
      "background:#0d1a2f;color:#7dd3fc;padding:4px 10px;border-radius:6px;font-weight:900;font-size:13px;"
    );
    console.log("%cDilarang mengaku-ngaku sebagai pembuat aplikasi ini.", "color:#64748b;font-style:italic;font-size:11px;");
  } catch (e) {}
  window.ANIMHYU_CREDIT = { author: "WahyuDev", app: "AnimHyu", year: new Date().getFullYear(), channel: "https://whatsapp.com/channel/0029Vb96NUnIN9imQ3nkp015" };
  function showCreditToastOnce() {
    try {
      const key = "animhyu_credit_toast_v1";
      const today = getTodayKey();
      if (SafeStore.get(key) === today) return;
      SafeStore.set(key, today);
      let toastEl = document.getElementById("creditToast");
      if (!toastEl) {
        toastEl = document.createElement("div");
        toastEl.id = "creditToast";
        toastEl.className = "credit-toast";
        toastEl.textContent = "🎬 AnimHyu by WahyuDev";
        document.body.appendChild(toastEl);
      }
      setTimeout(() => toastEl.classList.add("show"), 500);
      setTimeout(() => toastEl.classList.remove("show"), 4000);
    } catch (e) {}
  }
  function injectHomeCredit() {
    const home = document.getElementById("homeContent");
    if (!home || home.querySelector(".app-credit-footer")) return;
    const footer = document.createElement("div");
    footer.className = "app-credit-footer";
    footer.innerHTML = `
      <div class="acf-brand">Anim<span class="b">Hyu</span></div>
      <div class="acf-credit">Dibuat oleh <b>WahyuDev</b> · © ${new Date().getFullYear()}</div>
      <div class="acf-sub">Dilarang mengaku-ngaku sebagai pembuat aplikasi ini.</div>
    `;
    home.appendChild(footer);
  }
  function injectVideoWatermark() {
    const wrap = document.getElementById("videoWrap");
    if (!wrap || wrap.querySelector(".video-watermark")) return;
    const wm = document.createElement("div");
    wm.className = "video-watermark";
    wm.textContent = "AnimHyu · WahyuDev";
    wrap.appendChild(wm);
  }
  function injectProfileCredit() {
    const modal = document.querySelector("#profileModal .modal-card");
    if (!modal || modal.querySelector(".credit-badge")) return;
    const badge = document.createElement("div");
    badge.className = "credit-badge";
    badge.innerHTML = `
      <div class="cb-label">DIBUAT OLEH</div>
      <div class="cb-name">WahyuDev</div>
      <div class="cb-copy">© ${new Date().getFullYear()} AnimHyu · All rights reserved</div>
    `;
    modal.appendChild(badge);
  }
  function runInjections() {
    if (isAppLockedByMaintenance) return;
    showCreditToastOnce();
    injectHomeCredit();
    injectVideoWatermark();
    injectProfileCredit();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => setTimeout(runInjections, 300));
  else setTimeout(runInjections, 300);
  setInterval(() => {
    try { if (isAppLockedByMaintenance) return; injectVideoWatermark(); injectHomeCredit(); } catch (e) {}
  }, 5000);
})();

async function init() {
  const locked = await startMaintenanceGuard();
  if (locked) return;
  bind();
  $("greeting").textContent = "Selamat Datang di";
  renderLeaderboards();
  renderContinue();
  updatePermBanner();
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
}

try { init(); } catch (e) { console.error(e); }