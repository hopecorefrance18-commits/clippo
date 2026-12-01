"use strict";
/* Clippo – site de révision. Tout reste dans ton navigateur (localStorage), aucun compte. */
const START_HASH = location.hash; // gardé tel quel : un lien de fiches reçu commence par #code=
const $ = (id) => document.getElementById(id);
const DAY = 864e5;
const pad2 = (n) => String(n).padStart(2, "0");
const isoOf = (d) => d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
const validIso = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ""));
const dayDiff = (iso) => { const t = new Date(); t.setHours(0, 0, 0, 0); return Math.round((new Date(iso + "T00:00:00") - t) / DAY); };
const store = {
  get(k, fb) { try { const v = JSON.parse(localStorage.getItem(k) || "null"); return v == null ? fb : v; } catch { return fb; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* stockage plein ou bloqué */ } }
};
const uidOf = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

/* ---------- Compteurs d'activité (affichés quand on ouvre un profil du classement) ---------- */
const COUNT_KEY = "clippo_counters"; // cumulés : ne baissent pas quand on supprime une carte ou une fiche
function bumpCount(kind, n) {
  n = Math.floor(Number(n)); if (!(n > 0)) return;
  const c = store.get(COUNT_KEY, {}) || {};
  c[kind] = Math.min(1e6, (parseInt(c[kind], 10) || 0) + n);
  store.set(COUNT_KEY, c);
}
// get(clé) renvoie le texte brut stocké ; sert pour ce profil comme pour ceux enregistrés sur l'appareil
function clippoStatsFrom(get) {
  const j = (k) => { try { return JSON.parse(get(k) || "null"); } catch { return null; } };
  const n = (v) => Math.max(0, parseInt(v, 10) || 0);
  const c = j(COUNT_KEY) || {}, cards = j("clippo_flashcards"), sh = j("clippo_revsheets"), qz = j("clippo_quizstats");
  const real = (sh && Array.isArray(sh.list) ? sh.list : []).filter((f) => f && typeof f.html === "string" && !f.html.includes("Écris ton cours ici")).length;
  let plays = 0;
  if (qz && typeof qz === "object") Object.keys(qz).forEach((k) => { plays += (qz[k] && n(qz[k].plays)) || 0; });
  // max(compteur, ce qui existe déjà) : les anciens profils sont comptés dès maintenant
  return { fc: Math.max(n(c.fc), Array.isArray(cards) ? cards.length : 0), quiz: Math.max(n(c.quiz), plays), sheets: Math.max(n(c.sheets), real) };
}
const clippoMyStats = () => clippoStatsFrom((k) => localStorage.getItem(k));
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
function dateLabel(iso) {
  if (!iso) return { label: "Sans date", cls: "none", rank: 9e3 };
  const diff = dayDiff(iso), d = new Date(iso + "T00:00:00");
  const nice = d.toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" });
  if (diff < 0) return { label: "En retard · " + nice, cls: "late", rank: diff };
  if (diff === 0) return { label: "Aujourd'hui", cls: "today", rank: 0 };
  if (diff === 1) return { label: "Demain", cls: "soon", rank: 1 };
  return { label: diff <= 6 ? nice : nice + " (dans " + diff + " j)", cls: diff <= 3 ? "soon" : "", rank: diff };
}

