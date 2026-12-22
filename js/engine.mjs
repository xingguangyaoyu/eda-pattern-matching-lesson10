// Generic interactive-lesson engine (single-lesson player).
// Adapted from the approved floorplanning-studio player pattern:
//  - audio.currentTime drives renderAt(time); no separate visual timer
//  - seek gestures keep prior play intent; explicit pause/hide/trial cancel it
//  - question clock: 10s no-action reveal, then 4s reading, then continue
//  - trial copies the current scene state; undo/reset touch the copy only
// v24 (based on the v23 engine proven in detail-routing-lesson06 and
// global-routing-lesson02, 2026-12-15):
//  - audioLang picks the audio track + scene timings + stage/page language;
//    captionLang picks which language's caption text is shown (or "off").
//    Captions are matched by utterance id, so a Chinese sentence shows the
//    matching English line at the moment that sentence is spoken.
//  - the caption strip lives INSIDE the 960x640 stage canvas; fitStage()
//    sizes the frame to 3:2 in fullscreen so the caption stays on screen.
//  - host contract: see references/player-runtime.md (required nodes:
//    .player, .stage-wrap, .stage-frame, #stage, #caption, #audio-lang,
//    #sub-lang, #play, #seek, #speed, #mute, #fullscreen, #question, ...).
// Lesson-specific rendering, metrics and controls live in stage.mjs.

const CACHE = "v24";

