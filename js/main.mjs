// Entry module for pattern-matching-lesson10 (v31).
// Uses adapter.renderCaption as the SINGLE owner of #caption -> ZERO blinking!
// Adds clean topbar 中文 | EN toggle synced 1:1 with #audio-lang (page + video),
// while #sub-lang remains completely independent (zh / en / both / off).

import dataZh from "./data-zh.mjs?v=3";
import dataEn from "./data-en.mjs?v=3";
import wordsZh from "./words-zh.mjs?v=3";
import wordsEn from "./words-en.mjs?v=3";
import reaxMeta from "./reax-meta.mjs?v=3";
import { mountInteractive } from "./engine.mjs?v=3";
import { renderScene } from "./stage.mjs?v=5";
import { mountLab } from "./lab.mjs?v=3";
import { mountQuiz } from "./quiz.mjs?v=3";
import { COPY } from "./i18n.mjs?v=4";

const packs = { zh: dataZh, en: dataEn };
const wordsByLang = { zh: wordsZh, en: wordsEn };

const params = new URLSearchParams(location.search);
const initAudio = params.get("audio") === "en" ? "en" : "zh";
const rawSub = params.get("sub");
let subMode = ["zh", "en", "both", "off"].includes(rawSub) ? rawSub : initAudio;
const engineInitSub = subMode === "both" ? initAudio : subMode;

let engineApi = null;
let curLang = initAudio;
let curSceneKey = "";
let curUttId = "";
let lastCapKey = "";
let txQuery = "";

const reaxAudio = new Audio();
const fmt = (s) => {
  const sec = Math.max(0, Math.floor(s || 0));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
};
const escapeHtml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const sceneStartMap = (lang) =>
  Object.fromEntries(packs[lang].scenes.map((s) => [s.key, Math.round(s.start * 10) / 10]));

const lab = mountLab(document.getElementById("lab"));
const quiz = mountQuiz(document.getElementById("quiz-section"), {
  onReview: (sec) => {
    document.getElementById("watch")?.scrollIntoView({ behavior: "smooth", block: "start" });
    engineApi?.locate(sec);
  },
});

function syncTopLangButtons(lang) {
  document.querySelectorAll("[data-site-lang]").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(btn.getAttribute("data-site-lang") === lang));
  });
}

function renderMarkers(data) {
  const box = document.getElementById("seek-markers");
  if (!box || !data?.duration) return;
  const dots = [];
  for (const s of data.scenes) {
    if (s.question) {
      const pct = Math.min(99, Math.max(1, (s.end / data.duration) * 100));
      dots.push(`<i class="seek-dot ckpt" style="left:${pct.toFixed(2)}%" title="${s.title}"></i>`);
    }
    if (s.params?.allowTrial) {
      const pct = Math.min(99, Math.max(1, (s.start / data.duration) * 100));
      dots.push(`<i class="seek-dot trial" style="left:${pct.toFixed(2)}%" title="${s.title}"></i>`);
    }
  }
  box.innerHTML = dots.join("");
}

function renderTranscript(data, activeUttId) {
  const list = document.getElementById("tx-list");
  if (!list) return;
  const L = COPY[curLang];
  const other = curLang === "zh" ? "en" : "zh";
  const otherIdx = Object.fromEntries(packs[other].captions.map((c) => [c.utteranceId, c.text]));
  const q = txQuery.trim().toLowerCase();
  const rows = data.captions.filter((c) => !q || c.text.toLowerCase().includes(q) || (otherIdx[c.utteranceId] || "").toLowerCase().includes(q));
  if (!rows.length) { list.innerHTML = `<p class="muted" style="padding:6px 4px;margin:0">${L.noMatches}</p>`; return; }
  list.innerHTML = rows
    .map((c) => `<button type="button" class="tx-item${c.utteranceId === activeUttId ? " active" : ""}" data-seek="${c.start}"><span class="tx-t">${fmt(c.start)}</span>${escapeHtml(c.text)}</button>`)
    .join("");
  list.querySelectorAll("[data-seek]").forEach((b) => b.addEventListener("click", () => engineApi?.locate(Number(b.getAttribute("data-seek")))));
}