/* ---------- Navigation ---------- */
const PANELS = ["home", "revsheet", "revquiz", "duel", "flash", "tasks", "exams", "pomo", "grades", "rank", "settings", "profile"];
const refreshers = {}; // id -> fonction appelée à l'ouverture de l'onglet
function openTab(id, push) {
  if (!PANELS.includes(id)) id = "home";
  document.querySelectorAll(".panel").forEach((p) => p.classList.toggle("active", p.id === id));
  document.querySelectorAll(".nav-tab").forEach((b) => { const on = b.dataset.tab === id; b.classList.toggle("active", on); if (on) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current"); });
  const act = document.querySelector(".nav-tab.active");
  if (act && act.scrollIntoView) { try { act.scrollIntoView({ block: "nearest", inline: "center" }); } catch { /* ignoré */ } }
  if (push !== false && location.hash !== "#/" + id) { try { history.pushState(null, "", "#/" + id); } catch { /* ignoré */ } }
  window.scrollTo(0, 0);
  const t = document.querySelector(".nav-tab.active");
  document.title = (id === "home" || !t) ? "Clippo – Révise mieux, sans compte" : t.textContent.trim() + " – Clippo";
  if (refreshers[id]) refreshers[id]();
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-tab],[data-go]");
  if (!b) return;
  e.preventDefault();
  openTab(b.dataset.tab || b.dataset.go);
});
window.addEventListener("popstate", () => { const m = location.hash.match(/^#\/([a-z]+)/); openTab(m ? m[1] : "home", false); });

/* ---------- Outils de texte partagés (flashcards + quiz) ---------- */
function fcNorm(s) { return String(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim(); }
function fcDist(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length; if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}
function fcIsRight(expected, given) {
  const e = fcNorm(expected), g = fcNorm(given);
  if (!g) return false;
  if (e === g) return true;
  const tol = e.length >= 9 ? 2 : e.length >= 5 ? 1 : 0;
  return fcDist(e, g) <= tol;
}

/* ---------- Flashcards ---------- */
const FC_MAX = 400, FC_KEY = "clippo_flashcards", FC_GAP = [0, 0, 1, 3, 7, 14]; // jours avant la prochaine révision selon la boîte (1 à 5)
let fcCards = (store.get(FC_KEY, []) || []).filter((c) => c && typeof c.q === "string" && typeof c.a === "string").slice(0, FC_MAX).map((c) => ({
  id: String(c.id || uidOf()), q: c.q.slice(0, 300), a: c.a.slice(0, 500), deck: String(c.deck || "Général").slice(0, 30),
  box: Math.min(5, Math.max(1, parseInt(c.box, 10) || 1)), due: Number(c.due) || 0, star: !!c.star
}));
function fcSave() { store.set(FC_KEY, fcCards); }
let fcQueue = [], fcShown = false, fcDeckSel = "";
function fcDecks() { return [...new Set(fcCards.map((c) => c.deck))].sort((a, b) => a.localeCompare(b, "fr")); }
function fcDueCount() { const now = Date.now(); return fcCards.filter((c) => c.due <= now).length; }
function fcBuildQueue() {
  const now = Date.now();
  fcQueue = fcCards.filter((c) => (!fcDeckSel || c.deck === fcDeckSel) && c.due <= now).sort(() => Math.random() - 0.5);
}
function fcRender() {
  const sel = $("fcDeck"); if (!sel) return;
  const decks = fcDecks();
  if (fcDeckSel && !decks.includes(fcDeckSel)) fcDeckSel = "";
  sel.innerHTML = "";
  const all = document.createElement("option"); all.value = ""; all.textContent = "Tous les paquets (" + fcCards.length + ")"; sel.appendChild(all);
  decks.forEach((d) => { const o = document.createElement("option"); o.value = d; o.textContent = d + " (" + fcCards.filter((c) => c.deck === d).length + ")"; sel.appendChild(o); });
  sel.value = fcDeckSel;
  const dl = $("fcDecks"); dl.innerHTML = ""; decks.forEach((d) => { const o = document.createElement("option"); o.value = d; dl.appendChild(o); });
  const inDeck = fcCards.filter((c) => !fcDeckSel || c.deck === fcDeckSel);
  const now = Date.now(), due = inDeck.filter((c) => c.due <= now).length, mastered = inDeck.filter((c) => c.box >= 4).length;
  $("fcStats").textContent = inDeck.length ? due + " à réviser · " + mastered + " bien maîtrisée" + (mastered > 1 ? "s" : "") + " · " + inDeck.length + " au total" : "";
  fcBuildQueue(); fcShown = false; fcShowCard();
  const list = $("fcList"); list.innerHTML = "";
  $("fcListSum").textContent = "Toutes les cartes (" + inDeck.length + ")";
  inDeck.slice().reverse().forEach((c) => {
    const row = document.createElement("div"); row.className = "fc-row";
    const t = document.createElement("div"); t.className = "fc-row-t";
    const q = document.createElement("b"); q.textContent = c.q; const a = document.createElement("span"); a.textContent = c.a; const m = document.createElement("small"); m.textContent = c.deck + " · boîte " + c.box + "/5";
    t.append(q, a, m);
    const del = document.createElement("button"); del.type = "button"; del.className = "icon-x"; del.setAttribute("aria-label", "Supprimer la carte"); del.textContent = "×";
    del.addEventListener("click", () => { fcCards = fcCards.filter((x) => x !== c); fcSave(); fcRender(); renderHome(); });
    row.append(t, del); list.appendChild(row);
  });
}
function fcShowCard() {
  const card = $("fcCard"), c = fcQueue[0];
  $("fcAnswerBtns").hidden = true;
  if (!fcCards.length) { card.hidden = true; $("fcEmpty").hidden = false; $("fcEmpty").textContent = "Aucune carte pour l'instant. Ajoute-en ci-dessous, ou envoie tes erreurs du Quiz ici."; return; }
  if (!c) { card.hidden = true; $("fcEmpty").hidden = false; $("fcEmpty").textContent = "Plus rien à réviser pour aujourd'hui dans ce paquet. Reviens demain !"; return; }
  $("fcEmpty").hidden = true; card.hidden = false; card.classList.remove("flipped");
  $("fcFront").textContent = c.q; $("fcBack").textContent = c.a;
  $("fcLeft").textContent = fcQueue.length + " carte" + (fcQueue.length > 1 ? "s" : "") + " restante" + (fcQueue.length > 1 ? "s" : "");
}
function fcFlip() {
  if (!fcQueue[0]) return;
  fcShown = !fcShown; $("fcCard").classList.toggle("flipped", fcShown); $("fcAnswerBtns").hidden = !fcShown;
}
function fcAnswer(good) {
  const c = fcQueue.shift(); if (!c) return;
  if (good) { c.box = Math.min(5, c.box + 1); c.due = Date.now() + FC_GAP[c.box] * DAY; if (FC_GAP[c.box] === 0) c.due = Date.now() + 10 * 60 * 1000; }
  else { c.box = 1; c.due = 0; fcQueue.push(c); }
  fcSave(); fcShown = false;
  const inDeck = fcCards.filter((x) => !fcDeckSel || x.deck === fcDeckSel), now = Date.now();
  $("fcStats").textContent = inDeck.filter((x) => x.due <= now).length + " à réviser · " + inDeck.filter((x) => x.box >= 4).length + " bien maîtrisées · " + inDeck.length + " au total";
  fcShowCard(); renderHome();
}
(() => {
  if (!$("flash")) return;
  $("fcDeck").addEventListener("change", (e) => { fcDeckSel = e.target.value; fcRender(); });
  $("fcCard").addEventListener("click", fcFlip);
  $("fcAgain").addEventListener("click", () => fcAnswer(false));
  $("fcGood").addEventListener("click", () => fcAnswer(true));
  $("fcAdd").addEventListener("submit", (e) => {
    e.preventDefault();
    const q = $("fcQ").value.trim(), a = $("fcA").value.trim(), d = $("fcDeckIn").value.trim() || fcDeckSel || "Général";
    if (!q || !a) { ($("fcQ").value.trim() ? $("fcA") : $("fcQ")).focus(); return; }
    if (fcCards.length >= FC_MAX) { $("fcMsg").textContent = "Limite de " + FC_MAX + " cartes atteinte."; return; }
    fcCards.push({ id: uidOf(), q: q.slice(0, 300), a: a.slice(0, 500), deck: d.slice(0, 30), box: 1, due: 0, star: false });
    bumpCount("fc", 1);
    fcSave(); $("fcQ").value = ""; $("fcA").value = ""; $("fcMsg").textContent = "Carte ajoutée."; fcDeckSel = d.slice(0, 30); fcRender(); renderHome(); $("fcQ").focus();
  });
  $("fcImport").addEventListener("click", () => {
    const d = $("fcDeckIn").value.trim() || fcDeckSel || "Général";
    let n = 0;
    $("fcBulk").value.split(/\r?\n/).forEach((line) => {
      const m = line.match(/^(.+?)\s*(?:;|\t| - | — | : )\s*(.+)$/);
      if (m && fcCards.length < FC_MAX) { fcCards.push({ id: uidOf(), q: m[1].trim().slice(0, 300), a: m[2].trim().slice(0, 500), deck: d.slice(0, 30), box: 1, due: 0, star: false }); n++; }
    });
    $("fcMsg").textContent = n ? "" + n + " carte" + (n > 1 ? "s" : "") + " importée" + (n > 1 ? "s" : "") + "." : "Aucune ligne reconnue : écris « question ; réponse » sur chaque ligne.";
    if (n) { bumpCount("fc", n); $("fcBulk").value = ""; fcSave(); fcDeckSel = d.slice(0, 30); fcRender(); renderHome(); }
  });
  $("fcReset").addEventListener("click", () => { fcCards.forEach((c) => { if (!fcDeckSel || c.deck === fcDeckSel) { c.box = 1; c.due = 0; } }); fcSave(); fcRender(); renderHome(); });
  document.addEventListener("keydown", (e) => {
    if (!$("flash").classList.contains("active") || /INPUT|TEXTAREA|SELECT/.test((e.target.tagName || ""))) return;
    if (e.key === " " || e.key === "Enter") { if (e.target.tagName === "BUTTON") return; e.preventDefault(); fcFlip(); }
    else if (fcShown && (e.key === "ArrowLeft" || e.key === "1")) fcAnswer(false);
    else if (fcShown && (e.key === "ArrowRight" || e.key === "2")) fcAnswer(true);
  });
  refreshers.flash = fcRender;
  fcRender();
})();

// ---------- Fiches de révision ----------
(() => {
  const panel = $("revsheet");
  if (!panel) return;
  const KEY = "clippo_revsheets", MAX = 30;
  const body = $("rfBody"), title = $("rfTitle"), sheet = $("rfSheet"), msg = $("rfMsg");
  const TEXT_COLORS = ["#1b2340", "#d62828", "#f77f00", "#2a9d4a", "#1d5fd6", "#7b3fe4", "#e0409a"];
  const HL_COLORS = ["#fff176", "#ffd6a5", "#ffadc8", "#b9f6ca", "#a7e0ff", "#d7c4ff"];
  const SYMS = {
    "Maths": "± × ÷ √ ∞ ≠ ≤ ≥ ≈ ≡ π ∑ ∫ ∆ ° ² ³ ⁿ ½ ¼ ¾ % ‰ ∈ ∉ ⊂ ∪ ∩ ∅ ∀ ∃ ∴ ∵ α β γ δ θ λ μ σ φ ω Ω",
    "Flèches": "→ ← ↑ ↓ ↔ ↕ ⇒ ⇐ ⇔ ⇨ ➜ ➤ ➔ ↩ ↪ ↗ ↘ ↙ ↖ ⟶ ⟵ ⟷ ⤴ ⤵ ▶ ◀ ▲ ▼",
    "Marques": "✓ ✔ ✗ ✘ ★ ☆ ✦ ✧ ❤ ♥ ♦ ♣ ♠ ● ○ ■ □ ◆ ◇ ① ② ③ ④ ⑤ ⑥ ⑦ ⑧ ⑨ ⑩ ❶ ❷ ❸ © ® ™ § ¶ † ‡ № ☎ ✎ ✂ ✉ ☀ ☁ ☂ ☘ ♻ ⚑ ⚐ ♪ ♫",
    "Révisions": "📌 📍 📚 📖 📝 ✏️ 🖍️ 🖊️ 💡 ⚠️ ❗ ❓ ✅ ❌ ⭐ 🌟 🔥 🎯 🧠 ⏰ ⏳ 📅 🔍 🏆 🥇 🔑 📊 📈 📉 💯 ➕ ➖ ✖️ ➗ 🔢 🧮 📐 📏 ☑️ 🔔 🚀 📎 🗂️ 📋 🔖 💬 👀 ✨",
    "Matières": "🧪 ⚗️ 🔬 🧬 🔭 ⚛️ 🌍 🗺️ 🌋 🌱 🌳 🐾 🦠 🧲 ⚡ 🔋 💻 ⌨️ 🖥️ 📡 🏛️ ⚖️ 📜 🏺 ⚔️ 👑 🇫🇷 🇬🇧 🇪🇸 🇩🇪 🎨 🎭 🎵 🎼 🎸 ⚽ 🏀 🏃 🥗 ❤️‍🩹 🫀 🦴 💰 🏦 🛒 📰",
    "Humeur": "😀 😃 😄 😅 😂 🙂 😉 😍 🤩 😎 🤓 🤔 🧐 😬 😱 😴 😭 😤 🥳 🤯 💪 👍 👎 👏 🙌 🙏 👋 🎉 🍀 🌈 ❤️ 💙 💜 💚 💛 🧡"
  };
  const BOXES = {
    def: ["rf-b-def", "Définition"], imp: ["rf-b-imp", "Important"], tip: ["rf-b-tip", "Astuce"], ex: ["rf-b-ex", "Exemple"]
  };
  const STARTER = `<h2>Mon premier titre</h2><p>Écris ton cours ici. <b>Sélectionne</b> un mot pour le <span style="background-color:#fff176">surligner</span>, le <span style="text-decoration-line:underline;text-decoration-style:wavy;text-decoration-color:#e0409a;text-decoration-thickness:2px;text-underline-offset:3px">souligner</span> ou changer sa <span style="font-family:Caveat;font-size:x-large">police</span>.</p><div class="rf-box rf-b-def"><b>Définition</b><br>Un bloc coloré pour les mots à retenir.</div><p><br></p><ul><li>Ajoute des symboles : → ≠ √</li><li>Et des émojis : </li></ul>`;

  let data = { cur: "", list: [] }, saved = null, timer = 0;
  const uid = () => "f" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  const say = (t, err) => { msg.textContent = t; msg.classList.toggle("error", !!err); };

  // ---- Nettoyage du HTML (liste blanche) : protège aussi les données importées par la sauvegarde ----
  const OK_TAGS = new Set(["DIV", "SPAN", "P", "BR", "B", "I", "U", "S", "STRIKE", "STRONG", "EM", "FONT", "H1", "H2", "H3", "UL", "OL", "LI", "MARK", "SUB", "SUP", "BLOCKQUOTE"]);
  const DROP = new Set(["SCRIPT", "STYLE", "IFRAME", "OBJECT", "EMBED", "TEMPLATE", "NOSCRIPT", "TEXTAREA", "SVG", "MATH", "LINK", "META", "TITLE", "HEAD"]);
  const OK_CSS = new Set(["color", "background-color", "background", "font-family", "font-size", "font-weight", "font-style", "text-decoration", "text-decoration-line", "text-decoration-style", "text-decoration-color", "text-decoration-thickness", "text-underline-offset", "text-align", "border", "border-radius", "padding", "letter-spacing"]);
  function cleanStyle(st) {
    return String(st).split(";").map((d) => d.trim()).filter((d) => {
      const i = d.indexOf(":");
      if (i < 1) return false;
      const prop = d.slice(0, i).trim().toLowerCase(), val = d.slice(i + 1).toLowerCase();
      return OK_CSS.has(prop) && !/url\(|expression|@import|\\|<|javascript/.test(val);
    }).join("; ");
  }
  function clean(html) {
    const doc = new DOMParser().parseFromString("<body>" + String(html) + "</body>", "text/html");
    const out = document.createElement("div");
    const walk = (src, dst) => {
      src.childNodes.forEach((n) => {
        if (n.nodeType === 3) { dst.appendChild(document.createTextNode(n.nodeValue)); return; }
        if (n.nodeType !== 1) return;
        if (DROP.has(n.tagName.toUpperCase())) return;
        if (!OK_TAGS.has(n.tagName)) { walk(n, dst); return; }
        const el = document.createElement(n.tagName.toLowerCase());
        const st = n.getAttribute("style"); if (st) { const c = cleanStyle(st); if (c) el.setAttribute("style", c); }
        const cl = n.getAttribute("class"); if (cl && /^rf-[\w-]+( rf-[\w-]+)*$/.test(cl)) el.setAttribute("class", cl);
        if (n.tagName === "FONT") {
          const col = n.getAttribute("color"), face = n.getAttribute("face"), size = n.getAttribute("size");
          if (col && /^#?[\w]{3,20}$/.test(col)) el.setAttribute("color", col);
          if (face && /^[\w ,'"-]{1,60}$/.test(face)) el.setAttribute("face", face);
          if (size && /^[1-7]$/.test(size)) el.setAttribute("size", size);
        }
        walk(n, el); dst.appendChild(el);
      });
    };
    walk(doc.body, out);
    return out.innerHTML;
  }

  // ---- Données ----
  function persist() { try { localStorage.setItem(KEY, JSON.stringify(data)); return true; } catch { return false; } }
  function cur() { return data.list.find((f) => f.id === data.cur) || data.list[0]; }
  function blank(t) { return { id: uid(), title: t || "Nouvelle fiche", html: "<p><br></p>", bg: "white", orient: "portrait" }; }
  function load() {
    try {
      const d = JSON.parse(localStorage.getItem(KEY) || "null");
      if (d && Array.isArray(d.list)) {
        data.list = d.list.filter((f) => f && typeof f.html === "string").slice(0, MAX).map((f) => ({
          id: String(f.id || uid()), title: String(f.title || "").slice(0, 80), html: clean(f.html),
          bg: ["white", "cream", "ruled", "grid", "pink", "blue", "green", "yellow", "dark"].includes(f.bg) ? f.bg : "white",
          orient: f.orient === "landscape" ? "landscape" : "portrait"
        }));
        data.cur = String(d.cur || "");
      }
    } catch { /* données par défaut */ }
    if (!data.list.length) { const f = blank("Ma première fiche"); f.html = STARTER; data.list = [f]; }
    if (!data.list.some((f) => f.id === data.cur)) data.cur = data.list[0].id;
  }
  function grab() { // écrit l'état de l'écran dans la fiche courante
    const f = cur(); if (!f) return;
    f.title = title.textContent.replace(/\s+/g, " ").trim().slice(0, 80);
    f.html = clean(body.innerHTML);
    f.bg = $("rfBg").value; f.orient = $("rfOrient").value;
  }
  function saveNow() { clearTimeout(timer); grab(); renderSel(); say(persist() ? "Enregistré." : "Enregistrement impossible : le stockage du navigateur est plein ou bloqué.", !persist()); }
  function changed() { clearTimeout(timer); say("…"); timer = setTimeout(saveNow, 500); }

  function pageRule(o) {
    let st = $("rfPage");
    if (!st) { st = document.createElement("style"); st.id = "rfPage"; document.head.appendChild(st); }
    st.textContent = `@page { size: A4 ${o}; margin: 0; }`;
  }
  function show(f) {
    data.cur = f.id;
    title.textContent = f.title; body.innerHTML = f.html || "<p><br></p>";
    $("rfBg").value = f.bg; $("rfOrient").value = f.orient;
    sheet.dataset.bg = f.bg; sheet.classList.toggle("land", f.orient === "landscape"); pageRule(f.orient);
    renderSel(); saved = null;
  }
  function renderSel() {
    const sel = $("rfSel"); sel.textContent = "";
    data.list.forEach((f) => { const o = document.createElement("option"); o.value = f.id; o.textContent = f.title || "Fiche sans titre"; sel.appendChild(o); });
    sel.value = data.cur;
  }
  $("rfSel").addEventListener("change", (e) => { saveNow(); const f = data.list.find((x) => x.id === e.target.value); if (f) { show(f); persist(); } });
  $("rfNew").addEventListener("click", () => {
    saveNow();
    if (data.list.length >= MAX) { say(`Limite de ${MAX} fiches atteinte.`, true); return; }
    const f = blank(); data.list.push(f); bumpCount("sheets", 1); show(f); persist(); title.focus();
  });
  $("rfDel").addEventListener("click", () => {
    if (!confirm("Supprimer cette fiche ?")) return;
    data.list = data.list.filter((f) => f.id !== data.cur);
    if (!data.list.length) data.list = [blank("Ma fiche")];
    show(data.list[0]); persist(); say("Fiche supprimée.");
  });
  // ---- Pont pour l'envoi vers le téléphone (code ou lien) ----
  window.clippoSheets = {
    list() { grab(); persist(); return data.list.map((f) => ({ id: f.id, title: f.title, html: f.html, bg: f.bg, orient: f.orient })); },
    add(arr) {
      grab();
      const plain = (h) => { const d = document.createElement("div"); d.innerHTML = h; return d.textContent.replace(/\s+/g, " ").trim(); };
      // la fiche d'exemple jamais modifiée laisse sa place aux fiches reçues
      if (arr.length && data.list.length === 1 && data.list[0].title === "Ma première fiche" && plain(data.list[0].html).includes("Écris ton cours ici")) data.list = [];
      let n = 0, last = null;
      arr.forEach((s) => {
        if (!s || typeof s.html !== "string" || data.list.length >= MAX) return;
        const html = clean(s.html), title = String(s.title || "").slice(0, 80);
        if (data.list.some((f) => f.title === title && plain(f.html) === plain(html))) return; // déjà là
        last = {
          id: uid(), title, html,
          bg: ["white", "cream", "ruled", "grid", "pink", "blue", "green", "yellow", "dark"].includes(s.bg) ? s.bg : "white",
          orient: s.orient === "landscape" ? "landscape" : "portrait"
        };
        data.list.push(last); n += 1;
      });
      if (last) { bumpCount("sheets", n); show(last); persist(); }
      return n;
    }
  };

  $("rfBg").addEventListener("change", (e) => { sheet.dataset.bg = e.target.value; changed(); });
  $("rfOrient").addEventListener("change", (e) => { sheet.classList.toggle("land", e.target.value === "landscape"); pageRule(e.target.value); changed(); });

  // ---- Sélection et commandes ----
  document.addEventListener("selectionchange", () => {
    const s = getSelection();
    if (s.rangeCount && body.contains(s.anchorNode) && body.contains(s.focusNode)) saved = s.getRangeAt(0).cloneRange();
  });
  function restore() {
    body.focus({ preventScroll: true });
    const s = getSelection();
    s.removeAllRanges();
    if (saved && body.contains(saved.commonAncestorContainer)) s.addRange(saved);
    else { const r = document.createRange(); r.selectNodeContents(body); r.collapse(false); s.addRange(r); }
  }
  function exec(cmd, val) {
    restore();
    try { document.execCommand("styleWithCSS", false, true); } catch { /* ignoré */ }
    document.execCommand(cmd, false, val);
    changed();
  }
  const needText = () => { const s = getSelection(); if (!s.rangeCount || s.isCollapsed) { say("Sélectionne d'abord du texte dans ta fiche.", true); return false; } return true; };

  // Les boutons ne volent pas la sélection
  $("rfBar").addEventListener("mousedown", (e) => { if (e.target.closest("button")) e.preventDefault(); });
  $("rfBar").querySelectorAll("[data-cmd]").forEach((b) => b.addEventListener("click", () => exec(b.dataset.cmd)));
  $("rfFont").addEventListener("change", (e) => { if (e.target.value) { restore(); if (needText()) exec("fontName", e.target.value); else { exec("fontName", e.target.value); } } e.target.value = ""; });
  $("rfSize").addEventListener("change", (e) => { if (e.target.value) exec("fontSize", e.target.value); e.target.value = ""; });
  $("rfBlock").addEventListener("change", (e) => { if (e.target.value) exec("formatBlock", "<" + e.target.value + ">"); e.target.value = ""; });

  const mkSw = (host, colors, fn, label) => {
    colors.forEach((c) => {
      const b = document.createElement("button");
      b.type = "button"; b.className = "rf-sw"; b.style.background = c; b.setAttribute("aria-label", label + " " + c); b.title = label;
      b.addEventListener("click", () => fn(c)); host.appendChild(b);
    });
  };
  mkSw($("rfColors"), TEXT_COLORS, (c) => exec("foreColor", c), "Couleur du texte");
  mkSw($("rfHl"), HL_COLORS, (c) => exec("hiliteColor", c), "Surligner en");
  $("rfColor").addEventListener("input", (e) => exec("foreColor", e.target.value));
  $("rfHlOff").addEventListener("click", () => exec("hiliteColor", "transparent"));

  // Soulignement stylé et encadré : on enveloppe la sélection (action annulable avec ↶)
  function wrapSel(style) {
    restore();
    if (!needText()) return;
    const r = getSelection().getRangeAt(0), tmp = document.createElement("div");
    tmp.appendChild(r.cloneContents());
    document.execCommand("insertHTML", false, `<span style="${style}">${tmp.innerHTML}</span>`);
    changed();
  }
  $("rfUlBtn").addEventListener("click", () => wrapSel(`text-decoration-line:underline;text-decoration-style:${$("rfUl").value};text-decoration-color:${$("rfUlColor").value};text-decoration-thickness:2px;text-underline-offset:3px`));
  $("rfBox").addEventListener("click", () => wrapSel(`border:2px solid ${$("rfUlColor").value};border-radius:6px;padding:0 4px`));

  // Blocs colorés
  $("rfBar").querySelectorAll("[data-box]").forEach((b) => b.addEventListener("click", () => {
    const [cls, label] = BOXES[b.dataset.box];
    restore();
    document.execCommand("insertHTML", false, `<div class="rf-box ${cls}"><b>${label}</b><br>Écris ici…</div><p><br></p>`);
    changed();
  }));

  // Symboles et émojis
  let catName = "Révisions";
  function renderSyms() {
    const cats = $("rfCats"), grid = $("rfSyms");
    cats.textContent = ""; grid.textContent = "";
    Object.keys(SYMS).forEach((k) => {
      const b = document.createElement("button");
      b.type = "button"; b.textContent = k; b.className = k === catName ? "active" : ""; b.setAttribute("role", "tab"); b.setAttribute("aria-selected", String(k === catName));
      b.addEventListener("click", () => { catName = k; renderSyms(); });
      cats.appendChild(b);
    });
    SYMS[catName].split(" ").forEach((s) => {
      const b = document.createElement("button");
      b.type = "button"; b.textContent = s; b.setAttribute("aria-label", "Insérer " + s);
      b.addEventListener("mousedown", (e) => e.preventDefault());
      b.addEventListener("click", () => { restore(); document.execCommand("insertText", false, s); changed(); });
      grid.appendChild(b);
    });
  }

  // Saisie : titre sur une ligne, collage en texte brut, pas de glisser-déposer de contenu externe
  title.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); body.focus(); } });
  const plain = (e) => { e.preventDefault(); const t = (e.clipboardData || window.clipboardData).getData("text/plain"); document.execCommand("insertText", false, e.target === title ? t.replace(/\s+/g, " ") : t); };
  title.addEventListener("paste", plain); body.addEventListener("paste", plain);
  body.addEventListener("drop", (e) => e.preventDefault()); title.addEventListener("drop", (e) => e.preventDefault());
  body.addEventListener("input", changed); title.addEventListener("input", changed);
  window.addEventListener("pagehide", () => { if (window.__restoring) return; try { grab(); persist(); } catch { /* ignoré */ } });

  // PDF : on imprime uniquement la fiche (règles @media print dans le CSS)
  $("rfPdf").addEventListener("click", () => {
    saveNow();
    const old = document.title;
    document.title = (title.textContent.trim() || "Fiche de révision") + " - Clippo";
    const back = () => { document.title = old; window.removeEventListener("afterprint", back); };
    window.addEventListener("afterprint", back);
    setTimeout(() => { window.print(); }, 60);
  });

  load(); show(cur()); renderSyms(); say("");
  if (window.innerWidth < 700) { const d = panel.querySelector(".rf-sym"); if (d) d.open = false; }
})();


// ---------- Envoyer les fiches sur le téléphone ----------
(() => {
  const box = $("rfSend");
  if (!box) return;
  const PRE = "CLP1-", MAX_CODE = 3000000, MAX_OUT = 6000000;
  const msg = $("txMsg"), say = (t, err) => { msg.textContent = t; msg.classList.toggle("error", !!err); };
  const toB64 = (bytes) => {
    let s = "";
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  };
  const fromB64 = (str) => {
    const s = str.replace(/-/g, "+").replace(/_/g, "/");
    const bin = atob(s + "=".repeat((4 - (s.length % 4)) % 4));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  };
  async function squeeze(bytes) {
    return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer());
  }
  async function inflate(bytes) {
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
    const parts = []; let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > MAX_OUT) { reader.cancel(); throw new Error("big"); }
      parts.push(value);
    }
    const all = new Uint8Array(total); let o = 0;
    parts.forEach((p) => { all.set(p, o); o += p.length; });
    return all;
  }
  async function encode(sheets) {
    const bytes = new TextEncoder().encode(JSON.stringify({ v: 1, s: sheets.map((f) => ({ t: f.title, h: f.html, b: f.bg, o: f.orient })) }));
    if ("CompressionStream" in window) return PRE + "z" + toB64(await squeeze(bytes));
    return PRE + "r" + toB64(bytes);
  }
  async function decode(code) {
    let c = String(code).trim();
    const k = c.indexOf("code=");
    if (k >= 0) c = c.slice(k + 5);
    c = c.replace(/\s+/g, "");
    if (c.length > MAX_CODE || !c.startsWith(PRE)) throw new Error("fmt");
    const kind = c[PRE.length], raw = fromB64(c.slice(PRE.length + 1));
    let bytes;
    if (kind === "z") { if (!("DecompressionStream" in window)) throw new Error("nodec"); bytes = await inflate(raw); }
    else if (kind === "r") bytes = raw;
    else throw new Error("fmt");
    const d = JSON.parse(new TextDecoder().decode(bytes));
    if (!d || !Array.isArray(d.s)) throw new Error("fmt");
    return d.s.slice(0, 30).map((x) => ({ title: x && x.t, html: x && x.h, bg: x && x.b, orient: x && x.o })).filter((x) => typeof x.html === "string");
  }
  async function copy(text, ok) {
    try { await navigator.clipboard.writeText(text); say(ok); }
    catch { const t = $("txCode"); t.focus(); t.select(); say("Sélectionné : fais « Copier » sur ton téléphone ou ton clavier."); }
  }

  // lecture des fiches : via le pont, sinon directement dans le stockage
  function allSheets() {
    if (window.clippoSheets) return window.clippoSheets.list();
    try { window.dispatchEvent(new Event("pagehide")); } catch { /* ignoré */ }
    const d = JSON.parse(localStorage.getItem("clippo_revsheets") || "null");
    return d && Array.isArray(d.list) ? d.list.filter((f) => f && typeof f.html === "string") : [];
  }
  let link = "";
  $("txMake").addEventListener("click", async () => {
    try {
      const all = allSheets();
      const selEl = $("rfSel"), cur = selEl ? selEl.value : (all[0] && all[0].id);
      const sheets = $("txScope").value === "all" ? all : all.filter((f) => f.id === cur);
      if (!sheets.length) { say("Aucune fiche à envoyer.", true); return; }
      const code = await encode(sheets);
      link = location.origin + location.pathname + "#code=" + code;
      $("txCode").value = code; $("txOut").hidden = false;
      $("txCopyLink").hidden = link.length > 8000;
      say(sheets.length + " fiche" + (sheets.length > 1 ? "s" : "") + " prête" + (sheets.length > 1 ? "s" : "") + " ! " + (link.length > 8000 ? "Le lien serait trop long : envoie le code." : "Copie le lien ou le code."));
    } catch (e) { say("Impossible de créer le code (" + ((e && e.message) || "erreur") + ").", true); }
  });
  $("txCopyCode").addEventListener("click", () => copy($("txCode").value, "Code copié"));
  $("txCopyLink").addEventListener("click", () => copy(link, "Lien copié"));

  async function doImport(code, fromLink) {
    try {
      const sheets = await decode(code);
      if (!sheets.length) throw new Error("fmt");
      if (!window.clippoSheets) throw new Error("bridge");
      const n = window.clippoSheets.add(sheets);
      box.open = true;
      say(n ? "" + n + " fiche" + (n > 1 ? "s ajoutées" : " ajoutée") + " sur cet appareil." : "Ces fiches sont déjà sur cet appareil.");
      if (fromLink) openTab("revsheet");
      return true;
    } catch (e) {
      box.open = true;
      say(e && e.message === "bridge" ? "Mise à jour incomplète : le bloc « Pont » (étape 2) manque dans app.js." : e && e.message === "nodec" ? "Ton navigateur est trop ancien pour lire ce code." : "Code invalide : copie-le en entier, depuis « CLP1- » jusqu'à la fin.", true);
      return false;
    }
  }
  $("txImport").addEventListener("click", async () => { if (await doImport($("txIn").value, false)) $("txIn").value = ""; });

  // lien reçu : #code=CLP1-…
  const startHash = typeof START_HASH === "string" ? START_HASH : location.hash;
  if (startHash.startsWith("#code=")) doImport(startHash.slice(1), true);
})();

// ---------- Quiz de révision ----------
(() => {
  const panel = $("revquiz");
  if (!panel) return;
  const SRC_KEY = "clippo_revsheets", STAT_KEY = "clippo_quizstats";
  const sel = $("rqSel"), info = $("rqInfo"), best = $("rqBest");
  const setup = $("rqSetup"), play = $("rqPlay"), end = $("rqEnd");
  const optsBox = $("rqOpts"), freeBox = $("rqFree"), input = $("rqIn"), fb = $("rqFb");
  const nextBtn = $("rqNext"), forceBtn = $("rqForce"), checkBtn = $("rqCheck");
  let mode = "mix", count = 10, facts = [], quiz = [], qi = 0, results = [], answered = false, lastLen = 0, lastSet = null;

  const STOP = new Set("le la les un une des du de d l et ou mais donc or ni car que qui quoi dont ou au aux ce cet cette ces se sa son ses leur leurs en dans sur sous par pour avec sans est sont etre a ont avoir il elle ils elles on nous vous je tu y ne pas plus tres aussi comme quand lorsque si alors cela ca ceci c s n m t qu the of and to in is are".split(" "));
  const LABELS = new Set(["exemple", "exemples", "ex", "astuce", "important", "definition", "remarque", "note", "attention", "a retenir", "retenir", "rappel", "conseil", "formule", "propriete", "regle"]);
  const PRON = new Set(["il", "elle", "ils", "elles", "on", "ce", "cela", "ca", "ceci", "nous", "je", "tu", "vous", "c", "ici", "cette", "ces", "cet"]);
  const norm = (s) => (typeof fcNorm === "function" ? fcNorm(s) : s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim());
  const shuffle = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const clean = (s) => s.replace(/[\p{Extended_Pictographic}️‍]/gu, "").replace(/\s+/g, " ").trim();
  const lead = (s) => s.replace(/^[^\p{L}\p{N}«"(]+/u, "").trim();
  const clip = (s, n) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);
  const words = (s) => s.split(/\s+/).filter(Boolean);
  function say(el, msg) { el.textContent = msg; }

  // ----- lecture des fiches -----
  function readSheets() {
    try {
      const d = JSON.parse(localStorage.getItem(SRC_KEY) || "null");
      if (d && Array.isArray(d.list)) return { cur: d.cur, list: d.list.filter((x) => x && typeof x.html === "string") };
    } catch { /* ignoré */ }
    return { cur: null, list: [] };
  }
  function flush() { try { window.dispatchEvent(new Event("pagehide")); } catch { /* ignoré */ } }

  // ----- HTML de la fiche -> lignes avec mots mis en valeur -----
  function toLines(html) {
    const doc = new DOMParser().parseFromString(html || "", "text/html");
    const lines = [];
    let cur = null;
    const open = (box) => { cur = { t: "", em: [], box: box || null, head: false }; lines.push(cur); };
    const isEm = (el) => {
      const tag = el.tagName, st = el.getAttribute("style") || "";
      return tag === "B" || tag === "STRONG" || tag === "U" || tag === "MARK" || /background/i.test(st) || /underline/i.test(st) || /border/i.test(st);
    };
    const walk = (node, box, em) => {
      if (node.nodeType === 3) {
        if (!cur) open(box);
        const t = node.nodeValue.replace(/\s+/g, " ");
        if (em && t.trim()) { const last = cur.em[cur.em.length - 1]; if (cur._emOpen) cur.em[cur.em.length - 1] += t; else cur.em.push(t); cur._emOpen = true; } else if (t.trim()) cur._emOpen = false;
        cur.t += t; return;
      }
      if (node.nodeType !== 1) return;
      const tag = node.tagName;
      if (tag === "BR") { cur = null; return; }
      if (tag === "SCRIPT" || tag === "STYLE") return;
      const block = /^(DIV|P|LI|H1|H2|H3|H4|UL|OL|BLOCKQUOTE|TABLE|TR)$/.test(tag);
      let b = box;
      if (node.classList && node.classList.contains("rf-box")) b = node.classList.contains("rf-b-def") ? "def" : "box";
      if (block) cur = null;
      if (/^H[1-4]$/.test(tag)) { open(b); cur.head = true; }
      const e = em || isEm(node);
      node.childNodes.forEach((c) => { if (c.nodeType === 1 && /^(BR)$/.test(c.tagName)) cur = null; else walk(c, b, e); });
      if (block) cur = null;
    };
    walk(doc.body, null, false);
    return lines.map((l) => {
      const t = clean(lead(l.t));
      const ems = l.em.map((x) => clean(x)).filter((x) => x.length >= 2);
      return { t, em: ems, box: l.box, head: l.head };
    }).filter((l) => l.t.length > 1);
  }

  // ----- lignes -> faits (définitions et phrases à trous) -----
  function extract(html) {
    const lines = toLines(html), out = [], seen = new Set(), weak = [];
    const add = (f, arr) => { const k = norm(f.type === "def" ? f.term : f.text); if (!k || seen.has(k)) return; seen.add(k); (arr || out).push(f); };
    lines.forEach((l) => {
      const t = l.t;
      if (LABELS.has(norm(t))) return;
      let m = t.match(/^(.{3,60}?)\s*(?::|=|→|➜|⇒|—|–| - )\s*(.{6,})$/u);
      if (m) {
        const term = clean(lead(m[1])), def = m[2].trim();
        if (term && !LABELS.has(norm(term)) && words(term).length <= 7 && /\p{L}/u.test(term) && (words(def).length >= 2 || def.length >= 8) && !/^\d+$/.test(term)) {
          add({ type: "def", term, def, src: t }); return;
        }
        if (LABELS.has(norm(term)) && def.length >= 12) { // « Exemple : … » ne donne pas de question de définition
          if (words(def).length >= 5) addCloze(def, [], weak);
          return;
        }
      }
      m = t.match(/^(.{2,50}?)\s+(?:est|sont|désigne|désignent|signifie|correspond à|représente|se définit comme|c'est)\s+(.{8,})$/iu);
      if (m && !l.head) {
        const term = clean(m[1]), wc = words(term).length;
        if (wc <= 4 && !PRON.has(norm(term).split(" ")[0]) && term.length >= 3 && (l.box === "def" || wc <= 3 || l.em.some((e) => norm(term).includes(norm(e))))) {
          add({ type: "def", term, def: m[2].trim(), src: t }); return;
        }
      }
      if (l.head || words(t).length < 5) return;
      addCloze(t, l.em, weak);
    });
    function addCloze(text, ems, arr) {
      const cand = ems.filter((e) => words(e).length <= 4 && e.length <= 40 && norm(e) !== norm(text) && text.includes(e));
      if (cand.length) { const a = cand[0]; add({ type: "cloze", text: text.replace(a, "_____"), answer: a, src: text }); return; }
      const ws = words(text).map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "")).filter((w) => w.length >= 6 && !STOP.has(norm(w)));
      if (ws.length && words(text).length >= 6) {
        const a = ws.sort((x, y) => y.length - x.length)[0];
        add({ type: "cloze", text: text.replace(a, "_____"), answer: a, src: text, weak: true }, arr);
      }
    }
    return out.concat(weak).slice(0, 80);
  }

  // ----- fabrication des questions -----
  function pickDistractors(correct, pool, n, like) {
    const key = norm(correct), seenK = new Set([key]), res = [];
    const sorted = shuffle(pool).sort((a, b) => Math.abs(a.length - like) - Math.abs(b.length - like) + (Math.random() - 0.5) * 6);
    for (const p of sorted) { const k = norm(p); if (!k || seenK.has(k)) continue; seenK.add(k); res.push(p); if (res.length >= n) break; }
    return res;
  }
  function build(factsPool, n, qmode) {
    const terms = [], defs = [];
    factsPool.forEach((f) => { if (f.type === "def") { terms.push(f.term); defs.push(f.def); } else terms.push(f.answer); });
    const chosen = shuffle(factsPool.filter((f) => !f.weak)).concat(shuffle(factsPool.filter((f) => f.weak)));
    const pickN = n > 0 ? Math.min(n, chosen.length) : chosen.length;
    const list = shuffle(chosen.slice(0, pickN));
    return list.map((f) => {
      let kind = qmode === "mcq" ? "mcq" : qmode === "free" ? "free" : (Math.random() < 0.5 ? "mcq" : "free");
      if (f.type === "def") {
        const dir = Math.random() < 0.5 ? "td" : "dt"; // terme -> définition, ou définition -> terme
        if (dir === "td") {
          const q = { kind, f, prompt: "Quelle est la définition de « " + f.term + " » ?", sub: "Définition", expected: f.def, grade: "kw" };
          if (kind === "mcq") {
            const d = pickDistractors(f.def, defs, 3, f.def.length);
            if (d.length < 1) { q.kind = "free"; } else { q.options = shuffle([f.def, ...d]); }
          }
          return q;
        }
        const q = { kind, f, prompt: "De quoi parle-t-on ?  « " + clip(f.def, 220) + " »", sub: "Retrouve le mot", expected: f.term, grade: "exact" };
        if (kind === "mcq") {
          const d = pickDistractors(f.term, terms, 3, f.term.length);
          if (d.length < 1) q.kind = "free"; else q.options = shuffle([f.term, ...d]);
        }
        return q;
      }
      const q = { kind, f, prompt: f.text, sub: "Complète la phrase", expected: f.answer, grade: "exact" };
      if (kind === "mcq") {
        const d = pickDistractors(f.answer, terms, 3, f.answer.length);
        if (d.length < 1) q.kind = "free"; else q.options = shuffle([f.answer, ...d]);
      }
      return q;
    });
  }

  // ----- correction -----
  function keywords(s) { return [...new Set(norm(s).split(" ").filter((w) => w.length >= 4 && !STOP.has(w)))]; }
  function grade(q, given) {
    const g = norm(given);
    if (!g) return { ok: false, near: false };
    if (q.grade === "exact") {
      const ok = fcIsRight(q.expected, given) || (norm(q.expected).length >= 4 && ` ${g} `.includes(` ${norm(q.expected)} `) && g.split(" ").length <= norm(q.expected).split(" ").length + 2);
      return { ok, near: false };
    }
    const kw = keywords(q.expected);
    if (!kw.length) return { ok: fcIsRight(q.expected, given), near: false };
    const hit = kw.filter((w) => g.includes(w.length > 6 ? w.slice(0, w.length - 2) : w)).length, r = hit / kw.length;
    return { ok: r >= 0.6, near: r >= 0.35 && r < 0.6 };
  }

  // ----- écrans -----
  function show(which) { setup.hidden = which !== "setup"; play.hidden = which !== "play"; end.hidden = which !== "end"; }
  function fiche() { const d = readSheets(); return d.list.find((x) => x.id === sel.value) || d.list[0] || null; }
  function stats() { try { const d = JSON.parse(localStorage.getItem(STAT_KEY) || "{}"); return d && typeof d === "object" ? d : {}; } catch { return {}; } }
  function saveStat(id, pct) {
    const d = stats(); const s = d[id] || { best: 0, plays: 0 };
    s.plays += 1; s.best = Math.max(s.best, pct); s.last = pct; d[id] = s;
    bumpCount("quiz", 1);
    try { localStorage.setItem(STAT_KEY, JSON.stringify(d)); } catch { /* ignoré */ }
  }

  function refresh() {
    flush();
    const d = readSheets(), keep = sel.value;
    sel.innerHTML = "";
    d.list.forEach((x, i) => { const o = document.createElement("option"); o.value = x.id; o.textContent = (x.title || "").trim() || "Fiche " + (i + 1); sel.appendChild(o); });
    const want = lastSet || keep || d.cur;
    if (want && d.list.some((x) => x.id === want)) sel.value = want;
    lastSet = null;
    if (!d.list.length) { info.textContent = "Tu n'as pas encore de fiche. Crée-en une dans l'onglet « Fiches de révision »."; info.className = "rq-info warn"; $("rqStart").disabled = true; best.textContent = ""; return; }
    updateInfo();
  }
  function updateInfo() {
    const f = fiche();
    facts = f ? extract(f.html) : [];
    const strong = facts.filter((x) => !x.weak).length;
    $("rqStart").disabled = facts.length < 1;
    if (!facts.length) {
      info.className = "rq-info warn";
      info.textContent = "Cette fiche est trop courte pour faire un quiz. Écris quelques phrases ou des définitions (« Mot : explication ») dans l'onglet « Fiches de révision ».";
    } else {
      info.className = "rq-info";
      info.textContent = "" + facts.length + " question" + (facts.length > 1 ? "s" : "") + " possible" + (facts.length > 1 ? "s" : "") + " sur cette fiche" + (strong < facts.length ? " (dont " + (facts.length - strong) + " plus libre" + (facts.length - strong > 1 ? "s" : "") + ")" : "") + ".";
    }
    const st = f ? stats()[f.id] : null;
    best.textContent = st ? "Meilleur score : " + st.best + " %  ·  Dernier : " + st.last + " %  ·  " + st.plays + " partie" + (st.plays > 1 ? "s" : "") : "";
  }

  function start(questions) {
    quiz = questions; qi = 0; results = [];
    if (!quiz.length) return;
    show("play"); renderQ();
  }
  function renderQ() {
    const q = quiz[qi]; answered = false;
    $("rqCnt").textContent = "Question " + (qi + 1) + " / " + quiz.length;
    $("rqScore").textContent = results.filter((r) => r.ok).length + " juste" + (results.filter((r) => r.ok).length > 1 ? "s" : "");
    $("rqBarFill").style.width = (qi / quiz.length) * 100 + "%";
    $("rqKind").textContent = (q.kind === "mcq" ? "QCM · " : "Réponse libre · ") + q.sub;
    $("rqQ").textContent = q.prompt;
    fb.hidden = true; fb.className = "rq-fb"; fb.textContent = "";
    nextBtn.hidden = true; forceBtn.hidden = true;
    optsBox.innerHTML = "";
    if (q.kind === "mcq") {
      freeBox.hidden = true; optsBox.hidden = false;
      q.options.forEach((o, i) => {
        const b = document.createElement("button");
        b.type = "button"; b.className = "rq-opt"; b.dataset.i = String(i);
        const k = document.createElement("kbd"); k.textContent = String(i + 1);
        const sp = document.createElement("span"); sp.textContent = o;
        b.append(k, sp);
        b.addEventListener("click", () => pickOpt(i));
        optsBox.appendChild(b);
      });
    } else {
      optsBox.hidden = true; freeBox.hidden = false;
      input.value = ""; input.disabled = false; checkBtn.disabled = false;
      setTimeout(() => { try { input.focus({ preventScroll: true }); } catch { /* ignoré */ } }, 30);
    }
  }
  function record(q, given, ok, near) {
    answered = true;
    results.push({ q, given, ok });
    const good = ok;
    fb.hidden = false;
    fb.className = "rq-fb " + (good ? "ok" : near ? "near" : "ko");
    fb.textContent = "";
    const h = document.createElement("strong");
    h.textContent = good ? "Bonne réponse !" : near ? "Presque !" : "Raté";
    fb.appendChild(h);
    if (!good) {
      const p = document.createElement("span"); p.textContent = "Réponse attendue : " + q.expected; fb.appendChild(p);
      forceBtn.hidden = q.kind === "mcq";
    }
    if (q.f && q.f.src && q.f.src !== q.expected) { const s = document.createElement("small"); s.textContent = "Dans ta fiche : " + clip(q.f.src, 200); fb.appendChild(s); }
    $("rqScore").textContent = results.filter((r) => r.ok).length + " juste" + (results.filter((r) => r.ok).length > 1 ? "s" : "");
    $("rqBarFill").style.width = ((qi + 1) / quiz.length) * 100 + "%";
    nextBtn.hidden = false; nextBtn.textContent = qi + 1 >= quiz.length ? "Voir mon score" : "Suivante";
    setTimeout(() => { try { nextBtn.focus({ preventScroll: true }); } catch { /* ignoré */ } }, 30);
  }
  function pickOpt(i) {
    if (answered) return;
    const q = quiz[qi], right = q.options.indexOf(q.expected);
    optsBox.querySelectorAll(".rq-opt").forEach((b, k) => { b.disabled = true; b.classList.toggle("right", k === right); b.classList.toggle("wrong", k === i && k !== right); });
    record(q, q.options[i], i === right, false);
  }
  function submitFree() {
    if (answered) return;
    const q = quiz[qi], given = input.value.trim();
    if (!given) { input.focus(); return; }
    input.disabled = true; checkBtn.disabled = true;
    const g = grade(q, given);
    record(q, given, g.ok, g.near);
  }
  function next() {
    if (!answered) return;
    if (qi + 1 >= quiz.length) return finish();
    qi += 1; renderQ();
  }
  function finish() {
    const ok = results.filter((r) => r.ok).length, n = results.length, pct = n ? Math.round((ok / n) * 100) : 0;
    const f = fiche(); if (f) saveStat(f.id, pct);
    show("end");
    $("rqEmoji").textContent = pct === 100 ? "Sans faute" : pct >= 80 ? "Très bien" : pct >= 50 ? "Pas mal" : "À retravailler";
    $("rqFinalScore").textContent = ok + " / " + n + "  (" + pct + " %)";
    $("rqFinalMsg").textContent = pct === 100 ? "Sans faute, bravo !" : pct >= 80 ? "Très bien, tu maîtrises ta fiche." : pct >= 50 ? "C'est bien parti, relis les erreurs et recommence." : "Pas de panique : relis ta fiche puis retente ta chance.";
    const miss = results.filter((r) => !r.ok), box = $("rqMiss");
    box.innerHTML = "";
    $("rqRetry").hidden = !miss.length; $("rqToFc").hidden = !miss.length;
    $("rqEndMsg").textContent = "";
    if (miss.length) {
      const h = document.createElement("h3"); h.textContent = "À revoir (" + miss.length + ")"; box.appendChild(h);
      miss.forEach((r) => {
        const d = document.createElement("div"); d.className = "rq-m";
        const q = document.createElement("b"); q.textContent = clip(r.q.prompt, 160);
        const a = document.createElement("span"); a.textContent = "Réponse : " + clip(r.q.expected, 200);
        d.append(q, a);
        if (r.given) { const g = document.createElement("em"); g.textContent = "Ta réponse : " + clip(r.given, 120); d.appendChild(g); }
        box.appendChild(d);
      });
    }
    $("rqBarFill").style.width = "100%";
  }

  // ----- erreurs -> flashcards -----
  function toFlashcards() {
    const miss = results.filter((r) => !r.ok);
    if (!miss.length) return;
    try {
      const deck = (fiche() && (fiche().title || "").trim().slice(0, 30)) || "Quiz";
      const have = new Set(fcCards.map((c) => norm(c.q)));
      let added = 0;
      miss.forEach((r) => {
        const f = r.q.f; let q, a;
        if (f.type === "def") { q = f.term; a = f.def; } else { q = f.text; a = f.answer; }
        if (have.has(norm(q)) || fcCards.length >= FC_MAX) return;
        have.add(norm(q));
        fcCards.unshift({ id: "q" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), q: q.slice(0, 200), a: a.slice(0, 300), known: false, star: false, deck, box: 1, due: 0 });
        added += 1;
      });
      bumpCount("fc", added);
      fcSave(); fcRender();
      $("rqEndMsg").textContent = added ? "" + added + " flashcard" + (added > 1 ? "s ajoutées" : " ajoutée") + " dans le paquet « " + deck + " »." : "Ces cartes sont déjà dans tes flashcards.";
    } catch { $("rqEndMsg").textContent = "Impossible d'ajouter les flashcards."; }
  }

  // ----- événements -----
  [["rqMode", (v) => { mode = v; }], ["rqCount", (v) => { count = parseInt(v, 10) || 0; }]].forEach(([id, fn]) => {
    $(id).querySelectorAll(".chip").forEach((c) => c.addEventListener("click", () => {
      $(id).querySelectorAll(".chip").forEach((x) => x.classList.toggle("active", x === c)); fn(c.dataset.v);
    }));
  });
  sel.addEventListener("change", updateInfo);
  $("rqStart").addEventListener("click", () => { const f = fiche(); if (!f) return; facts = extract(f.html); start(build(facts, count, mode)); });
  $("rqEdit").addEventListener("click", () => { const f = fiche(); const rs = $("rfSel"); if (f && rs) { rs.value = f.id; rs.dispatchEvent(new Event("change")); } openTab("revsheet"); });
  checkBtn.addEventListener("click", submitFree);
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); submitFree(); } });
  nextBtn.addEventListener("click", next);
  forceBtn.addEventListener("click", () => {
    const r = results[results.length - 1]; if (!r || r.ok) return;
    r.ok = true; forceBtn.hidden = true;
    fb.className = "rq-fb ok"; fb.firstChild.textContent = "Compté comme juste";
    $("rqScore").textContent = results.filter((x) => x.ok).length + " justes";
  });
  $("rqQuit").addEventListener("click", () => { if (results.length >= 2) finish(); else { show("setup"); refresh(); } });
  $("rqAgain").addEventListener("click", () => { const f = fiche(); if (f) start(build(extract(f.html), count, mode)); });
  $("rqRetry").addEventListener("click", () => {
    const miss = results.filter((r) => !r.ok).map((r) => r.q.f);
    if (miss.length) start(build(miss, 0, mode));
  });
  $("rqToFc").addEventListener("click", toFlashcards);
  $("rqBack").addEventListener("click", () => { show("setup"); refresh(); });
  document.addEventListener("keydown", (e) => {
    if (!panel.classList.contains("active") || play.hidden) return;
    if (e.target === input) return;
    if (e.key >= "1" && e.key <= "9" && !answered && quiz[qi] && quiz[qi].kind === "mcq") { const i = parseInt(e.key, 10) - 1; if (i < quiz[qi].options.length) pickOpt(i); }
    else if (e.key === "Enter" && answered) { e.preventDefault(); next(); }
  });

  // bouton « Faire un quiz » dans l'onglet Fiches
  const acts = document.querySelector("#revsheet .rf-actions");
  if (acts && !$("rfQuiz")) {
    const b = document.createElement("button");
    b.id = "rfQuiz"; b.type = "button"; b.className = "ghost-btn"; b.textContent = "Faire un quiz sur cette fiche";
    b.addEventListener("click", () => {
      flush();
      try { const d = JSON.parse(localStorage.getItem(SRC_KEY) || "null"); if (d && d.cur) lastSet = d.cur; } catch { /* ignoré */ }
      show("setup"); openTab("revquiz");
    });
    acts.appendChild(b);
  }

  // à chaque ouverture de l'onglet : relit les fiches
  let wasActive = false;
  new MutationObserver(() => {
    const on = panel.classList.contains("active");
    if (on && !wasActive && play.hidden) { show(end.hidden ? "setup" : "end"); if (end.hidden) refresh(); }
    wasActive = on;
  }).observe(panel, { attributes: true, attributeFilter: ["class"] });
  window.__quizKit = { extract, build, sheets: () => { flush(); return readSheets(); } };
  refresh();
})();