export function mountInteractive({ data, lang, audioUrl, adapter, packs, audioLang, subLang }) {
  const $ = (s) => document.querySelector(s);
  const QA = new URLSearchParams(location.search).get("qa") === "1";
  const audioKey = (QA ? "qa:" : "") + "lesson-audio-lang:" + data.id;
  const subKey = (QA ? "qa:" : "") + "lesson-sub-lang:" + data.id;
  let packMap = packs && Object.keys(packs).length ? packs : { [data.lang]: data };
  let audioLangCur = packMap[audioLang] ? audioLang : data.lang;
  let captionLang = subLang === "off" || packMap[subLang] ? subLang : audioLangCur;
  let captionOn = captionLang !== "off";
  data = packMap[audioLangCur];
  let currentPack = data;

  const state = { time: 0, trial: null, savedTime: null, trialSel: null, history: [] };

  const stage = $("#stage");
  const audio = new Audio(audioUrl || `media/${data.lang}.m4a?v=${data.audioSha256.slice(0, 10)}`);
  audio.id = "interactive-audio";
  audio.preload = "metadata";
  audio.hidden = true;
  $(".player").append(audio);

  let playing = false, raf = 0, epoch = 0, disposed = false, languageRequest = 0;
  let q = null, qKey = null, qTimer = 0, qLast = 0, lastQ = undefined;
  const asked = new Set(), answers = new Map();
  let seekController = null;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");

  const clock = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
  const ui = () => currentPack.ui;
  const sceneAt = (t) => currentPack.scenes.find((s) => t >= s.start && t < s.end) || currentPack.scenes[currentPack.scenes.length - 1];

  // Caption text lives in the data packs; index by utterance id so the subtitle
  // language can differ from the audio language.
  const capIndex = {};
  for (const [l, p] of Object.entries(packMap)) {
    capIndex[l] = new Map((p.captions || []).map((c) => [c.utteranceId, c.text]));
  }

  function stopQ() { clearInterval(qTimer); qTimer = 0; }

  function captionText(utteranceId, ownText, sourceKey) {
    if (captionLang === "off") return "";
    if (captionLang === currentPack.lang) return ownText;
    const alt = capIndex[captionLang]?.get(utteranceId);
    if (alt != null) return alt;
    // Fall back to the last caption of the same scene in the subtitle pack.
    const altPack = packMap[captionLang];
    if (!altPack) return ownText;
    let last = null;
    for (const c of altPack.captions) {
      if (c.sourceKey === sourceKey) last = c;
      if (c.utteranceId === utteranceId) return c.text;
    }
    return last ? last.text : ownText;
  }

  // A checkpoint holds the clock just past the last caption of its scene; keep
  // that line on screen instead of leaving the caption strip blank.
  function heldCaption() {
    const scene = sceneAt(state.time);
    if (!scene.question || state.time < scene.end - 0.08) return "";
    const own = currentPack.captions.filter((c) => c.sourceKey === scene.key);
    if (!own.length) return "";
    const last = own[own.length - 1];
    return captionText(last.utteranceId, last.text, scene.key);
  }

  function holdQ() {
    stopQ();
    const scene = sceneAt(state.time);
    if (!q && scene.question) { q = questionClock(); qKey = scene.key; }
    if (q) q.held = true;
    const el = $("#countdown");
    if (el) el.textContent = ui().question.held;
  }

  function renderQuestion(scene) {
    const key = !state.trial && scene.question && state.time >= scene.end - 0.06 ? scene.key : null;
    if (key === lastQ) return;
    lastQ = key;
    $("#question").hidden = !key;
    if (!key) {
      $("#choices").replaceChildren();
      $("#question-title").textContent = "";
      $("#answer").textContent = "";
      $("#countdown").textContent = "";
      return;
    }
    const item = scene.question;
    $("#question-title").textContent = item.prompt;
    $("#choices").replaceChildren();
    $("#answer").textContent = "";
    item.choices.forEach((text, index) => {
      const b = document.createElement("button");
      b.textContent = text;
      b.setAttribute("aria-pressed", String(answers.get(key) === index));
      b.onclick = () => {
        const held = !!q?.held;
        pause();
        answers.set(key, index);
        asked.add(key);
        if (!q || qKey !== key) { q = questionClock(); qKey = key; }
        stopQ();
        if (held) { q.phase = "explanation"; q.left = 4; q.held = true; }
        else { revealQuestion(q); qLast = performance.now(); qTimer = setInterval(advanceQ, 200); }
        lastQ = undefined;
        render();
      };
      $("#choices").append(b);
    });
    if (answers.has(key)) $("#answer").textContent = item.replies[answers.get(key)];
  }

  // ---- fullscreen: fit the 16:9 frame inside the available area so the
  // caption strip (inside the frame) is never pushed out of view ----
  function fitStage() {
    const player = $(".player");
    if (!player) return;
    if (document.fullscreenElement !== player) { player.style.removeProperty("--stage-w"); return; }
    const wrap = player.querySelector(".stage-wrap");
    const frame = player.querySelector(".stage-frame");
    if (!wrap || !frame) return;
    const wr = wrap.getBoundingClientRect();
    let reserve = 0;
    for (const sel of ["#question", "#trial-banner"]) {
      const el = player.querySelector(sel);
      if (!el || el.hidden) continue;
      if (sel === "#question" && frame.contains(el)) continue;
      const cs = getComputedStyle(el);
      if (cs.position === "absolute" || cs.position === "fixed") continue;
      reserve += el.getBoundingClientRect().height + 8;
    }
    const availH = Math.max(120, wr.height - reserve - 4);
    const availW = Math.max(120, wr.width - 4);
    // the stage canvas is 960 × 640 (3:2); fit it by width or by height
    const w = Math.floor(Math.min(availW, availH * 960 / 640));
    player.style.setProperty("--stage-w", w + "px");
  }

  function syncControls() {
    const aa = $("#audio-lang");
    if (aa) aa.value = audioLangCur;
    const sa = $("#sub-lang");
    if (sa) sa.value = captionLang;
    const cc = $("#cc");
    if (cc) cc.setAttribute("aria-pressed", String(captionLang !== "off"));
    const mute = $("#mute");
    if (mute) mute.textContent = audio.muted ? ui().unmute : ui().mute;
  }

  function render() {
    const focused = stage.contains(document.activeElement)
      ? document.activeElement.closest("[data-hit], [data-cell]") : null;
    const focusAttribute = focused?.hasAttribute("data-cell") ? "data-cell" : "data-hit";
    const focusKey = focused?.getAttribute(focusAttribute);
    const scene = sceneAt(state.time);
    state.qPhase = q && qKey === scene.key ? q.phase : null;
    state.qAnswered = answers.has(scene.key);
    stage.dataset.lesson = data.id;
    stage.dataset.lang = data.lang;
    stage.dataset.questionPhase = state.qPhase || "";
    stage.dataset.trial = String(!!state.trial);
    stage.dataset.scene = scene.key;
    stage.dataset.time = state.time.toFixed(3);
    stage.innerHTML = adapter.renderScene(scene, state.time, state, data);
    adapter.wireDynamic?.(stage, api, scene);
    const action = $("#stage-action");
    if (action) {
      const draggable = !!stage.querySelector('[data-hit="point"], [data-cell][role="button"]');
      action.hidden = !state.trial && scene.params?.allowTrial === false;
      action.textContent = state.trial ? ui().return : data.lang === "zh"
        ? (draggable ? "拖动或点此尝试" : "点此试一试")
        : (draggable ? "Drag or tap to try" : "Tap to try");
      action.dataset.mode = state.trial ? "trial" : "ready";
    }

    $("#clock").textContent = clock(state.time) + " / " + clock(data.duration);
    $("#seek").value = state.time;
    const playBtn = $("#play");
    if (playBtn) {
      playBtn.textContent = playing ? ui().pause : qTimer ? ui().holdPlay : ui().play;
      playBtn.setAttribute("aria-label", playBtn.textContent);
    }
    // Captions: active utterance in the audio language → text in the subtitle
    // language. Gaps < 0.8 s keep the previous line so the strip does not blink.
    let capText = "";
    if (state.trial) {
      capText = "";
    } else {
      const cue = currentPack.captions.find((c) => state.time >= c.start && state.time < c.end);
      if (cue) capText = captionText(cue.utteranceId, cue.text, cue.sourceKey);
      else {
        const prev = currentPack.captions.filter((c) => c.end <= state.time).slice(-1)[0];
        if (prev && state.time - prev.end < 0.8) capText = captionText(prev.utteranceId, prev.text, prev.sourceKey);
        else capText = heldCaption();
      }
    }
    const capEl = $("#caption");
    if (capEl) {
      if (adapter.renderCaption) {
        adapter.renderCaption(capEl, { state, scene, data, currentPack, cue: currentPack.captions.find((c) => state.time >= c.start && state.time < c.end) || null, capText, captionLang, qOpen: !$("#question").hidden });
      } else {
        capEl.textContent = capText;
        capEl.hidden = captionLang === "off" || !capText;
      }
    }
    const noteEl = $("#stage-note");
    if (noteEl) noteEl.textContent = adapter.stageNote?.(scene, state, data) || "";

    $("#trial-banner").hidden = !state.trial;
    if (state.trial) {
      $("#trial-description").textContent = ui().trialPrefix + clock(state.savedTime ?? state.time) + ui().trialSuffix;
    }
    const metrics = $("#metrics");
    if (metrics) {
      metrics.textContent = state.trial ? adapter.reportTrial(state, scene, data) : ui().trialIdle;
      metrics.classList.toggle("bad", !!(state.trial && adapter.trialBad?.(state, scene)));
    }

    if ($("#undo")) $("#undo").disabled = !state.history.length;
    for (const b of document.querySelectorAll("[data-chapter]")) {
      b.setAttribute("aria-current", String(Number(b.dataset.chapter) === scene.chapter));
    }
    adapter.syncBench?.(state, scene, data);
    if ($("#start-trial")) $("#start-trial").disabled = !state.trial && scene.params?.allowTrial === false;
    renderQuestion(scene);
    // Order matters only for caption hiding over a question; renderQuestion
    // just toggled #question, so hide the strip while the question is open.
    if (capEl && !adapter.renderCaption) {
      const qOpen = !$("#question").hidden;
      if (qOpen && capText) { capEl.hidden = true; }
    }
    fitStage();
    if (focusKey != null) {
      stage.querySelector(`[${focusAttribute}="${focusKey}"]`)?.focus({ preventScroll: true });
    }
  }


  // ---- trial lifecycle (copy of the verified semantics) ----
  function beginTrial(scene, sel) {
    if (scene.params?.allowTrial === false && !state.trial) return;
    // Entering a trial always freezes the narration: audio, clock, question timers.
    holdQ();
    pause();
    if (!state.trial) {
      state.savedTime = state.time;
      state.trial = adapter.trialBaseline(scene, state, data);
      state.trialSel = adapter.defaultSel?.(scene, state) ?? null;
      state.history = [];
    }
    if (sel != null) state.trialSel = sel;
    lastQ = undefined;
    render();
  }
  function endTrial() {
    state.time = state.savedTime ?? state.time;
    audio.currentTime = state.time;
    state.trial = null; state.savedTime = null; state.trialSel = null; state.history = [];
    if ($("#bench-msg")) $("#bench-msg").textContent = "";
    lastQ = undefined;
    render();
  }
  function editTrial(f) {
    if (!state.trial) return;
    if ($("#bench-msg")) $("#bench-msg").textContent = "";
    state.history.push(JSON.parse(JSON.stringify(state.trial)));
    f(state.trial);
    render();
  }
  function undoTrial() {
    if ($("#bench-msg")) $("#bench-msg").textContent = "";
    if (state.history.length) state.trial = state.history.pop();
    render();
  }
  function resetTrial() {
    if (!state.trial) return;
    if ($("#bench-msg")) $("#bench-msg").textContent = "";
    const scene = sceneAt(state.savedTime ?? state.time);
    state.trial = adapter.trialBaseline(scene, { time: state.savedTime ?? state.time }, data);
    state.history = [];
    render();
  }

  // ---- playback ----
  function pause() {
    seekController?.cancel();
    playing = false;
    epoch++;
    audio.pause();
    cancelAnimationFrame(raf); raf = 0;
    render();
  }
  function locate(t, { keepTrial = false } = {}) {
    holdQ(); q = null; qKey = null;
    state.time = Math.max(0, Math.min(data.duration, t));
    if (!keepTrial) { state.trial = null; state.savedTime = null; state.trialSel = null; state.history = []; }
    if ($("#bench-msg")) $("#bench-msg").textContent = "";
    audio.currentTime = state.time;
    for (const s of data.scenes) if (t < s.end) { asked.delete(s.key); answers.delete(s.key); }
    lastQ = undefined;
    $("#countdown").textContent = ui().question.seekNote;
    render();
  }
  function play() {
    seekController?.cancel();
    holdQ(); q = null; qKey = null;
    if (state.trial) endTrial();
    if (state.time >= data.duration - 0.015) {
      state.time = 0; asked.clear(); answers.clear();
    }
    audio.currentTime = state.time;
    audio.playbackRate = Number($("#speed").value);
    playing = true;
    const token = ++epoch;
    render();
    audio.play().then(() => {
      if (playing && token === epoch) { cancelAnimationFrame(raf); raf = requestAnimationFrame(frameLoop); }
    }).catch(() => {
      if (token !== epoch) return;
      pause();
      const m = $("#metrics");
      if (m) m.textContent = ui().playFail;
    });
  }
  function continueQ() {
    stopQ(); q = null; qKey = null;
    const scene = sceneAt(state.time);
    if (scene.question) { asked.add(scene.key); state.time = scene.end; audio.currentTime = scene.end; }
    play();
  }
  function advanceQ() {
    if (!q || q.held || state.trial || document.hidden) return;
    const now = performance.now();
    const action = advanceQuestion(q, (now - qLast) / 1000);
    qLast = now;
    if (action === "reveal") {
      const scene = data.scenes.find((s) => s.key === qKey);
      answers.set(scene.key, scene.question.answer);
      lastQ = undefined;
      render();
    }
    if (action === "continue") { continueQ(); return; }
    const qUi = ui().question;
    $("#countdown").textContent = q.phase === "thinking"
      ? `${Math.ceil(q.left)} ${qUi.thinking}`
      : `${qUi.explanationPrefix}${Math.ceil(q.left)}${qUi.explanationSuffix}`;
  }

  function tick() {
    if (!playing || disposed || seekController?.active) return;
    const next = Math.min(data.duration, audio.currentTime);
    const stop = data.scenes.find((s) => s.question && !asked.has(s.key) && state.time < s.end - 0.02 && next >= s.end - 0.02);
    state.time = stop ? stop.end - 0.02 : next;
    if (stop) {
      asked.add(stop.key);
      audio.currentTime = state.time;
      pause();
      q = questionClock(); qKey = stop.key; qLast = performance.now();
      stopQ();
      qTimer = setInterval(advanceQ, 200);
      advanceQ();
      render();
      return;
    }
    render();
    if (state.time >= data.duration - 0.015) { state.time = data.duration; pause(); return; }
  }
  const frameLoop = () => {
    if (!playing || disposed) return;
    tick();
    if (playing && !disposed) raf = requestAnimationFrame(frameLoop);
  };
  // The audio clock also drives rendering when rAF is throttled (occluded tab);
  // timeupdate fires only while audio actually plays, so paused states stay put.
  audio.addEventListener("timeupdate", () => {
    if (playing && !disposed && !seekController?.active) tick();
  });

  // ---- chapters / steps ----
  function jumpTo(t) {
    const resume = playing;
    pause();
    locate(t);
    if (resume) play();
  }

  function rebuildNav() {
    const chap = $("#chapters");
    chap.replaceChildren();
    for (const c of data.chapters) {
      const s = data.scenes.find((x) => x.chapter === c.id);
      if (!s) continue;
      const b = document.createElement("button");
      b.textContent = clock(s.start) + " " + c.id + ". " + c.title;
      b.dataset.chapter = c.id;
      b.onclick = () => jumpTo(s.start);
      chap.append(b);
    }
    const steps = $("#steps");
    if (steps) {
      steps.replaceChildren();
      for (const s of data.scenes) {
        const o = document.createElement("option");
        o.value = s.start;
        o.textContent = clock(s.start) + " " + s.title;
        steps.append(o);
      }
      steps.onchange = () => jumpTo(Number(steps.value));
    }
  }

  // ---- audio language switch: same scene key + in-scene fraction ----
  function setAudioLang(lang) {
    if (!packMap[lang] || lang === audioLangCur) return;
    const request = ++languageRequest;
    pause(); holdQ();
    const s = sceneAt(state.time);
    const frac = (state.time - s.start) / Math.max(0.001, s.end - s.start);
    const savedFrac = state.savedTime != null
      ? (state.savedTime - s.start) / Math.max(0.001, s.end - s.start) : null;
    const trial = state.trial;
    const benchMsg = $("#bench-msg");
    const messageKey = benchMsg && Object.keys(data.ui.inputs || {}).find(
      (key) => data.ui.inputs[key] === benchMsg.textContent && benchMsg.textContent
    );
    audioLangCur = lang;
    currentPack = packMap[lang];
    data = currentPack;
    audio.src = `media/${lang}.m4a?v=${data.audioSha256.slice(0, 10)}`;
    try { localStorage.setItem(audioKey, lang); } catch {}
    document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
    for (const b of document.querySelectorAll("[data-lang]")) {
      b.setAttribute("aria-pressed", String(b.dataset.lang === lang));
    }
    rebuildNav();
    adapter.applyI18n?.(data);
    if (benchMsg) benchMsg.textContent = messageKey ? data.ui.inputs[messageKey] || "" : "";
    syncControls();
    $("#seek").max = data.duration;
    const s2 = data.scenes.find((x) => x.key === s.key) || data.scenes[0];
    state.time = s2.start + frac * (s2.end - s2.start);
    state.savedTime = savedFrac != null ? s2.start + savedFrac * (s2.end - s2.start) : null;
    state.trial = trial; // trial payload is language-independent
    // Scene keys match across languages: keep asked/answers and any live
    // question clock; only invalidate the render cache so the current
    // question rebuilds in the new language (reply text comes from data.ui).
    lastQ = undefined;
    audio.currentTime = state.time;
    render();
    if (q) $("#countdown").textContent = ui().question.held;
    if (request !== languageRequest) return;
  }

  // ---- caption language switch: text only, clock untouched ----
  function setCaptionLang(lang) {
    if (lang !== "off" && !packMap[lang]) return;
    captionLang = lang;
    captionOn = lang !== "off";
    try { localStorage.setItem(subKey, lang); } catch {}
    syncControls();
    lastQ = undefined;
    render();
  }

  // ---- wiring ----
  const api = {
    get state() { return state; },
    get data() { return data; },
    get playing() { return playing; },
    get audioLang() { return audioLangCur; },
    get captionLang() { return captionLang; },
    sceneAt,
    beginTrial, endTrial, editTrial, undoTrial, resetTrial,
    pause, play, locate, continueQ, holdQ, render,
    switchLang: setAudioLang, setAudioLang, setCaptionLang, fitStage,
  };

  $("#play").onclick = () => { if (qTimer) { holdQ(); pause(); } else playing ? pause() : play(); };
  seekController = bindSeek($("#seek"), { isPlaying: () => playing, pause, seek: (t) => locate(t), play });
  $("#seek").max = data.duration;
  $("#speed").onchange = () => { audio.playbackRate = Number($("#speed").value); };
  if ($("#audio-lang")) {
    $("#audio-lang").onchange = (e) => setAudioLang(e.target.value);
  }
  if ($("#sub-lang")) {
    $("#sub-lang").onchange = (e) => setCaptionLang(e.target.value);
  }
  if ($("#cc")) {
    $("#cc").onclick = () => {
      captionOn = !captionOn;
      setCaptionLang(captionOn ? (captionLang === "off" ? audioLangCur : captionLang) : "off");
    };
  }
  $("#mute").onclick = () => {
    audio.muted = !audio.muted;
    $("#mute").textContent = audio.muted ? ui().unmute : ui().mute;
  };
  if ($("#fullscreen")) $("#fullscreen").onclick = () =>
    document.fullscreenElement ? document.exitFullscreen() : $(".player").requestFullscreen();
  document.addEventListener("fullscreenchange", fitStage);
  window.addEventListener("resize", fitStage);
  if ($("#continue")) $("#continue").onclick = continueQ;
  if ($("#hold")) $("#hold").onclick = () => { holdQ(); pause(); };
  if ($("#return")) $("#return").onclick = () => endTrial();
  if ($("#stage-action")) $("#stage-action").onclick = () => {
    if (state.trial) { endTrial(); return; }
    beginTrial(sceneAt(state.time));
    const target = state.trialSel != null
      ? stage.querySelector(`[data-cell="${state.trialSel}"]`)
      : stage.querySelector('[data-hit="point"]');
    target?.focus({ preventScroll: true });
  };
  if ($("#undo")) $("#undo").onclick = () => undoTrial();
  if ($("#reset")) $("#reset").onclick = () => resetTrial();
  if ($("#step-end")) $("#step-end").onclick = () => jumpTo(sceneAt(state.time).end - 0.05);

  for (const b of document.querySelectorAll("[data-lang]")) {
    b.onclick = () => setAudioLang(b.dataset.lang);
  }
  adapter.wire?.(api);

  const onHidden = () => { if (document.hidden) { holdQ(); pause(); } };
  document.addEventListener("visibilitychange", onHidden);

  audio.addEventListener("ended", () => {
    if (!seekController?.active && Number.isFinite(audio.duration) && Math.abs(audio.currentTime - audio.duration) < 0.1) {
      state.time = data.duration; pause();
    }
  });
  audio.addEventListener("error", () => { pause(); const m = $("#metrics"); if (m) m.textContent = ui().audioError; });

  // Playback watchdog: if audio claims playing but the clock stalls (observed
  // once as a transient in background tabs), nudge play() again. The clock
  // lives in a Worker: Worker timers are not throttled in background tabs.
  let stallCount = 0, lastSeen = -1;
  let stallWorker = null;
  try {
    stallWorker = new Worker(URL.createObjectURL(new Blob(["setInterval(function(){postMessage(0);},1000);"], { type: "text/javascript" })));
    stallWorker.onmessage = () => {
      if (!playing || disposed || audio.paused || seekController?.active) { stallCount = 0; lastSeen = audio.currentTime; return; }
      if (Math.abs(audio.currentTime - lastSeen) < 0.05) {
        if (++stallCount >= 3) {
          stallCount = 0;
          if (document.hidden) {
            // Occluded window: the media pipeline stalls intermittently and a
            // nudge may not recover it. Pause cleanly at the stall point; the
            // user resumes with play() when they come back.
            pause();
          } else {
            const here = audio.currentTime; // re-seek nudges the media pipeline
            audio.currentTime = here;
            audio.play().catch(() => {});
          }
        }
      } else stallCount = 0;
      lastSeen = audio.currentTime;
    };
  } catch { stallWorker = null; }

  const dispose = () => {
    if (stallWorker) stallWorker.terminate();
    seekController?.dispose();
    disposed = true; holdQ(); playing = false; epoch++;
    audio.pause(); cancelAnimationFrame(raf);
    document.removeEventListener("visibilitychange", onHidden);
    document.removeEventListener("fullscreenchange", fitStage);
    window.removeEventListener("resize", fitStage);
  };
  window.addEventListener("pagehide", dispose, { once: true });
  window.addEventListener("pageshow", (e) => { if (e.persisted) location.reload(); });

  for (const b of document.querySelectorAll("[data-lang]")) {
    b.setAttribute("aria-pressed", String(b.dataset.lang === audioLangCur));
  }
  document.documentElement.lang = audioLangCur === "zh" ? "zh-CN" : "en";
  rebuildNav();
  adapter.applyI18n?.(data);
  syncControls();
  $("#play").disabled = false;
  render();
  return { pause, pauseForPractice: () => { holdQ(); pause(); }, dispose };
}