function renderNotes(scene) {
  const box = document.getElementById("notes-box");
  if (!box || !scene) return;
  const L = COPY[curLang];
  const lines = L.sceneNotes[scene.key] || [];
  const fm = L.sceneFormulas?.[scene.key];
  const fmHtml = fm
    ? `<div class="notes-formula">
        <div class="notes-formula-lbl">${escapeHtml(L.formulaLabel)}</div>
        <div class="notes-formula-expr">${fm.expr}</div>
        ${fm.desc ? `<p class="notes-formula-desc">${fm.desc}</p>` : ""}
      </div>`
    : "";
  box.innerHTML = `
    <h4>${scene.chapter}. ${escapeHtml(scene.title)}</h4>
    <ul class="notes-list">${lines.map((l) => `<li>${escapeHtml(l)}</li>`).join("")}</ul>
    ${fmHtml}
    <button type="button" class="notes-replay" id="btn-replay-scene">${L.replayScene}</button>
    <p class="notes-limit"><strong>${L.notesLimitTitle}：</strong>${escapeHtml(L.notesLimit)}</p>
  `;
  box.querySelector("#btn-replay-scene")?.addEventListener("click", () => engineApi?.locate(scene.start));
}

function buildKaraokeHtml(text, words, spokenCount) {
  if (!words || !words.length) return escapeHtml(text);
  const isWordChar = (ch) => /[\p{L}\p{N}]/u.test(ch);
  let targetAlnum = 0;
  for (let i = 0; i < spokenCount; i++) {
    for (const ch of words[i][0]) if (isWordChar(ch)) targetAlnum++;
  }
  let seen = 0, splitIdx = 0;
  for (let i = 0; i < text.length; i++) {
    if (seen >= targetAlnum) break;
    if (isWordChar(text[i])) seen++;
    splitIdx = i + 1;
  }
  while (splitIdx < text.length && !isWordChar(text[splitIdx]) && text[splitIdx] !== " ") splitIdx++;
  return `<span class="kw spoken">${escapeHtml(text.slice(0, splitIdx))}</span><span class="kw">${escapeHtml(text.slice(splitIdx))}</span>`;
}

// SINGLE OWNER of #caption — called directly by engine.mjs, ZERO frame-to-frame blinking!
function renderCaption(capEl, { state, data, cue, capText, qOpen }) {
  if (subMode === "off" || state.trial || qOpen) {
    if (!capEl.hidden) capEl.hidden = true;
    lastCapKey = `hidden|${subMode}|${qOpen}|${Boolean(state.trial)}`;
    return;
  }
  const activeCue = cue || data.captions.filter((c) => c.end <= state.time).slice(-1)[0];
  const keepPrev = cue || (activeCue && state.time - activeCue.end < 0.8);
  if (!keepPrev || !activeCue) {
    if (!capText) {
      if (!capEl.hidden) capEl.hidden = true;
      lastCapKey = "empty";
      return;
    }
    const key = `plain|${subMode}|${capText}`;
    if (key !== lastCapKey) {
      lastCapKey = key;
      capEl.textContent = capText;
    }
    capEl.hidden = false;
    return;
  }

  const lang = data.lang;
  const other = lang === "zh" ? "en" : "zh";
  const words = wordsByLang[lang]?.[activeCue.utteranceId];
  let spokenCount = 0;
  if (words?.length) {
    for (let i = 0; i < words.length; i++) {
      if (state.time >= words[i][1]) spokenCount = i + 1;
    }
  }

  const key = `${subMode}|${lang}|${activeCue.utteranceId}|${spokenCount}|${capText}`;
  if (key === lastCapKey) return;
  lastCapKey = key;

  if (subMode === lang && words?.length) {
    capEl.innerHTML = buildKaraokeHtml(activeCue.text, words, spokenCount);
  } else if (subMode === "both") {
    const primary = buildKaraokeHtml(activeCue.text, words, spokenCount);
    const alt = packs[other].captions.find((c) => c.utteranceId === activeCue.utteranceId)?.text || "";
    capEl.innerHTML = `${primary}${alt ? `<span class="cap-sub">${escapeHtml(alt)}</span>` : ""}`;
  } else {
    // Independent single other-language caption (no karaoke mismatch)
    capEl.textContent = capText || packs[subMode]?.captions.find((c) => c.utteranceId === activeCue.utteranceId)?.text || "";
  }
  capEl.hidden = false;
}