/* ---------- Devoirs et choses à faire ---------- */
const TASK_KEY = "clippo_tasks", TASK_MAX = 200;
let tasks = (store.get(TASK_KEY, []) || []).filter((t) => t && typeof t.text === "string").slice(0, TASK_MAX).map((t) => ({ id: String(t.id || uidOf()), text: t.text.slice(0, 140), subject: String(t.subject || "").slice(0, 30), date: validIso(t.date) ? t.date : "", done: !!t.done }));
let taskFilter = "todo";
const taskSave = () => store.set(TASK_KEY, tasks);
function taskRows(list, target, small) {
  target.innerHTML = "";
  list.forEach((t) => {
    const w = dateLabel(t.date);
    const row = document.createElement("div"); row.className = "item " + (t.done ? "done" : w.cls);
    const ck = document.createElement("button"); ck.type = "button"; ck.className = "ck"; ck.setAttribute("aria-label", t.done ? "Remettre à faire" : "Marquer comme fait"); ck.textContent = t.done ? "✓" : "";
    ck.addEventListener("click", () => { t.done = !t.done; taskSave(); renderTasks(); renderHome(); });
    const mid = document.createElement("div"); mid.className = "item-mid";
    const b = document.createElement("b"); b.textContent = t.text;
    const s = document.createElement("span"); s.textContent = (t.subject ? "" + t.subject + " · " : "") + w.label;
    mid.append(b, s); row.append(ck, mid);
    if (!small) { const del = document.createElement("button"); del.type = "button"; del.className = "icon-x"; del.setAttribute("aria-label", "Supprimer"); del.textContent = "×"; del.addEventListener("click", () => { tasks = tasks.filter((x) => x !== t); taskSave(); renderTasks(); renderHome(); }); row.appendChild(del); }
    target.appendChild(row);
  });
}
function renderTasks() {
  const list = $("taskList"); if (!list) return;
  const open = tasks.filter((t) => !t.done), done = tasks.filter((t) => t.done);
  $("taskTodoBtn").textContent = "À faire (" + open.length + ")"; $("taskDoneBtn").textContent = "Terminés (" + done.length + ")";
  $("taskTodoBtn").classList.toggle("active", taskFilter === "todo"); $("taskDoneBtn").classList.toggle("active", taskFilter === "done");
  const shown = (taskFilter === "todo" ? open : done).slice().sort((a, b) => dateLabel(a.date).rank - dateLabel(b.date).rank);
  taskRows(shown, list, false);
  $("taskEmpty").hidden = shown.length > 0;
  $("taskEmpty").textContent = taskFilter === "todo" ? "Rien à faire. Ajoute un devoir ci-dessus." : "Aucune tâche terminée pour l'instant.";
  $("taskClear").hidden = !(taskFilter === "done" && done.length);
  const dl = $("taskSubjects"); dl.innerHTML = ""; [...new Set(tasks.map((t) => t.subject).filter(Boolean))].forEach((s) => { const o = document.createElement("option"); o.value = s; dl.appendChild(o); });
}
(() => {
  if (!$("tasks")) return;
  $("taskForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const text = $("taskText").value.trim(); if (!text) { $("taskText").focus(); return; }
    if (tasks.length >= TASK_MAX) tasks = tasks.filter((t) => !t.done);
    tasks.unshift({ id: uidOf(), text: text.slice(0, 140), subject: $("taskSubject").value.trim().slice(0, 30), date: validIso($("taskDate").value) ? $("taskDate").value : "", done: false });
    taskSave(); $("taskText").value = ""; $("taskDate").value = ""; taskFilter = "todo"; renderTasks(); renderHome(); $("taskText").focus();
  });
  $("taskTodoBtn").addEventListener("click", () => { taskFilter = "todo"; renderTasks(); });
  $("taskDoneBtn").addEventListener("click", () => { taskFilter = "done"; renderTasks(); });
  $("taskClear").addEventListener("click", () => { tasks = tasks.filter((t) => !t.done); taskSave(); renderTasks(); renderHome(); });
  refreshers.tasks = renderTasks;
  renderTasks();
})();