// Real thinking time is independent of audio playback speed.
export function questionClock() { return { phase: "thinking", left: 10, held: false }; }
export function advanceQuestion(q, seconds) {
  if (!q || q.held || q.phase === "done") return null;
  q.left = Math.max(0, q.left - seconds);
  if (q.left > 0) return null;
  if (q.phase === "thinking") { q.phase = "explanation"; q.left = 4; return "reveal"; }
  q.phase = "done";
  return "continue";
}
export function revealQuestion(q) { q.phase = "explanation"; q.left = 4; q.held = false; }

// A gesture temporarily pauses media while retaining the user's prior intent.
export function bindSeek(range, { isPlaying, pause, seek, play, eventTarget = window }) {
  let active = false, resume = false;
  const cancel = () => { active = false; resume = false; };
  function input() {
    const target = Number(range.value); // pause() may render and overwrite the slider
    if (!active) { const intended = isPlaying(); pause(); active = true; resume = intended; }
    seek(target);
  }
  function commit() { if (!active) return; const intended = resume; cancel(); if (intended) play(); }
  function interrupted() { cancel(); pause(); }
  range.addEventListener("input", input);
  range.addEventListener("change", commit);
  range.addEventListener("blur", commit);
  eventTarget.addEventListener("pointerup", commit);
  eventTarget.addEventListener("pointercancel", interrupted);
  return {
    cancel, get active() { return active; },
    dispose() {
      cancel();
      range.removeEventListener("input", input);
      range.removeEventListener("change", commit);
      range.removeEventListener("blur", commit);
      eventTarget.removeEventListener("pointerup", commit);
      eventTarget.removeEventListener("pointercancel", interrupted);
    },
  };
}