function applyPage(lang) {
  curLang = lang === "en" ? "en" : "zh";
  const L = COPY[curLang];
  document.documentElement.lang = curLang === "en" ? "en" : "zh-CN";
  document.title = L.docTitle;
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  set("skip-link", L.skip); set("brand-text", L.brand);
  set("nav-watch", L.navWatch); set("nav-lab", L.navLab); set("nav-quiz", L.navQuiz);
  set("page-eyebrow", L.eyebrow); set("page-h1", L.h1); set("page-subtitle", L.subtitle); set("page-footer", L.byline);
  set("lbl-speed", L.speed); set("lbl-audio", L.audio); set("lbl-sub", L.sub);
  set("fullscreen", document.fullscreenElement ? L.exitFullscreen : L.fullscreen);
  set("ckpt-label", L.ckptLabel); set("continue", L.cont); set("hold", L.hold);
  set("stage-action", L.tryBtn); set("return", L.returnBtn); set("page-colophon", L.colophon);
  set("tab-chapters", L.sideTabs.chapters); set("tab-transcript", L.sideTabs.transcript); set("tab-notes", L.sideTabs.notes);
  const focusBtn = document.getElementById("btn-focus");
  const isFocus = document.getElementById("lesson-player")?.classList.contains("is-focus");
  if (focusBtn) focusBtn.textContent = isFocus ? L.exitFocus : L.focus;
  const offOpt = document.querySelector('#sub-lang option[value="off"]');
  if (offOpt) offOpt.textContent = L.subOff;
  const bothOpt = document.querySelector('#sub-lang option[value="both"]');
  if (bothOpt) bothOpt.textContent = L.subBoth;
  const srch = document.getElementById("tx-search");
  if (srch) srch.placeholder = L.searchPh;
  const dl = document.getElementById("fact-list");
  if (dl) dl.innerHTML = L.facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("");
  const subSel = document.getElementById("sub-lang");
  if (subSel && subMode === "both") subSel.value = "both";
  syncTopLangButtons(curLang);
  renderMarkers(packs[curLang]);
  lastCapKey = ""; curSceneKey = ""; curUttId = "";
  lab.setLang(curLang);
  quiz.setLang(curLang, sceneStartMap(curLang));
}

const mqlMobile = window.matchMedia("(max-width: 640px)");
function syncResponsiveViewBox() {
  const svg = document.getElementById("stage");
  if (!svg) return;
  const mobileCompact = mqlMobile.matches && !document.fullscreenElement;
  // On phones, crop away the right-hand margin note (already shown cleanly in the Notes tab)
  // so the main geometry renders ~1.4x larger and crisp!
  svg.setAttribute("viewBox", mobileCompact ? "24 24 684 510" : "0 0 960 640");
  svg.style.aspectRatio = mobileCompact ? "684 / 510" : "960 / 640";
}

function wireControls() {
  syncResponsiveViewBox();
  mqlMobile.addEventListener?.("change", syncResponsiveViewBox);
  document.addEventListener("fullscreenchange", syncResponsiveViewBox);

  // Topbar page + video language pill -> switches audioLang & entire page, keeps sub-lang independent!
  document.querySelectorAll("[data-site-lang]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.getAttribute("data-site-lang");
      if (target && target !== curLang) engineApi?.setAudioLang(target);
    });
  });

  document.querySelectorAll(".side-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      const target = tab.getAttribute("data-side");
      document.querySelectorAll(".side-tab").forEach((t) => t.classList.toggle("active", t === tab));
      document.querySelectorAll(".side-pane").forEach((p) => p.classList.toggle("active", p.id === `pane-${target}`));
    });
  });
  document.getElementById("tx-search")?.addEventListener("input", (ev) => {
    txQuery = ev.target.value || "";
    renderTranscript(packs[curLang], curUttId);
  });
  const toggleFocus = () => {
    const playerEl = document.getElementById("lesson-player");
    if (!playerEl) return;
    const on = playerEl.classList.toggle("is-focus");
    const btn = document.getElementById("btn-focus");
    if (btn) btn.textContent = on ? COPY[curLang].exitFocus : COPY[curLang].focus;
    setTimeout(() => engineApi?.fitStage?.(), 20);
  };
  document.getElementById("btn-focus")?.addEventListener("click", toggleFocus);
  document.addEventListener("keydown", (ev) => {
    if (ev.key.toLowerCase() === "f" && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) {
      if (!document.fullscreenElement) toggleFocus();
    }
  });
  const subSel = document.getElementById("sub-lang");
  subSel?.addEventListener("change", (ev) => {
    const v = ev.target.value;
    subMode = v; lastCapKey = "";
    if (v === "both") { ev.stopImmediatePropagation(); engineApi?.setCaptionLang(curLang); subSel.value = "both"; }
  }, true);
  document.getElementById("choices")?.addEventListener("click", (ev) => {
    const btn = ev.target.closest("button");
    if (!btn) return;
    const idx = Array.from(btn.parentElement.children).indexOf(btn);
    const scene = engineApi?.sceneAt(engineApi.state.time);
    const clip = scene ? reaxMeta[scene.key]?.[curLang]?.[idx] : null;
    const muted = document.getElementById("interactive-audio")?.muted;
    reaxAudio.pause();
    if (clip && !muted) { reaxAudio.src = clip; reaxAudio.currentTime = 0; reaxAudio.play().catch(() => {}); }
  });
}