/* ---------- Examens et plan de révision ---------- */
const EX_KEY = "clippo_exams", EXP_KEY = "clippo_planDone";
let exams = (store.get(EX_KEY, []) || []).filter((x) => x && typeof x.name === "string" && validIso(x.date)).slice(0, 40).map((x) => ({ id: String(x.id || uidOf()), name: x.name.slice(0, 60), date: x.date }));
let planDone = store.get(EXP_KEY, {}) || {};
const exSave = () => store.set(EX_KEY, exams);
function planFor(k) { // k = nombre de jours avant l'examen
  if (k <= 0) return ["Jour J : relis tes fiches une dernière fois", "Respire, tu es prêt(e)"];
  if (k === 1) return ["Relis tes fiches (survol rapide)", "Flashcards à revoir", "Couche-toi tôt"];
  if (k <= 3) return ["Fais un quiz complet sur tes fiches", "Refais tes erreurs", "Flashcards 15 min"];
  return ["Complète ou améliore ta fiche", "Une session Pomodoro de 25 min", "Flashcards 10 min"];
}
function renderExams() {
  const box = $("examList"); if (!box) return;
  box.innerHTML = "";
  const sorted = exams.slice().sort((a, b) => a.date.localeCompare(b.date));
  $("examEmpty").hidden = sorted.length > 0;
  sorted.forEach((x) => {
    const diff = dayDiff(x.date);
    const card = document.createElement("div"); card.className = "exam " + (diff < 0 ? "past" : diff <= 3 ? "hot" : "");
    const head = document.createElement("div"); head.className = "exam-head";
    const badge = document.createElement("span"); badge.className = "exam-badge"; badge.textContent = diff < 0 ? "Passé" : diff === 0 ? "Jour J" : "J-" + diff;
    const t = document.createElement("div"); t.className = "item-mid";
    const b = document.createElement("b"); b.textContent = x.name;
    const s = document.createElement("span"); s.textContent = "" + new Date(x.date + "T00:00:00").toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
    t.append(b, s);
    const del = document.createElement("button"); del.type = "button"; del.className = "icon-x"; del.setAttribute("aria-label", "Supprimer l'examen"); del.textContent = "×";
    del.addEventListener("click", () => { exams = exams.filter((e) => e !== x); exSave(); renderExams(); renderHome(); });
    head.append(badge, t, del); card.appendChild(head);
    if (diff >= 0) {
      const det = document.createElement("details"); det.className = "exam-plan"; det.open = diff <= 7 && sorted.filter((y) => dayDiff(y.date) >= 0)[0] === x;
      const sum = document.createElement("summary"); sum.textContent = "Plan de révision"; det.appendChild(sum);
      for (let d = 0; d <= Math.min(diff, 7); d++) {
        const day = new Date(); day.setDate(day.getDate() + d);
        const k = diff - d, dayIso = isoOf(day), h = document.createElement("h4");
        h.textContent = d === 0 ? "Aujourd'hui" : d === 1 ? "Demain" : day.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "short" });
        det.appendChild(h);
        planFor(k).forEach((txt, i) => {
          const key = x.id + "|" + dayIso + "|" + i, lab = document.createElement("label"); lab.className = "plan-it";
          const cb = document.createElement("input"); cb.type = "checkbox"; cb.checked = !!planDone[key];
          cb.addEventListener("change", () => { if (cb.checked) planDone[key] = 1; else delete planDone[key]; store.set(EXP_KEY, planDone); renderHome(); });
          const sp = document.createElement("span"); sp.textContent = txt; lab.append(cb, sp); det.appendChild(lab);
        });
      }
      card.appendChild(det);
    }
    box.appendChild(card);
  });
}
(() => {
  if (!$("exams")) return;
  $("examForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const name = $("examName").value.trim(), date = $("examDate").value;
    if (!name) { $("examName").focus(); return; }
    if (!validIso(date)) { $("examDate").focus(); return; }
    exams.push({ id: uidOf(), name: name.slice(0, 60), date }); exSave();
    $("examName").value = ""; $("examDate").value = ""; renderExams(); renderHome();
  });
  refreshers.exams = renderExams;
  renderExams();
})();

/* ---------- Pomodoro ---------- */
(() => {
  if (!$("pomo")) return;
  const KEY = "clippo_pomo";
  const st = store.get(KEY, {}) || {};
  let cfg = { focus: 25, short: 5, long: 15 }, mode = "focus", left = 25 * 60, endAt = 0, timer = null, cycle = 0;
  if (st.cfg) { ["focus", "short", "long"].forEach((k) => { const v = parseInt(st.cfg[k], 10); if (v >= 1 && v <= 180) cfg[k] = v; }); }
  let days = st.days && typeof st.days === "object" ? st.days : {};
  const save = () => store.set(KEY, { cfg, days });
  const todayKey = () => isoOf(new Date());
  const NAMES = { focus: "Concentration", short: "Pause courte", long: "Pause longue" };
  function beep() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      [0, 0.25, 0.5].forEach((t) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = 880; o.connect(g); g.connect(ctx.destination); g.gain.setValueAtTime(0.18, ctx.currentTime + t); g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + t + 0.2); o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.22); });
    } catch { /* son indisponible */ }
  }
  function paint() {
    const m = Math.floor(left / 60), s = left % 60, total = cfg[mode] * 60;
    $("poTime").textContent = pad2(m) + ":" + pad2(s);
    $("poRing").style.setProperty("--p", String(Math.round((1 - left / total) * 360)) + "deg");
    $("poLabel").textContent = NAMES[mode];
    $("poStart").textContent = timer ? "Pause" : (left < total ? "Reprendre" : "Démarrer");
    document.querySelectorAll("#poModes .chip").forEach((c) => c.classList.toggle("active", c.dataset.v === mode));
    const mins = days[todayKey()] || 0;
    $("poToday").textContent = "Aujourd'hui : " + mins + " min de concentration" + (cycle ? " · " + cycle + " pomodoro" + (cycle > 1 ? "s" : "") + " de suite" : "");
    document.title = timer ? pad2(m) + ":" + pad2(s) + " · " + NAMES[mode] + " – Clippo" : document.title.replace(/^\d\d:\d\d · [^–]+– /, "");
  }
  function setMode(m) { stop(); mode = m; left = cfg[m] * 60; paint(); }
  function stop() { if (timer) { clearInterval(timer); timer = null; } }
  function tick() {
    left = Math.max(0, Math.round((endAt - Date.now()) / 1000));
    if (left <= 0) {
      stop(); beep();
      if (mode === "focus") { days[todayKey()] = (days[todayKey()] || 0) + cfg.focus; cycle += 1; save(); mode = cycle % 4 === 0 ? "long" : "short"; renderHome(); }
      else mode = "focus";
      left = cfg[mode] * 60; paint(); return;
    }
    paint();
  }
  $("poStart").addEventListener("click", () => {
    if (timer) { stop(); paint(); return; }
    endAt = Date.now() + left * 1000; timer = setInterval(tick, 250); tick();
  });
  $("poReset").addEventListener("click", () => setMode(mode));
  $("poSkip").addEventListener("click", () => { stop(); mode = mode === "focus" ? "short" : "focus"; left = cfg[mode] * 60; paint(); });
  document.querySelectorAll("#poModes .chip").forEach((c) => c.addEventListener("click", () => setMode(c.dataset.v)));
  [["poCfgFocus", "focus"], ["poCfgShort", "short"], ["poCfgLong", "long"]].forEach(([id, k]) => {
    $(id).value = cfg[k];
    $(id).addEventListener("change", () => { const v = Math.min(180, Math.max(1, parseInt($(id).value, 10) || cfg[k])); $(id).value = v; cfg[k] = v; save(); if (!timer && mode === k) { left = v * 60; } paint(); });
  });
  document.addEventListener("visibilitychange", () => { if (timer) tick(); });
  refreshers.pomo = paint;
  paint();
})();

/* ---------- Notes et moyennes ---------- */
(() => {
  if (!$("grades")) return;
  const KEY = "clippo_grades", MAX_G = 300, MAX_S = 40;
  const num = (v) => { const x = parseFloat(String(v).trim().replace(",", ".")); return Number.isFinite(x) ? x : NaN; };
  const fmt = (x) => (Math.round(x * 100) / 100).toLocaleString("fr-FR", { maximumFractionDigits: 2 });
  const pos = (v, fb) => (typeof v === "number" && v > 0 && v <= 1000 ? v : fb);
  function read() {
    const d = store.get(KEY, null) || {};
    const subjects = (Array.isArray(d.subjects) ? d.subjects : []).filter((s) => s && typeof s.id === "string" && typeof s.name === "string")
      .slice(0, MAX_S).map((s) => ({ id: s.id, name: s.name.slice(0, 30), coef: pos(s.coef, 1) }));
    const ids = new Set(subjects.map((s) => s.id));
    const grades = (Array.isArray(d.grades) ? d.grades : []).filter((g) => g && ids.has(g.sid) && typeof g.v === "number" && g.v >= 0 && g.v <= 1000)
      .slice(0, MAX_G).map((g) => ({ id: String(g.id || uidOf()), sid: g.sid, v: g.v, max: pos(g.max, 20), coef: pos(g.coef, 1), label: String(g.label || "").slice(0, 40) }));
    return { subjects, grades };
  }
  let D = read();
  const save = () => store.set(KEY, D);
  const msg = $("gdMsg");
  const say = (t, err) => { msg.textContent = t; msg.classList.toggle("error", !!err); };
  const of = (sid) => D.grades.filter((g) => g.sid === sid);
  const sums = (sid) => { let S = 0, W = 0; of(sid).forEach((g) => { S += (g.v / g.max) * 20 * g.coef; W += g.coef; }); return { S, W }; };
  const subAvg = (sid) => { const { S, W } = sums(sid); return W ? S / W : null; };
  function general() {
    let S = 0, W = 0;
    D.subjects.forEach((s) => { const a = subAvg(s.id); if (a != null) { S += a * s.coef; W += s.coef; } });
    return W ? S / W : null;
  }
  const tone = (el, v) => el.classList.toggle("low", v != null && v < 10);

  function render() {
    D = read();
    const gen = general(), big = $("gdGeneral");
    big.textContent = gen == null ? "–" : fmt(gen) + " / 20"; tone(big, gen);
    const n = D.grades.length, m = D.subjects.length;
    $("gdGeneralSub").textContent = gen == null ? "Ta moyenne générale apparaît dès la première note." : "Moyenne générale · " + n + " note" + (n > 1 ? "s" : "") + " dans " + m + " matière" + (m > 1 ? "s" : "");
    const dl = $("gdSubNames"); dl.replaceChildren();
    D.subjects.forEach((s) => { const o = document.createElement("option"); o.value = s.name; dl.appendChild(o); });
    const cs = $("gdCalcSub"), keep = cs.value; cs.replaceChildren();
    D.subjects.forEach((s) => { const o = document.createElement("option"); o.value = s.id; o.textContent = s.name; cs.appendChild(o); });
    if (D.subjects.some((s) => s.id === keep)) cs.value = keep;
    $("gdCalc").hidden = !m; $("gdEmpty").hidden = m > 0;
    const box = $("gdSubList"); box.replaceChildren();
    D.subjects.slice().sort((x, y) => x.name.localeCompare(y.name, "fr")).forEach((s) => {
      const card = document.createElement("div"); card.className = "gd-sub";
      const head = document.createElement("div"); head.className = "gd-sub-head";
      const nm = document.createElement("h2"); nm.textContent = s.name;
      const av = document.createElement("span"); av.className = "gd-avg"; const a = subAvg(s.id); av.textContent = a == null ? "–" : fmt(a) + " / 20"; tone(av, a);
      const cw = document.createElement("label"); cw.className = "gd-coefw"; cw.append("Coef. matière ");
      const ci = document.createElement("input"); ci.type = "text"; ci.inputMode = "decimal"; ci.maxLength = 5; ci.value = String(s.coef).replace(".", ","); ci.setAttribute("aria-label", "Coefficient de la matière " + s.name);
      ci.addEventListener("change", () => { const v = num(ci.value); if (!(v > 0 && v <= 100)) { ci.value = String(s.coef).replace(".", ","); say("Le coefficient doit être un nombre entre 0 et 100.", true); return; } s.coef = v; save(); say(""); render(); });
      cw.appendChild(ci);
      const del = document.createElement("button"); del.type = "button"; del.className = "icon-x"; del.textContent = "×"; del.setAttribute("aria-label", "Supprimer la matière " + s.name);
      del.addEventListener("click", () => { if (!confirm("Supprimer la matière « " + s.name + " » et toutes ses notes ?")) return; D.subjects = D.subjects.filter((x) => x.id !== s.id); D.grades = D.grades.filter((g) => g.sid !== s.id); save(); say("Matière supprimée."); render(); });
      head.append(nm, cw, av, del); card.appendChild(head);
      of(s.id).slice().reverse().forEach((g) => {
        const row = document.createElement("div"); row.className = "gd-row";
        const t = document.createElement("span"); t.className = "gd-t"; t.textContent = g.label || "Note";
        const v = document.createElement("strong"); v.textContent = fmt(g.v) + " / " + fmt(g.max);
        if (g.max !== 20) { const e = document.createElement("small"); e.textContent = " (" + fmt((g.v / g.max) * 20) + " / 20)"; v.appendChild(e); }
        const c = document.createElement("span"); c.className = "gd-c"; c.textContent = "coef. " + fmt(g.coef);
        const x = document.createElement("button"); x.type = "button"; x.className = "icon-x"; x.textContent = "×"; x.setAttribute("aria-label", "Supprimer cette note");
        x.addEventListener("click", () => {
          D.grades = D.grades.filter((q) => q.id !== g.id);
          if (!of(s.id).length) D.subjects = D.subjects.filter((q) => q.id !== s.id);
          save(); render();
        });
        row.append(t, v, c, x); card.appendChild(row);
      });
      box.appendChild(card);
    });
  }

  $("gdForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const name = $("gdSubject").value.trim().slice(0, 30);
    const v = num($("gdValue").value), max = $("gdMax").value.trim() ? num($("gdMax").value) : 20, coef = $("gdCoef").value.trim() ? num($("gdCoef").value) : 1;
    if (!name) { say("Écris la matière.", true); $("gdSubject").focus(); return; }
    if (!(max > 0 && max <= 1000)) { say("Le « sur » doit être un nombre positif, par exemple 20.", true); $("gdMax").focus(); return; }
    if (!(v >= 0 && v <= max)) { say("La note doit être comprise entre 0 et " + fmt(max) + ".", true); $("gdValue").focus(); return; }
    if (!(coef > 0 && coef <= 100)) { say("Le coefficient doit être un nombre entre 0 et 100.", true); $("gdCoef").focus(); return; }
    if (D.grades.length >= MAX_G) { say("Limite de " + MAX_G + " notes atteinte.", true); return; }
    let s = D.subjects.find((x) => fcNorm(x.name) === fcNorm(name));
    if (!s) {
      if (D.subjects.length >= MAX_S) { say("Limite de " + MAX_S + " matières atteinte.", true); return; }
      s = { id: uidOf(), name, coef: 1 }; D.subjects.push(s);
    }
    D.grades.push({ id: uidOf(), sid: s.id, v, max, coef, label: $("gdLabel").value.trim().slice(0, 40) });
    save(); $("gdValue").value = ""; $("gdLabel").value = ""; say("Note ajoutée dans " + s.name + ".");
    render(); $("gdValue").focus();
  });

  $("gdCalcBtn").addEventListener("click", () => {
    const out = $("gdCalcOut"), sid = $("gdCalcSub").value, T = num($("gdCalcTarget").value), c = $("gdCalcCoef").value.trim() ? num($("gdCalcCoef").value) : 1;
    if (!sid) { out.textContent = "Ajoute d'abord une note dans une matière."; return; }
    if (!(T >= 0 && T <= 20)) { out.textContent = "Écris une moyenne visée entre 0 et 20."; return; }
    if (!(c > 0 && c <= 100)) { out.textContent = "Le coefficient doit être un nombre entre 0 et 100."; return; }
    const { S, W } = sums(sid), x = (T * (W + c) - S) / c, best = (S + 20 * c) / (W + c);
    out.textContent = x <= 0 ? "Objectif déjà atteint : même avec 0 / 20 au prochain contrôle, tu garderais " + fmt(S / (W + c)) + " / 20 de moyenne."
      : x > 20 ? "Même avec 20 / 20 au prochain contrôle, tu n'atteindras pas " + fmt(T) + " (maximum possible : " + fmt(best) + " / 20)."
      : "Il te faut au moins " + fmt(x) + " / 20 au prochain contrôle (coef. " + fmt(c) + ") pour atteindre " + fmt(T) + " de moyenne.";
  });

  refreshers.grades = render;
  render();
})();

/* ---------- Flammes (série de jours) ---------- */
const clippoStreak = (() => {
  const KEY = "clippo_streak";
  const today = () => isoOf(new Date());
  const yest = () => { const d = new Date(); d.setDate(d.getDate() - 1); return isoOf(d); };
  const read = (raw) => { try { const s = JSON.parse(raw); if (s && typeof s.count === "number" && typeof s.last === "string") return s; } catch { /* ignoré */ } return null; };
  const effective = (s) => (s && (s.last === today() || s.last === yest()) ? s.count : 0);
  function flame(size) {
    const NS = "http://www.w3.org/2000/svg", s = document.createElementNS(NS, "svg");
    s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("width", size); s.setAttribute("height", size); s.setAttribute("aria-hidden", "true"); s.setAttribute("class", "flame");
    s.innerHTML = '<path d="M12 2c1 3.5 5 5.5 5 10.5a5 5 0 0 1-10 0c0-2 1-3.2 2-4.2.2 1.2.8 2 1.8 2.4C10.3 7.8 10.5 4.6 12 2z" fill="#f26a1b"/><path d="M12 21a3 3 0 0 1-3-3c0-1.6 1.2-2.4 2-3.5.3.8.8 1.2 1.3 1.4.3-.9.7-1.9.7-2.9 1.3 1 2 2.2 2 3.7A3 3 0 0 1 12 21z" fill="#ffd23f"/>';
    return s;
  }
  let s = read(localStorage.getItem(KEY));
  if (!s) s = { count: 1, last: today(), best: 1 };
  else if (s.last !== today()) { s.count = s.last === yest() ? s.count + 1 : 1; s.last = today(); s.best = Math.max(s.best || 0, s.count); }
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* ignoré */ }
  return { KEY, read, effective, flame, mine: () => effective(read(localStorage.getItem(KEY))) };
})();