const adapter = {
  renderScene: (scene, time, state, data) => renderScene(scene, time, state, data),
  renderCaption,
  trialBaseline: () => ({ tau: 0.75 }),
  trialBad: (state) => Number(state.trial?.tau ?? 0.75) <= 0.6,
  reportTrial: (state, _scene, data) => COPY[data.lang === "en" ? "en" : "zh"].trialStatus(Number(state.trial?.tau ?? 0.75)),
  wire: (api) => {
    engineApi = api;
    document.getElementById("stage-action")?.addEventListener("click", () => {
      const scene = api.sceneAt(api.state.time);
      if (scene?.params?.allowTrial) api.beginTrial(scene);
    });
    document.getElementById("return")?.addEventListener("click", () => api.endTrial());
    wireControls();
  },
  syncBench: (state, scene, data) => {
    if (scene?.key !== curSceneKey) {
      curSceneKey = scene?.key || "";
      renderNotes(scene);
      renderTranscript(data, curUttId);
    }
    const activeCue = data.captions.find((c) => state.time >= c.start && state.time < c.end);
    const nextUtt = activeCue?.utteranceId || "";
    if (nextUtt !== curUttId) {
      curUttId = nextUtt;
      document.querySelectorAll("#tx-list .tx-item").forEach((el, idx) => {
        const cap = data.captions[idx];
        if (!txQuery.trim() && cap) el.classList.toggle("active", cap.utteranceId === curUttId);
      });
    }
    const actionBtn = document.getElementById("stage-action");
    if (actionBtn) actionBtn.hidden = Boolean(state.trial) || !scene?.params?.allowTrial;
    const banner = document.getElementById("trial-banner");
    const desc = document.getElementById("trial-description");
    if (!banner || !desc) return;
    banner.hidden = !state.trial;
    if (!state.trial) return;
    const L = COPY[data.lang === "en" ? "en" : "zh"];
    const tau = Number(state.trial.tau ?? 0.75);
    let wrap = banner.querySelector(".trial-inline");
    if (!wrap) {
      wrap = document.createElement("span");
      wrap.className = "trial-inline";
      wrap.innerHTML = `<input id="trial-tau" type="range" min="0.5" max="1" step="0.02" value="${tau}" aria-label="Tolerance tau"><strong class="mono" id="trial-tau-val">τ = ${tau.toFixed(2)}</strong>`;
      banner.insertBefore(wrap, document.getElementById("return"));
      wrap.querySelector("#trial-tau").addEventListener("input", (ev) => {
        const val = Number(ev.target.value);
        const valEl = wrap.querySelector("#trial-tau-val");
        if (valEl) valEl.textContent = `τ = ${val.toFixed(2)}`;
        engineApi?.editTrial((tr) => { tr.tau = val; });
      });
    } else {
      const inp = wrap.querySelector("#trial-tau");
      if (inp && Math.abs(Number(inp.value) - tau) > 0.001) inp.value = String(tau);
      const valEl = wrap.querySelector("#trial-tau-val");
      if (valEl) valEl.textContent = `τ = ${tau.toFixed(2)}`;
    }
    desc.textContent = L.trialPrompt;
  },
  applyI18n: (d) => applyPage(d.lang),
};

mountInteractive({
  data: packs[initAudio],
  lang: initAudio,
  audioUrl: `media/${initAudio}.m4a?v=${packs[initAudio].audioSha256.slice(0, 10)}`,
  packs,
  audioLang: initAudio,
  subLang: engineInitSub,
  adapter,
});

if (subMode === "both") {
  const subSel = document.getElementById("sub-lang");
  if (subSel) subSel.value = "both";
}
applyPage(initAudio);

const seekParam = Number(params.get("t"));
if (Number.isFinite(seekParam) && seekParam > 0 && engineApi) {
  setTimeout(() => engineApi.locate(seekParam), 80);
}