/* ---------- Classement en ligne (optionnel, voir config.js) ---------- */
const CLOUD = (() => {
  const c = window.CLIPPO_CLOUD || {};
  const on = !!(c.url && c.key);
  const base = on ? String(c.url).replace(/\/+$/, "") + "/rest/v1/" : "";
  const hdr = on ? Object.assign({ apikey: c.key, "Content-Type": "application/json" }, String(c.key).startsWith("eyJ") ? { Authorization: "Bearer " + c.key } : {}) : {};
  const rand = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (x) => x.toString(16).padStart(2, "0")).join("");
  async function rpc(name, body) {
    const r = await fetch(base + "rpc/" + name, { method: "POST", headers: hdr, body: JSON.stringify(body) });
    if (!r.ok) throw new Error("http " + r.status);
    return r;
  }
  return {
    on, rand,
    ping: (p) => rpc("ping", { p_uid: p.uid, p_secret: p.secret, p_name: p.name, p_color: p.color || null, p_photo: p.photo || null, p_day: isoOf(new Date()) }),
    remove: (p) => rpc("remove_score", { p_uid: p.uid, p_secret: p.secret }),
    pingStats: (p, s) => rpc("ping_stats", { p_uid: p.uid, p_secret: p.secret, p_created: p.created || null, p_fc: s.fc, p_quiz: s.quiz, p_sheets: s.sheets }),
    dropStats: (p) => rpc("delete_stats", { p_uid: p.uid, p_secret: p.secret }),
    async stats(uid) {
      const r = await fetch(base + "profile_stats_public?select=created,fc,quiz,sheets&limit=1&uid=eq." + encodeURIComponent(uid), { headers: hdr });
      if (!r.ok) throw new Error("http " + r.status);
      return (await r.json())[0] || null;
    },
    sid: (p) => String(p.id).replace(/^#/, ""),
    async reg(p, pin, data) { return (await rpc("acc_register", { p_id: this.sid(p), p_pin: pin, p_secret: p.secret, p_uid: p.uid, p_name: p.name, p_color: p.color || null, p_photo: p.photo || null, p_created: p.created || Date.now(), p_data: data })).json(); },
    async load(id, pin) { return (await rpc("acc_load", { p_id: id, p_pin: pin })).json(); },
    async meta(p) { return (await rpc("acc_meta", { p_id: this.sid(p), p_secret: p.secret })).json(); },
    async pull(p) { return (await rpc("acc_pull", { p_id: this.sid(p), p_secret: p.secret })).json(); },
    async save(p, data) { return (await rpc("acc_save", { p_id: this.sid(p), p_secret: p.secret, p_name: p.name, p_color: p.color || null, p_photo: p.photo || null, p_data: data })).json(); },
    delAcc(p) { return rpc("acc_delete", { p_id: this.sid(p), p_secret: p.secret }); },
    async ranking() {
      const r = await fetch(base + "ranking?select=uid,name,color,photo,flames,best&order=flames.desc,best.desc&limit=50", { headers: hdr });
      if (!r.ok) throw new Error("http " + r.status);
      return r.json();
    }
  };
})();

/* ---------- Profil (sans compte) ---------- */
(() => {
  if (!$("profile")) return;
  const REG = "clippo_profiles";
  const COLORS = ["#2433d4", "#d8344a", "#1c8a55", "#b8860b", "#7a3fd1", "#d9650b", "#0f9d9a", "#12163a"];
  const isSys = (k) => k === REG || k === "clippo_theme" || k.startsWith("clippo_store_");
  const dataKeys = () => { const a = []; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith("clippo_") && !isSys(k)) a.push(k); } return a; };
  const readReg = () => { try { const r = JSON.parse(localStorage.getItem(REG)); if (r && Array.isArray(r.list)) return { list: r.list, current: r.current || null }; } catch { /* ignoré */ } return { list: [], current: null }; };
  let R = readReg();
  const storeKey = (id) => "clippo_store_" + (id || "guest");
  const me = () => R.list.find((p) => p.id === R.current) || null;
  const msg = $("pfMsg");
  const say = (t, err) => { msg.textContent = t; msg.classList.toggle("error", !!err); };

  function flush() { try { window.dispatchEvent(new Event("pagehide")); } catch { /* ignoré */ } }
  function snapshot() {
    flush();
    const o = {}; dataKeys().forEach((k) => { o[k] = localStorage.getItem(k); });
    try { localStorage.setItem(storeKey(R.current), JSON.stringify(o)); } catch { /* quota */ }
  }
  function wipe() { dataKeys().forEach((k) => localStorage.removeItem(k)); }
  function loadStore(id) {
    let o = {}; try { o = JSON.parse(localStorage.getItem(storeKey(id))) || {}; } catch { /* ignoré */ }
    Object.keys(o).forEach((k) => { if (k.startsWith("clippo_") && !isSys(k) && typeof o[k] === "string") { try { localStorage.setItem(k, o[k]); } catch { /* ignoré */ } } });
    localStorage.removeItem(storeKey(id));
  }
  function commit(text) {
    window.__restoring = true;
    localStorage.setItem(REG, JSON.stringify(R));
    say(text + " La page se recharge…");
    setTimeout(() => { try { history.replaceState(null, "", "#/profile"); } catch { /* ignoré */ } location.reload(); }, 700);
  }
  function genId() {
    const c = "23456789abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ"; let id;
    do { const b = new Uint8Array(7); crypto.getRandomValues(b); id = "#" + Array.from(b, (x) => c[x % c.length]).join(""); } while (R.list.some((p) => p.id === id));
    return id;
  }
  const normId = (s) => String(s).trim().replace(/^#/, "").toLowerCase();

  function avatarEl(p, size) {
    if (p && p.photo) { const i = document.createElement("img"); i.className = "avatar " + (size || ""); i.src = p.photo; i.alt = ""; return i; }
    const s = document.createElement("span"); s.className = "avatar " + (size || "");
    s.style.background = (p && p.color) || COLORS[0]; s.textContent = ((p && p.name) || "?").trim().charAt(0).toUpperCase() || "?"; s.setAttribute("aria-hidden", "true");
    return s;
  }

  /* sélecteur pseudo + photo */
  function picker(root, init, submitLabel, onSubmit, withPin) {
    const st = { color: (init && init.color) || COLORS[0], photo: (init && init.photo) || null };
    root.innerHTML = '<div class="pf-form"><label class="field">Pseudo<input class="pf-name" type="text" maxlength="20" autocomplete="off" placeholder="Ex : Léa"></label>' +
      '<div class="pf-pick"><span class="pf-prev"></span><div><p class="rq-lab">Photo de profil</p><div class="pf-row" style="margin-top:6px"><label class="ghost-btn file-btn">Choisir une photo<input class="pf-photo" type="file" accept="image/*"></label><button class="ghost-btn pf-nophoto" type="button" hidden>Retirer la photo</button></div></div></div>' +
      '<div><p class="rq-lab">Couleur du cercle</p><div class="pf-colors" role="group" aria-label="Couleur du cercle" style="margin-top:6px"></div></div>' +
      (withPin ? '<label class="field">Code PIN (4 chiffres)<input class="pf-pin" type="password" inputmode="numeric" autocomplete="new-password" maxlength="4" pattern="[0-9]*" placeholder="4 chiffres"></label><p class="muted-p" style="margin:-8px 0 0">Il sert à ouvrir ton profil sur un autre appareil. Si tu l\'oublies, il ne peut pas être récupéré.</p>' : '') +
      '<div><button class="primary pf-ok" type="button"></button></div></div>';
    const name = root.querySelector(".pf-name"), prev = root.querySelector(".pf-prev"), cols = root.querySelector(".pf-colors"), no = root.querySelector(".pf-nophoto");
    name.value = (init && init.name) || "";
    root.querySelector(".pf-ok").textContent = submitLabel;
    function paint() {
      prev.replaceChildren(avatarEl({ name: name.value || "?", color: st.color, photo: st.photo }, "lg"));
      no.hidden = !st.photo;
      cols.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.c === st.color)));
    }
    COLORS.forEach((c) => { const b = document.createElement("button"); b.type = "button"; b.dataset.c = c; b.style.setProperty("--c", c); b.setAttribute("aria-label", "Couleur " + c); b.addEventListener("click", () => { st.color = c; paint(); }); cols.appendChild(b); });
    name.addEventListener("input", paint);
    no.addEventListener("click", () => { st.photo = null; paint(); });
    root.querySelector(".pf-photo").addEventListener("change", (e) => {
      const f = e.target.files && e.target.files[0]; if (!f) return;
      const url = URL.createObjectURL(f), img = new Image();
      img.onload = () => {
        const S = 160, c = document.createElement("canvas"); c.width = c.height = S; const x = c.getContext("2d");
        const m = Math.min(img.width, img.height), sx = (img.width - m) / 2, sy = (img.height - m) / 2;
        x.drawImage(img, sx, sy, m, m, 0, 0, S, S); URL.revokeObjectURL(url);
        st.photo = c.toDataURL("image/jpeg", 0.82); paint();
      };
      img.onerror = () => { URL.revokeObjectURL(url); say("Cette image n'a pas pu être lue.", true); };
      img.src = url; e.target.value = "";
    });
    root.querySelector(".pf-ok").addEventListener("click", () => {
      const n = name.value.trim();
      if (!n) { say("Écris un pseudo pour créer le profil.", true); name.focus(); return; }
      const v = { name: n, color: st.color, photo: st.photo };
      if (withPin) { const pin = root.querySelector(".pf-pin").value.trim(); if (!/^\d{4}$/.test(pin)) { say("Choisis un PIN de 4 chiffres.", true); return; } v.pin = pin; }
      onSubmit(v);
    });
    paint();
  }

  const hashStr = (s) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return s.length + ":" + h; };
  function collectData() { flush(); const o = {}; dataKeys().sort().forEach((k) => { o[k] = localStorage.getItem(k); }); const str = JSON.stringify(o); return { str, hash: hashStr(str) }; }
  function applyData(str) {
    const o = JSON.parse(str); wipe();
    Object.keys(o).forEach((k) => { if (k.startsWith("clippo_") && !isSys(k) && typeof o[k] === "string") { try { localStorage.setItem(k, o[k]); } catch { /* ignoré */ } } });
  }
  async function create(v) {
    if (R.list.length) { say("Un seul profil par appareil. Supprime l'ancien pour en créer un autre.", true); return; }
    const base = { uid: CLOUD.rand(8), secret: CLOUD.rand(16), name: v.name, color: v.color, photo: v.photo, created: Date.now() };
    let p = null;
    if (CLOUD.on) {
      say("Création du profil…");
      const d = collectData();
      for (let i = 0; i < 4 && !p; i++) {
        const cand = Object.assign({ id: genId() }, base);
        try {
          const res = await CLOUD.reg(cand, v.pin, d.str);
          if (res.ok) { p = cand; p.cloud = true; p.rev = res.updated; p.hash = d.hash; } else if (res.error !== "exists") throw new Error(res.error);
        } catch { say("Impossible de créer le profil en ligne. Vérifie ta connexion et réessaie.", true); return; }
      }
      if (!p) { say("Réessaie dans un instant.", true); return; }
    } else p = Object.assign({ id: genId() }, base);
    R.list.push(p); R.current = p.id;
    commit("Profil créé. Ton identifiant est " + p.id + ". Garde aussi ton PIN.");
  }
  function edit(v) {
    const p = me(); if (!p) return;
    Object.assign(p, v); localStorage.setItem(REG, JSON.stringify(R)); render(); syncCloud(); say("Profil mis à jour.");
  }
  function switchTo(id) {
    snapshot(); wipe(); R.current = id; loadStore(id);
    commit(id ? "Connecté au profil " + id + "." : "Déconnecté.");
  }

  function render() {
    const p = me();
    $("pfMe").hidden = !p;
    $("pfNoCloud").hidden = !(CLOUD.on && p && !p.cloud);
    $("pfDelete").hidden = !p;
    if (p) {
      $("pfMeAvatar").replaceChildren(avatarEl(p, "lg")); $("pfMeName").textContent = p.name; $("pfMeId").textContent = p.id;
      picker($("pfEdit"), p, "Enregistrer", edit);
    }
    const loc = $("pfLocalList"); loc.replaceChildren();
    $("pfLocal").hidden = !(R.list.length && !p);
    if (!p) R.list.forEach((x) => {
      const row = document.createElement("div"); row.className = "pf-me";
      const nm = document.createElement("h2"); nm.textContent = x.name; nm.style.margin = "0";
      const b1 = document.createElement("button"); b1.type = "button"; b1.className = "primary"; b1.textContent = "Me reconnecter"; b1.addEventListener("click", () => switchTo(x.id));
      const b2 = document.createElement("button"); b2.type = "button"; b2.className = "ghost-btn danger"; b2.textContent = "Supprimer ce profil"; b2.addEventListener("click", () => deleteProfile(x));
      const bx = document.createElement("div"); bx.className = "pf-row"; bx.style.margin = "0 0 0 auto"; bx.append(b1, b2);
      row.append(avatarEl(x, "lg"), nm, bx); loc.appendChild(row);
    });
    const canCreate = R.list.length === 0;
    $("pfCreate").hidden = !canCreate; $("pfLimit").hidden = canCreate;
    $("pfLimit").textContent = p ? "Un seul profil par appareil. Pour en créer un autre, supprime d'abord celui-ci (bouton « Supprimer ce profil » en bas de la page, dans la zone dangereuse)." : "Un seul profil par appareil. Pour en créer un autre, supprime d'abord celui qui existe déjà.";
    $("pfCreateTitle").textContent = "Créer mon profil"; $("pfCreate").open = canCreate;
    if (canCreate) picker($("pfCreateBody"), null, "Créer mon profil", create, CLOUD.on);
    const chip = $("meChip");
    chip.hidden = !p; chip.replaceChildren();
    if (p) { chip.appendChild(avatarEl(p, "sm")); const n = document.createElement("span"); n.className = "n"; n.textContent = p.name; chip.appendChild(n); const fl = document.createElement("span"); fl.className = "fl"; fl.appendChild(clippoStreak.flame(16)); fl.appendChild(document.createTextNode(String(clippoStreak.mine()))); chip.appendChild(fl); chip.setAttribute("aria-label", "Profil de " + p.name); }
  }

  $("pfConnectBtn").addEventListener("click", async () => {
    const q = normId($("pfConnectId").value);
    if (q.length < 3) { say("Entre l'identifiant du profil, par exemple #789dG67.", true); return; }
    const t = R.list.find((p) => normId(p.id) === q);
    if (t) { if (t.id === R.current) { say("Tu es déjà connecté à ce profil."); return; } switchTo(t.id); return; }
    if (!CLOUD.on) { say("Aucun profil avec cet identifiant sur cet appareil.", true); return; }
    if (R.list.length) { say("Un seul profil par appareil. Supprime d'abord celui de cet appareil pour en ouvrir un autre.", true); return; }
    const pin = $("pfConnectPin").value.trim();
    if (!/^\d{4}$/.test(pin)) { say("Entre ton PIN à 4 chiffres.", true); return; }
    say("Connexion…");
    let res; try { res = await CLOUD.load(q, pin); } catch { say("Impossible de joindre le serveur. Vérifie ta connexion.", true); return; }
    if (res.error === "locked") { say("Trop d'essais. Réessaie dans 15 minutes.", true); return; }
    if (res.error || !res.data) { say("Identifiant ou PIN incorrect.", true); return; }
    snapshot();
    applyData(res.data);
    const p = { id: "#" + res.disp, uid: res.uid, secret: res.secret, name: res.name, color: res.color, photo: res.photo, created: res.created, cloud: true, rev: res.updated, hash: hashStr(res.data) };
    R.list.push(p); R.current = p.id;
    commit("Connecté au profil " + p.id + ".");
  });
  $("pfConnectId").addEventListener("keydown", (e) => { if (e.key === "Enter") $("pfConnectBtn").click(); });
  $("pfSignOut").addEventListener("click", () => switchTo(null));
  $("pfCopy").addEventListener("click", async () => {
    const t = $("pfMeId").textContent;
    try { await navigator.clipboard.writeText(t); say("Identifiant copié : " + t); } catch { window.prompt("Copie l'identifiant :", t); }
  });
  function deleteProfile(p) {
    if (!confirm("Supprimer le profil « " + p.name + " » et ses données sur cet appareil ? C'est définitif.")) return;
    if (CLOUD.on && p.uid) { try { (p.cloud ? CLOUD.delAcc(p) : CLOUD.remove(p)).catch(() => {}); CLOUD.dropStats(p).catch(() => {}); } catch { /* ignoré */ } }
    if (p.id === R.current) { wipe(); localStorage.removeItem(storeKey(p.id)); R.list = R.list.filter((x) => x.id !== p.id); R.current = null; loadStore(null); }
    else { localStorage.removeItem(storeKey(p.id)); R.list = R.list.filter((x) => x.id !== p.id); }
    commit("Profil supprimé.");
  }
  $("pfDelete").addEventListener("click", () => { const p = me(); if (p) deleteProfile(p); });
  $("bkWipe").addEventListener("click", () => {
    if (!confirm("Effacer les fiches, cartes, devoirs et examens de ce profil ? C'est définitif.")) return;
    window.__restoring = true; const keep = localStorage.getItem(clippoStreak.KEY); wipe(); if (keep) localStorage.setItem(clippoStreak.KEY, keep); location.reload();
  });

  let lastStats = "";
  function pushStats(force) {
    const p = me(); if (!CLOUD.on || !p || !p.uid || !p.secret) return;
    flush();
    const s = clippoMyStats(), k = JSON.stringify(s);
    if (!force && k === lastStats) return;
    CLOUD.pingStats(p, s).then(() => { lastStats = k; }).catch(() => { /* hors ligne : on réessaiera */ });
  }
  function syncCloud() {
    const p = me(); if (!CLOUD.on || !p) return;
    if (!p.uid || !p.secret) { p.uid = p.uid || CLOUD.rand(8); p.secret = p.secret || CLOUD.rand(16); localStorage.setItem(REG, JSON.stringify(R)); }
    CLOUD.ping(p).catch(() => { /* hors ligne : on réessaiera à la prochaine visite */ });
    pushStats(true);
  }
  let syncReady = false, syncBusy = false, warned = false;
  async function pushIfChanged() {
    const p = me(); if (!CLOUD.on || !p || !p.cloud || !syncReady || syncBusy) return;
    const d = collectData(); if (d.hash === p.hash) return;
    if (d.str.length > 2900000) { if (!warned) { warned = true; say("Tes données sont trop volumineuses pour être enregistrées en ligne.", true); } return; }
    syncBusy = true;
    try { const res = await CLOUD.save(p, d.str); if (res.updated) { p.rev = res.updated; p.hash = d.hash; localStorage.setItem(REG, JSON.stringify(R)); } } catch { /* hors ligne : on réessaiera */ } finally { syncBusy = false; }
  }
  async function syncStart() {
    const p = me(); if (!CLOUD.on || !p || !p.cloud) return;
    try {
      const m = await CLOUD.meta(p);
      if (m.error) return;
      if (p.rev && m.updated && m.updated !== p.rev && new Date(m.updated) > new Date(p.rev)) {
        const changed = collectData().hash !== p.hash;
        if (!changed || confirm("Des données plus récentes de ce profil existent sur un autre appareil.\n\nOK : les récupérer (elles remplacent celles de cet appareil).\nAnnuler : garder celles de cet appareil.")) {
          const r = await CLOUD.pull(p);
          if (r.data) { applyData(r.data); p.rev = r.updated; p.hash = hashStr(r.data); commit("Données mises à jour depuis un autre appareil."); return; }
        }
      }
      syncReady = true; await pushIfChanged();
    } catch { /* hors ligne */ }
  }
  setInterval(() => { if (!document.hidden) { pushIfChanged(); pushStats(); } }, 30000);
  document.addEventListener("visibilitychange", () => { if (document.hidden) { pushIfChanged(); pushStats(); } });
  $("pfConnectPin").hidden = !CLOUD.on;
  $("pfPublicNote").hidden = !CLOUD.on;
  window.__pf = { reg: () => R, avatarEl, storeKey };
  refreshers.profile = render;
  render();
  syncCloud();
  syncStart();
})();

/* ---------- Classement ---------- */
(() => {
  if (!$("rank")) return;
  const S = clippoStreak, flames = (n) => n + " flamme" + (n > 1 ? "s" : "");
  const fmtDate = (ms) => { const d = new Date(Number(ms)); return ms && !isNaN(d) ? d.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" }) : null; };
  let dlg = null;
  // info : { name, color, photo, flames, me, created, stats } — stats peut être une promesse (profil d'un autre utilisateur)
  function openProfile(info) {
    if (!dlg) {
      dlg = document.createElement("dialog"); dlg.className = "rk-dialog"; dlg.setAttribute("aria-labelledby", "rkDlgName");
      dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
      document.body.appendChild(dlg);
    }
    const head = document.createElement("div"); head.className = "rk-dlg-head";
    const who = document.createElement("div");
    const nm = document.createElement("h2"); nm.id = "rkDlgName"; nm.textContent = info.name + (info.me ? " (toi)" : "");
    const fl = document.createElement("p"); fl.className = "rk-dlg-fl"; fl.appendChild(S.flame(18)); fl.appendChild(document.createTextNode(" " + flames(info.flames || 0)));
    who.append(nm, fl); head.append(window.__pf.avatarEl({ name: info.name, color: info.color, photo: info.photo }, "lg"), who);
    const since = document.createElement("p"); since.className = "muted-p rk-dlg-since";
    const grid = document.createElement("div"); grid.className = "rk-stats";
    const close = document.createElement("button"); close.type = "button"; close.className = "ghost-btn"; close.textContent = "Fermer"; close.addEventListener("click", () => dlg.close());
    const bar = document.createElement("div"); bar.className = "rk-dlg-bar"; bar.appendChild(close);
    dlg.replaceChildren(head, since, grid, bar);
    function fill(res) {
      grid.replaceChildren();
      const created = fmtDate(res && res.created) || fmtDate(info.created);
      since.textContent = created ? "Profil créé le " + created : "Date de création inconnue";
      if (!res || !res.stats) { const m = document.createElement("p"); m.className = "muted-p"; m.style.gridColumn = "1 / -1"; m.textContent = "Les statistiques de ce profil ne sont pas encore disponibles. Elles apparaîtront après sa prochaine visite sur Clippo."; grid.appendChild(m); return; }
      const s = res.stats, pl = (n, one, many) => (n > 1 ? many : one);
      [[s.fc, pl(s.fc, "flashcard créée", "flashcards créées")], [s.quiz, pl(s.quiz, "quiz fait", "quiz faits")], [s.sheets, pl(s.sheets, "fiche de révision faite", "fiches de révision faites")]].forEach(([n, label]) => {
        const t = document.createElement("div"); t.className = "rk-stat";
        const b = document.createElement("strong"); b.textContent = String(n || 0); const l = document.createElement("span"); l.textContent = label;
        t.append(b, l); grid.appendChild(t);
      });
    }
    if (info.stats && typeof info.stats.then === "function") {
      since.textContent = "Chargement…";
      info.stats.then((r) => fill(r ? { created: r.created, stats: { fc: r.fc, quiz: r.quiz, sheets: r.sheets } } : null), () => { grid.replaceChildren(); since.textContent = "Impossible de charger ce profil. Vérifie ta connexion."; });
    } else fill({ created: info.created, stats: info.stats });
    if (!dlg.open) dlg.showModal();
    close.focus();
  }
  function makeClickable(li, name, getInfo) {
    li.classList.add("rk-click"); li.tabIndex = 0; li.setAttribute("role", "button"); li.setAttribute("aria-label", "Voir le profil de " + name);
    const go = () => { try { window.dispatchEvent(new Event("pagehide")); } catch { /* ignoré */ } openProfile(getInfo()); };
    li.addEventListener("click", go);
    li.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } });
  }
  function render() {
    const pf = window.__pf, R = pf.reg(), mineN = S.mine();
    const box = $("rkMine"); box.replaceChildren();
    const big = document.createElement("div"); big.className = "rk-flame"; big.appendChild(S.flame(54)); box.appendChild(big);
    const t = document.createElement("div");
    const h = document.createElement("p"); h.className = "rk-n"; h.textContent = flames(mineN);
    const d = document.createElement("p"); d.className = "muted-p"; d.style.margin = "0";
    d.textContent = R.current ? (mineN > 1 ? "Ta série continue. Reviens demain pour passer à " + flames(mineN + 1) + "." : "Ta série commence. Reviens demain pour avoir 2 flammes.") : "Crée un profil pour apparaître dans le classement avec ton pseudo et ta photo.";
    t.appendChild(h); t.appendChild(d); box.appendChild(t);
    const rows = R.list.map((p) => {
      let st = null, stats = null;
      if (p.id === R.current) { st = S.read(localStorage.getItem(S.KEY)); stats = clippoMyStats(); }
      else { try { const o = JSON.parse(localStorage.getItem(pf.storeKey(p.id))); st = S.read(o && o[S.KEY]); stats = clippoStatsFrom((k) => (o && o[k]) || null); } catch { /* ignoré */ } }
      return { p, n: S.effective(st), best: (st && st.best) || 0, me: p.id === R.current, stats };
    }).sort((a, b) => b.n - a.n || b.best - a.best || (a.p.created || 0) - (b.p.created || 0));
    const ol = $("rkList"); ol.replaceChildren();
    const note = document.querySelector(".rk-note");
    if (CLOUD.on) {
      note.textContent = "Chargement du classement…"; $("rkEmpty").hidden = true;
      const mine = R.list.find((p) => p.id === R.current);
      CLOUD.ranking().then((list) => {
        ol.replaceChildren();
        list.forEach((e, i) => {
          const me = !!(mine && mine.uid === e.uid);
          const li = document.createElement("li"); li.className = "rk-row" + (me ? " me" : "") + (i === 0 && e.flames > 0 ? " first" : "");
          const rk = document.createElement("span"); rk.className = "rk-rank"; rk.textContent = String(i + 1);
          const nm = document.createElement("span"); nm.className = "rk-name"; nm.textContent = e.name + (me ? " (toi)" : "");
          const fl = document.createElement("span"); fl.className = "rk-fl"; fl.appendChild(S.flame(20)); fl.appendChild(document.createTextNode(" " + e.flames));
          const photo = typeof e.photo === "string" && e.photo.startsWith("data:image/") ? e.photo : null;
          li.append(rk, pf.avatarEl({ name: e.name, color: e.color, photo }, ""), nm, fl); ol.appendChild(li);
          makeClickable(li, e.name, () => ({ name: e.name, color: e.color, photo, flames: e.flames, me, created: me ? mine.created : null, stats: me ? clippoMyStats() : CLOUD.stats(e.uid) }));
        });
        $("rkEmpty").hidden = list.length > 0;
        note.textContent = "Classement de tous les utilisateurs de Clippo.";
      }).catch(() => { note.textContent = "Classement en ligne indisponible. Tu vois les profils de cet appareil."; renderLocal(); });
      return;
    }
    note.textContent = "Pour l'instant, le classement compare les profils créés sur cet appareil.";
    renderLocal();
    function renderLocal() { ol.replaceChildren();
    rows.forEach((r, i) => {
      const li = document.createElement("li"); li.className = "rk-row" + (r.me ? " me" : "") + (i === 0 && r.n > 0 ? " first" : "");
      const rk = document.createElement("span"); rk.className = "rk-rank"; rk.textContent = String(i + 1);
      const nm = document.createElement("span"); nm.className = "rk-name"; nm.textContent = r.p.name + (r.me ? " (toi)" : "");
      const fl = document.createElement("span"); fl.className = "rk-fl"; fl.appendChild(S.flame(20)); fl.appendChild(document.createTextNode(" " + r.n));
      li.append(rk, pf.avatarEl(r.p, ""), nm, fl); ol.appendChild(li);
      makeClickable(li, r.p.name, () => ({ name: r.p.name, color: r.p.color, photo: r.p.photo, flames: r.n, me: r.me, created: r.p.created, stats: r.me ? clippoMyStats() : r.stats }));
    });
    $("rkEmpty").hidden = rows.length > 0; }
  }
  refreshers.rank = render;
  render();
})();

/* ---------- Accueil : « Aujourd'hui » ---------- */
function renderHome() {
  const box = $("todayBox"); if (!box) return;
  const hd = $("homeDate"); if (hd) { const d = new Date().toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" }); hd.textContent = d.charAt(0).toUpperCase() + d.slice(1); }
  const open = tasks.filter((t) => !t.done).sort((a, b) => dateLabel(a.date).rank - dateLabel(b.date).rank);
  const urgent = open.filter((t) => t.date && dayDiff(t.date) <= 1);
  const list = (urgent.length ? urgent : open).slice(0, 4);
  taskRows(list, $("homeTasks"), true);
  $("homeTasksEmpty").hidden = list.length > 0;
  $("homeTasksTitle").textContent = urgent.length ? "À faire bientôt (" + urgent.length + ")" : "Devoirs";
  const ex = exams.filter((x) => dayDiff(x.date) >= 0).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 3), eb = $("homeExams");
  eb.innerHTML = "";
  ex.forEach((x) => { const d = dayDiff(x.date), row = document.createElement("button"); row.type = "button"; row.className = "mini-ex"; row.dataset.go = "exams"; const b = document.createElement("b"); b.textContent = d === 0 ? "Jour J" : "J-" + d; const s = document.createElement("span"); s.textContent = x.name; row.append(b, s); eb.appendChild(row); });
  $("homeExamsEmpty").hidden = ex.length > 0;
  const due = fcDueCount();
  $("homeFc").textContent = due ? due + " carte" + (due > 1 ? "s" : "") + " à réviser" : (fcCards.length ? "Tout est révisé" : "Aucune carte");
  const po = store.get("clippo_pomo", {}) || {};
  $("homePomo").textContent = ((po.days && po.days[isoOf(new Date())]) || 0) + " min aujourd'hui";
}
refreshers.home = renderHome;

/* ---------- Duel de quiz (par lien, sans serveur) ---------- */
(() => {
  const panel = $("duel");
  if (!panel) return;
  const PRE1 = "CLPD1-", PRE0 = "CLPD0-", MAX_IN = 400000, MAX_OUT = 600000, NAME_KEY = "clippo_duelname";
  const setup = $("duSetup"), intro = $("duIntro"), play = $("duPlay"), end = $("duEnd");
  const msg = $("duMsg"), say = (t, err) => { msg.textContent = t; msg.classList.toggle("error", !!err); };
  const optsBox = $("duOpts"), fb = $("duFb"), nextBtn = $("duNext");
  let count = 10, duel = null, qi = 0, right = 0, ms = 0, t0 = 0, answered = false, results = [];
  const shuffle = (arr) => { arr = arr.slice(); for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; } return arr; };
  const str = (v, n) => (typeof v === "string" ? v.slice(0, n) : "");
  const fmtMs = (t) => { const s = Math.max(0, Math.round(t / 1000)); return s < 60 ? s + " s" : Math.floor(s / 60) + " min " + String(s % 60).padStart(2, "0") + " s"; };
  const show = (w) => { setup.hidden = w !== "setup"; intro.hidden = w !== "intro"; play.hidden = w !== "play"; end.hidden = w !== "end"; };
  const myName = () => {
    try { const pf = window.__pf, R = pf && pf.reg(); const p = R && R.list.find((x) => x.id === R.current); if (p && p.name) return p.name.slice(0, 20); } catch { /* ignoré */ }
    return "";
  };
  const savedName = () => store.get(NAME_KEY, "") || myName();
  const cleanName = (v) => str(String(v || "").replace(/\s+/g, " ").trim(), 20);

  // ----- codage du lien : JSON -> (deflate) -> base64 url -----
  const toB64 = (bytes) => { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
  const fromB64 = (t) => { const s = t.replace(/-/g, "+").replace(/_/g, "/"), bin = atob(s + "=".repeat((4 - (s.length % 4)) % 4)), o = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) o[i] = bin.charCodeAt(i); return o; };
  const canZip = typeof CompressionStream === "function" && typeof DecompressionStream === "function";
  async function encode(obj) {
    const raw = new TextEncoder().encode(JSON.stringify(obj));
    if (!canZip) return PRE0 + toB64(raw);
    const z = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer());
    return PRE1 + toB64(z);
  }
  async function decode(code) {
    const m = String(code).match(/CLPD([01])-[A-Za-z0-9_-]+/);
    if (!m || m[0].length > MAX_IN) throw new Error("format");
    const body = m[0].slice(6);
    let raw = fromB64(body);
    if (m[1] === "1") {
      if (!canZip) throw new Error("zip");
      const rd = new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader(), parts = []; let tot = 0;
      for (;;) { const { done, value } = await rd.read(); if (done) break; tot += value.length; if (tot > MAX_OUT) { rd.cancel(); throw new Error("big"); } parts.push(value); }
      raw = new Uint8Array(tot); let o = 0; parts.forEach((p) => { raw.set(p, o); o += p.length; });
    }
    return JSON.parse(new TextDecoder().decode(raw));
  }
  const side = (x) => ({ n: cleanName(x && x.n) || "Joueur", s: Math.max(0, Math.min(99, parseInt(x && x.s, 10) || 0)), m: Math.max(0, Math.min(36e5, parseInt(x && x.m, 10) || 0)) });
  function validate(d) {
    if (!d || typeof d !== "object") throw new Error("format");
    if (d.k === "r") { const N = Math.max(1, Math.min(30, parseInt(d.N, 10) || 0)); return { k: "r", id: str(d.id, 24), N, a: side(d.a), b: side(d.b) }; }
    if (d.k !== "c" || !Array.isArray(d.q)) throw new Error("format");
    const q = d.q.slice(0, 30).map((x) => {
      const o = Array.isArray(x && x.o) ? x.o.slice(0, 6).map((v) => str(v, 220)) : [], a = parseInt(x && x.a, 10);
      if (o.length < 2 || !(a >= 0 && a < o.length) || !str(x.p, 400)) return null;
      return { p: str(x.p, 400), s: str(x.s, 60), o, a };
    }).filter(Boolean);
    if (q.length < 1) throw new Error("format");
    return { k: "c", id: str(d.id, 24), h: side({ n: d.h, s: d.hs, m: d.hm }), q };
  }

  // ----- création -----
  function sheets() { try { return window.__quizKit.sheets(); } catch { return { list: [], cur: null }; } }
  function refresh() {
    const d = sheets(), sel = $("duSel"), keep = sel.value;
    sel.replaceChildren();
    d.list.forEach((x, i) => { const o = document.createElement("option"); o.value = x.id; o.textContent = (x.title || "").trim() || "Fiche " + (i + 1); sel.appendChild(o); });
    if (d.list.some((x) => x.id === keep)) sel.value = keep; else if (d.cur && d.list.some((x) => x.id === d.cur)) sel.value = d.cur;
    if (!$("duName").value) $("duName").value = savedName();
    updateInfo();
  }
  function pool() {
    const d = sheets(), f = d.list.find((x) => x.id === $("duSel").value) || d.list[0];
    if (!f) return [];
    return window.__quizKit.build(window.__quizKit.extract(f.html), 0, "mcq").filter((q) => q.kind === "mcq" && Array.isArray(q.options) && q.options.length >= 2 && q.options.indexOf(q.expected) >= 0);
  }
  function updateInfo() {
    const info = $("duInfo"), d = sheets();
    if (!d.list.length) { info.className = "rq-info warn"; info.textContent = "Tu n'as pas encore de fiche. Crée-en une dans l'onglet « Fiches »."; $("duStart").disabled = true; return; }
    const n = pool().length;
    $("duStart").disabled = n < 3;
    info.className = "rq-info" + (n < 3 ? " warn" : "");
    info.textContent = n < 3 ? "Cette fiche ne permet pas assez de QCM (il en faut au moins 3). Ajoute des définitions « Mot : explication »." : n + " QCM possibles sur cette fiche.";
  }
  function startHost() {
    const name = cleanName($("duName").value);
    if (!name) { say("Choisis un pseudo pour que ton ami sache qui l'a défié.", true); $("duName").focus(); return; }
    const qs = shuffle(pool()).slice(0, count);
    if (qs.length < 3) { say("Pas assez de questions sur cette fiche.", true); return; }
    store.set(NAME_KEY, name); say("");
    duel = { role: "host", id: uidOf(), me: name, qs: qs.map((q) => ({ p: q.prompt, s: q.sub || "", o: q.options.slice(), a: q.options.indexOf(q.expected) })) };
    begin();
  }

  // ----- partie -----
  function begin() { qi = 0; right = 0; ms = 0; results = []; show("play"); renderQ(); }
  function renderQ() {
    const q = duel.qs[qi]; answered = false;
    $("duCnt").textContent = "Question " + (qi + 1) + " / " + duel.qs.length;
    $("duScore").textContent = right + " juste" + (right > 1 ? "s" : "");
    $("duBar").style.width = (qi / duel.qs.length) * 100 + "%";
    $("duKind").textContent = "Duel · " + (q.s || "QCM");
    $("duQ").textContent = q.p;
    fb.hidden = true; fb.className = "rq-fb"; fb.textContent = ""; nextBtn.hidden = true;
    optsBox.replaceChildren();
    q.o.forEach((o, i) => {
      const b = document.createElement("button"); b.type = "button"; b.className = "rq-opt";
      const k = document.createElement("kbd"); k.textContent = String(i + 1); const sp = document.createElement("span"); sp.textContent = o;
      b.append(k, sp); b.addEventListener("click", () => pick(i)); optsBox.appendChild(b);
    });
    t0 = Date.now();
  }
  function pick(i) {
    if (answered) return;
    ms += Date.now() - t0; answered = true;
    const q = duel.qs[qi], ok = i === q.a;
    if (ok) right += 1;
    results.push({ q, given: q.o[i], ok });
    optsBox.querySelectorAll(".rq-opt").forEach((b, k) => { b.disabled = true; b.classList.toggle("right", k === q.a); b.classList.toggle("wrong", k === i && k !== q.a); });
    fb.hidden = false; fb.className = "rq-fb " + (ok ? "ok" : "ko"); fb.textContent = "";
    const s = document.createElement("strong"); s.textContent = ok ? "Bonne réponse !" : "Raté"; fb.appendChild(s);
    if (!ok) { const p = document.createElement("span"); p.textContent = "Réponse attendue : " + q.o[q.a]; fb.appendChild(p); }
    $("duScore").textContent = right + " juste" + (right > 1 ? "s" : "");
    $("duBar").style.width = ((qi + 1) / duel.qs.length) * 100 + "%";
    nextBtn.hidden = false; nextBtn.textContent = qi + 1 >= duel.qs.length ? "Voir le résultat" : "Suivante";
    setTimeout(() => { try { nextBtn.focus({ preventScroll: true }); } catch { /* ignoré */ } }, 30);
  }
  function next() { if (!answered) return; if (qi + 1 >= duel.qs.length) return finish(); qi += 1; renderQ(); }

  // ----- fin et comparaison -----
  const verdict = (a, b) => (a.s !== b.s ? (a.s > b.s ? 1 : -1) : Math.abs(a.m - b.m) < 1000 ? 0 : a.m < b.m ? 1 : -1); // 1 : a gagne
  function vsCard(p, me, win) {
    const c = document.createElement("div"); c.className = "du-side" + (win ? " win" : "");
    const n = document.createElement("h3"); n.textContent = p.n + (me ? " (toi)" : "");
    const s = document.createElement("strong"); s.className = "du-pts"; s.textContent = p.s + " / " + duel.N;
    const t = document.createElement("span"); t.textContent = fmtMs(p.m);
    c.append(n, s, t); return c;
  }
  function renderVs(a, b, meIsA) {
    const v = verdict(a, b), me = meIsA ? 1 : -1, box = $("duVs");
    box.replaceChildren(vsCard(a, meIsA, v === 1), vsCard(b, !meIsA, v === -1));
    box.hidden = false;
    $("duEndTitle").textContent = v === 0 ? "Égalité parfaite" : v === me ? "Tu as gagné !" : "Tu as perdu cette fois";
    const tie = a.s === b.s && v !== 0;
    $("duEndSub").textContent = v === 0 ? "Même score, même rapidité : impossible de vous départager." : (tie ? "Même score : départagés au temps. " : "") + (v === me ? "Bravo, " : "Bien joué à ") + (v === me ? "tu bats " + (meIsA ? b.n : a.n) + "." : (meIsA ? b.n : a.n) + ".");
  }
  async function showShare(obj, label) {
    try {
      const link = location.origin + location.pathname + "#duel=" + await encode(obj);
      $("duLink").value = link; $("duShareLab").textContent = label; $("duShare").hidden = false;
      $("duSend").hidden = typeof navigator.share !== "function";
      return link;
    } catch { $("duEndMsg").textContent = "Impossible de créer le lien."; return ""; }
  }
  async function finish() {
    bumpCount("quiz", 1);
    show("end"); $("duVs").hidden = true; $("duShare").hidden = true; $("duEndMsg").textContent = "";
    const N = duel.qs.length, mine = { n: duel.me, s: right, m: ms };
    duel.N = N;
    const miss = results.filter((r) => !r.ok), box = $("duMiss"); box.replaceChildren();
    if (miss.length) {
      const h3 = document.createElement("h3"); h3.textContent = "À revoir (" + miss.length + ")"; box.appendChild(h3);
      miss.forEach((r) => {
        const d = document.createElement("div"); d.className = "rq-m";
        const q = document.createElement("b"); q.textContent = r.q.p.length > 160 ? r.q.p.slice(0, 159) + "…" : r.q.p;
        const an = document.createElement("span"); an.textContent = "Réponse : " + r.q.o[r.q.a];
        d.append(q, an); box.appendChild(d);
      });
    }
    if (duel.role === "host") {
      $("duEndTitle").textContent = right + " / " + N + " en " + fmtMs(ms);
      $("duEndSub").textContent = "Envoie ce lien à ton adversaire : il jouera les mêmes questions, et vous comparerez vos scores.";
      duel.link = await showShare({ k: "c", v: 1, id: duel.id, h: duel.me, hs: right, hm: ms, q: duel.qs.map((x) => ({ p: x.p, s: x.s, o: x.o, a: x.a })) }, "Lien du duel à envoyer");
    } else {
      renderVs(duel.host, mine, false);
      duel.res = { a: duel.host, b: mine };
      const back = await showShare({ k: "r", v: 1, id: duel.id, N, a: duel.host, b: mine }, "Lien pour que " + duel.host.n + " voie le résultat");
      duel.link = back;
    }
  }

  // ----- réception d'un lien -----
  async function openCode(code, fromLink) {
    try {
      const d = validate(await decode(code));
      if (d.k === "r") {
        duel = { role: "view", id: d.id, N: d.N, host: d.a };
        show("end"); $("duMiss").replaceChildren(); $("duShare").hidden = true; $("duEndMsg").textContent = "";
        renderVs(d.a, d.b, true); // l'auteur du duel est a
        $("duEndSub").textContent += "  (" + d.b.n + " a joué contre toi.)";
        return;
      }
      duel = { role: "guest", id: d.id, host: d.h, qs: d.q, me: "" };
      $("duIntroTitle").textContent = d.h.n + " te défie !";
      $("duIntroSub").textContent = d.q.length + " question" + (d.q.length > 1 ? "s" : "") + " en QCM. Réponds vite et juste : en cas d'égalité, le plus rapide gagne. Le score de " + d.h.n + " s'affichera à la fin de ta partie.";
      $("duName2").value = savedName();
      show("intro");
    } catch {
      show("setup"); setTab("join");
      say(fromLink ? "Ce lien de duel est invalide ou incomplet. Demande-le à nouveau à ton ami." : "Ce lien ou ce code n'est pas valide.", true);
    }
  }
  function goGuest() {
    const name = cleanName($("duName2").value);
    if (!name) { $("duName2").focus(); return; }
    store.set(NAME_KEY, name); duel.me = name; begin();
  }

  // ----- événements -----
  function setTab(v) {
    $("duTabs").querySelectorAll(".chip").forEach((c) => c.classList.toggle("active", c.dataset.v === v));
    $("duNew").hidden = v !== "new"; $("duJoin").hidden = v !== "join"; say("");
  }
  $("duTabs").querySelectorAll(".chip").forEach((c) => c.addEventListener("click", () => setTab(c.dataset.v)));
  $("duCount").querySelectorAll(".chip").forEach((c) => c.addEventListener("click", () => { $("duCount").querySelectorAll(".chip").forEach((x) => x.classList.toggle("active", x === c)); count = parseInt(c.dataset.v, 10) || 10; }));
  $("duSel").addEventListener("change", updateInfo);
  $("duStart").addEventListener("click", startHost);
  $("duLoad").addEventListener("click", () => { const v = $("duCode").value.trim(); if (!v) { say("Colle d'abord le lien reçu.", true); return; } say(""); openCode(v, false); });
  $("duGo").addEventListener("click", goGuest);
  $("duName2").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); goGuest(); } });
  $("duDecline").addEventListener("click", () => { duel = null; show("setup"); refresh(); });
  nextBtn.addEventListener("click", next);
  $("duQuit").addEventListener("click", () => { if (confirm("Abandonner ce duel ?")) { duel = null; show("setup"); refresh(); } });
  $("duBackBtn").addEventListener("click", () => { duel = null; show("setup"); setTab("new"); refresh(); });
  $("duCopy").addEventListener("click", async () => {
    const v = $("duLink").value, out = $("duEndMsg");
    try { await navigator.clipboard.writeText(v); out.textContent = "Lien copié !"; }
    catch { const i = $("duLink"); i.focus(); i.select(); try { out.textContent = document.execCommand("copy") ? "Lien copié !" : "Sélectionne le lien et copie-le."; } catch { out.textContent = "Sélectionne le lien et copie-le."; } }
  });
  $("duSend").addEventListener("click", () => {
    const v = $("duLink").value; if (!v || !navigator.share) return;
    navigator.share({ title: "Duel Clippo", text: "Relève mon défi sur Clippo !", url: v }).catch(() => { /* annulé */ });
  });
  document.addEventListener("keydown", (e) => {
    if (!panel.classList.contains("active") || play.hidden || e.ctrlKey || e.metaKey || e.altKey) return;
    if (/^[1-6]$/.test(e.key) && !answered && duel && duel.qs[qi] && +e.key <= duel.qs[qi].o.length) pick(+e.key - 1);
    else if (e.key === "Enter" && answered) { e.preventDefault(); next(); }
  });

  refreshers.duel = () => { if (!setup.hidden) refresh(); };

  // lien reçu : #duel=CLPD1-… (on passe tout de suite sur l'onglet Duel)
  const startHash = typeof START_HASH === "string" ? START_HASH : location.hash;
  if (startHash.startsWith("#duel=")) {
    try { history.replaceState(null, "", "#/duel"); } catch { /* ignoré */ }
    openCode(startHash.slice(1), true);
  }
  refresh();
})();

/* ---------- Démarrage ---------- */
renderHome();
(() => { const m = location.hash.match(/^#\/([a-z]+)/); openTab(m ? m[1] : "home", false); })();

/* ---------- Réglages : couleur du fond ---------- */
(function () {
  const KEY = "clippo_theme";
  function apply(t) {
    if (t && t !== "clair") document.documentElement.setAttribute("data-theme", t); else document.documentElement.removeAttribute("data-theme");
    document.querySelectorAll(".theme-btn").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.theme === (t || "clair"))));
  }
  let cur = "clair"; try { cur = localStorage.getItem(KEY) || "clair"; } catch { /* ignoré */ }
  apply(cur);
  document.querySelectorAll(".theme-btn").forEach((b) => b.addEventListener("click", () => {
    try { localStorage.setItem(KEY, b.dataset.theme); } catch { /* ignoré */ }
    apply(b.dataset.theme);
  }));
})();
