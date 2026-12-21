// Tactile 3-step Pattern Matching transfer lab on NEW template H + 6 clips C1..C6.
// Students filter Stage 1, PHYSICALLY rotate/mirror candidates against H to minimize XOR,
// and classify all 6 under tolerance τ = 0.75.

import {
  LAB_TEMPLATE,
  LAB_TOLERANCE,
  buildLabCandidates,
  normalize,
  transformCells,
  centerInGrid,
  compareNormalized,
  bestD4Match,
  coarseSignature,
} from "./model.mjs";
import { COPY } from "./i18n.mjs";

const TEAL = "#2d685f";
const AMBER = "#b45309";
const CRIMSON = "#9f1239";
const MUTED = "#60736d";
const RULE = "#c8d1c6";

function miniGridSvg(cells, size = 66, fill = TEAL) {
  const cs = size / 6;
  const rects = cells
    .map(([x, y]) => `<rect x="${(x * cs + 1).toFixed(1)}" y="${((5 - y) * cs + 1).toFixed(1)}" width="${(cs - 2).toFixed(1)}" height="${(cs - 2).toFixed(1)}" rx="1.5" fill="${fill}"/>`)
    .join("");
  return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true">
    <rect width="${size}" height="${size}" rx="4" fill="#fff" stroke="${RULE}" stroke-width="1"/>
    ${rects}
  </svg>`;
}

export function mountLab(container) {
  const cands = buildLabCandidates();
  const hNorm = normalize(LAB_TEMPLATE);
  const hCoarse = coarseSignature(LAB_TEMPLATE);
  const hCentered = centerInGrid(hNorm);

  const state = {
    lang: "zh",
    step: 1, // 1 | 2 | 3
    stage1Selected: new Set(),
    activeId: "C2",
    rot: 0,
    flip: false,
    alignedBest: new Set(), // track C2 and C5 reaching best D4 alignment!
    verdicts: {},
    submitted: false,
    msgKey: "init",
    msgArgs: [],
    msgKind: "",
  };

  function t() { return COPY[state.lang]; }
  function msgText() {
    const m = t().labMsgs[state.msgKey];
    return typeof m === "function" ? m(...state.msgArgs) : m || "";
  }

  function currentAlign() {
    const cand = cands.find((c) => c.id === state.activeId) || cands[0];
    const rotNorm = transformCells(cand.cells, state.rot, state.flip);
    const metrics = compareNormalized(hNorm, rotNorm);
    const best = bestD4Match(LAB_TEMPLATE, cand.cells);
    return { cand, rotNorm, metrics, best };
  }

  function renderAlignBoard() {
    const { cand, rotNorm, metrics } = currentAlign();
    const ox = 200, oy = 46, cs = 46, n = 6, tot = n * cs;
    const bCells = centerInGrid(rotNorm);
    const sa = new Set(hCentered.map(([x, y]) => `${x},${y}`));
    const sb = new Set(bCells.map(([x, y]) => `${x},${y}`));

    let svg = `<rect x="${ox}" y="${oy}" width="${tot}" height="${tot}" rx="6" fill="#fff" stroke="${metrics.xor === 0 ? TEAL : metrics.iou >= LAB_TOLERANCE ? AMBER : RULE}" stroke-width="2"/>`;
    for (let i = 1; i < n; i++) {
      svg += `<line x1="${ox + i * cs}" y1="${oy}" x2="${ox + i * cs}" y2="${oy + tot}" stroke="#e2e7df" stroke-width="1"/>`;
      svg += `<line x1="${ox}" y1="${oy + i * cs}" x2="${ox + tot}" y2="${oy + i * cs}" stroke="#e2e7df" stroke-width="1"/>`;
    }
    for (let x = 0; x < n; x++) {
      for (let y = 0; y < n; y++) {
        const k = `${x},${y}`;
        const inA = sa.has(k), inB = sb.has(k);
        if (!inA && !inB) continue;
        const px = ox + x * cs + 2;
        const py = oy + (n - 1 - y) * cs + 2;
        if (inA && inB) {
          svg += `<rect x="${px}" y="${py}" width="${cs - 4}" height="${cs - 4}" rx="5" fill="${TEAL}" fill-opacity="0.9"/>`;
        } else {
          svg += `<rect x="${px}" y="${py}" width="${cs - 4}" height="${cs - 4}" rx="5" fill="${CRIMSON}" fill-opacity="${inA ? 0.72 : 0.4}" stroke="${CRIMSON}" stroke-width="1.5" ${inB ? 'stroke-dasharray="4 2"' : ""}/>`;
        }
      }
    }
    // Small template reference on left
    svg += `<text x="96" y="64" text-anchor="middle" font-size="12" font-weight="700" fill="#172b29">H (ref)</text>`;
    const rcs = 18;
    svg += `<rect x="42" y="76" width="${6 * rcs}" height="${6 * rcs}" rx="5" fill="#fff" stroke="${RULE}"/>`;
    for (const [x, y] of hCentered) {
      svg += `<rect x="${42 + x * rcs + 1}" y="${76 + (5 - y) * rcs + 1}" width="${rcs - 2}" height="${rcs - 2}" rx="2" fill="#172b29" opacity="0.82"/>`;
    }
    // Status pill at bottom
    const statusCol = metrics.xor === 0 ? TEAL : metrics.iou >= LAB_TOLERANCE ? AMBER : CRIMSON;
    svg += `<text x="${ox + tot / 2}" y="28" text-anchor="middle" font-size="13.5" font-weight="700" fill="${statusCol}" style="font-variant-numeric:tabular-nums">
      ${cand.id} · ${state.flip ? "flip · " : ""}${state.rot * 90}°   |   XOR = ${metrics.xor}   ·   IoU = ${metrics.iou.toFixed(3)}
    </text>`;
    // Thumbnails row at bottom of SVG? No, keep DOM cards clean below!
    return svg;
  }

  function render() {
    const L = t();
    const { metrics } = currentAlign();
    const passed = state.submitted && cands.every((c) => state.verdicts[c.id] === c.expectedVerdict);

    const nowText = passed
      ? L.labNowDone
      : state.step === 1
      ? L.labNow1(state.stage1Selected.size)
      : state.step === 2
      ? L.labNow2(state.activeId)
      : L.labNow3(Object.keys(state.verdicts).length);

    const badge = (s) => {
      if (state.step > s || (s === 3 && passed)) return `<span class="step-badge">${L.badgeDone}</span>`;
      if (state.step === s) return `<span class="step-badge">${L.badgeCurrent}</span>`;
      return `<span class="step-badge">${L.badgeLocked}</span>`;
    };
    const cls = (s) => (state.step > s || (s === 3 && passed) ? "is-done" : state.step === s ? "is-current" : "is-locked");

    const thumbsHtml = cands
      .map((c) => {
        const area = c.cells.length;
        const selected = state.stage1Selected.has(c.id);
        const active = state.activeId === c.id && state.step >= 2;
        return `<button type="button" class="pm-thumb${selected ? " pass" : ""}${active ? " active" : ""}" data-cand="${c.id}" aria-pressed="${selected || active}">
          ${miniGridSvg(c.cells, 56, c.id === "C4" ? "#9aa7a1" : selected ? TEAL : "#4c625c")}
          <span class="pm-tid"><strong>${c.id}</strong> · a=${area}</span>
        </button>`;
      })
      .join("");

    const verdictRows = cands
      .map((c) => {
        const v = state.verdicts[c.id];
        const btns = ["exact", "fuzzy", "reject"]
          .map(
            (k) => `<button type="button" class="v-btn${v === k ? " on" : ""}" data-verdict="${c.id}:${k}">${L.verdicts[k]}</button>`
          )
          .join("");
        return `<div class="v-row"><strong>${c.id}</strong><span class="v-grp">${btns}</span></div>`;
      })
      .join("");

    container.innerHTML = `
      <p class="eyebrow">${L.labEyebrow}</p>
      <h2>${L.labTitle}</h2>
      <p class="lab-intro">${L.labIntro}</p>
      <div class="lab-wrap">
        <div class="lab-stage">
          <p class="lab-now${passed ? " done" : ""}">${nowText}</p>
          <div class="pm-thumbs">${thumbsHtml}</div>
          <svg id="lab-svg" viewBox="0 0 520 340" role="group" aria-label="D4 Alignment Board">${renderAlignBoard()}</svg>
          <div class="pm-align-bar">
            <button type="button" id="pm-rot">${L.btnRot}</button>
            <button type="button" id="pm-flip">${L.btnFlip}</button>
            <button type="button" id="pm-reset-a">${L.btnResetAlign}</button>
            <span class="mono pm-stat">|∩|=${metrics.inter} · |∪|=${metrics.union} · XOR=${metrics.xor} · IoU=${metrics.iou.toFixed(3)}</span>
          </div>
          <div class="legend">
            <span><i class="swatch ok"></i>${L.labLegend[0]}</span>
            <span><i class="swatch crit"></i>${L.labLegend[1]}</span>
          </div>
        </div>
        <div class="lab-side">
          <div class="lab-step ${cls(1)}">
            <div class="lab-step-head"><h3>${L.step1Title}</h3>${badge(1)}</div>
            <p style="font-size:12.5px;margin:2px 0 0">${L.step1Desc}</p>
          </div>
          <div class="lab-step ${cls(2)}">
            <div class="lab-step-head"><h3>${L.step2Title}</h3>${badge(2)}</div>
            <p style="font-size:12.5px;margin:2px 0 0">${L.step2Desc}</p>
            <div class="chips">
              <span class="chip${state.alignedBest.has("C2") ? " ok" : ""}">C2 ${state.alignedBest.has("C2") ? "✓" : ""}</span>
              <span class="chip${state.alignedBest.has("C5") ? " ok" : ""}">C5 ${state.alignedBest.has("C5") ? "✓" : ""}</span>
            </div>
          </div>
          <div class="lab-step ${cls(3)}">
            <div class="lab-step-head"><h3>${L.step3Title}</h3>${badge(3)}</div>
            <p style="font-size:12.5px;margin:2px 0 6px">${L.step3Desc}</p>
            <div class="v-list">${verdictRows}</div>
          </div>
          <div class="lab-actions">
            <button type="button" class="primary" id="lab-submit">${L.submit}</button>
            <button type="button" class="ghost" id="lab-reset">${L.reset}</button>
          </div>
          <p class="lab-msg ${state.msgKind}" role="status">${msgText()}</p>
        </div>
      </div>`;

    wireEvents();
  }

  function checkAlignProgress() {
    const { cand, metrics, best } = currentAlign();
    if (metrics.iou === best.iou && metrics.xor === best.xor) {
      if (cand.id === "C2" || cand.id === "C5") {
        state.alignedBest.add(cand.id);
      }
      if (state.step === 2 && state.alignedBest.has("C2") && state.alignedBest.has("C5")) {
        state.step = 3;
        state.msgKey = "s2Unlocked"; state.msgArgs = []; state.msgKind = "ok";
      } else if (cand.id === "C2" || cand.id === "C5") {
        state.msgKey = "s2NeedBoth"; state.msgArgs = [[...state.alignedBest]]; state.msgKind = "ok";
      } else {
        state.msgKey = "s2Hit"; state.msgArgs = [cand.id, metrics.xor, metrics.iou]; state.msgKind = "ok";
      }
    } else {
      state.msgKey = "s2Hint"; state.msgArgs = [cand.id, metrics.xor, metrics.iou]; state.msgKind = "";
    }
  }

  function wireEvents() {
    container.querySelectorAll("[data-cand]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-cand");
        const cand = cands.find((c) => c.id === id);
        state.submitted = false;
        if (state.step === 1) {
          const cSig = coarseSignature(cand.cells);
          const ok = cSig.area === hCoarse.area && cSig.bboxMin === hCoarse.bboxMin && cSig.bboxMax === hCoarse.bboxMax;
          if (!ok) {
            state.activeId = id; state.rot = 0; state.flip = false;
            state.msgKey = "s1Wrong"; state.msgArgs = [id, cSig.area]; state.msgKind = "warn";
            render();
            return;
          }
          if (state.stage1Selected.has(id)) {
            state.stage1Selected.delete(id);
            state.msgKey = "s1Rem"; state.msgArgs = [id, state.stage1Selected.size]; state.msgKind = "";
          } else {
            state.stage1Selected.add(id);
            state.activeId = id; state.rot = 0; state.flip = false;
            if (state.stage1Selected.size === 5) {
              state.step = 2;
              state.activeId = "C2"; state.rot = 0; state.flip = false;
              state.msgKey = "s1Done"; state.msgArgs = []; state.msgKind = "ok";
            } else {
              state.msgKey = "s1Add"; state.msgArgs = [id, state.stage1Selected.size]; state.msgKind = "ok";
            }
          }
          render();
          return;
        }
        state.activeId = id; state.rot = 0; state.flip = false;
        state.msgKey = "s2Hint";
        const { metrics } = currentAlign();
        state.msgArgs = [id, metrics.xor, metrics.iou];
        state.msgKind = "";
        render();
      });
    });

    container.querySelector("#pm-rot")?.addEventListener("click", () => {
      state.rot = (state.rot + 1) % 4;
      checkAlignProgress();
      render();
    });
    container.querySelector("#pm-flip")?.addEventListener("click", () => {
      state.flip = !state.flip;
      checkAlignProgress();
      render();
    });
    container.querySelector("#pm-reset-a")?.addEventListener("click", () => {
      state.rot = 0; state.flip = false;
      const { metrics } = currentAlign();
      state.msgKey = "s2Hint"; state.msgArgs = [state.activeId, metrics.xor, metrics.iou]; state.msgKind = "";
      render();
    });

    container.querySelectorAll("[data-verdict]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (state.step < 3) {
          state.msgKey = state.step === 1 ? "s1Locked" : "s2NeedBoth";
          state.msgArgs = state.step === 2 ? [[...state.alignedBest]] : [];
          state.msgKind = "warn";
          render();
          return;
        }
        const [id, v] = btn.getAttribute("data-verdict").split(":");
        state.submitted = false;
        state.verdicts[id] = v;
        state.msgKey = "s3Set"; state.msgArgs = [id, t().verdicts[v]]; state.msgKind = "";
        render();
      });
    });

    // Submit NEVER disabled!
    container.querySelector("#lab-submit")?.addEventListener("click", () => {
      if (state.step === 1) {
        state.msgKey = "submitNeed1"; state.msgArgs = [state.stage1Selected.size]; state.msgKind = "warn";
      } else if (state.step === 2) {
        state.msgKey = "submitNeed2"; state.msgArgs = []; state.msgKind = "warn";
      } else {
        const miss = cands.filter((c) => state.verdicts[c.id] !== c.expectedVerdict).map((c) => c.id);
        if (!miss.length) {
          state.submitted = true;
          state.msgKey = "submitPass"; state.msgArgs = []; state.msgKind = "ok";
        } else {
          state.submitted = false;
          state.msgKey = "submitNeed3"; state.msgArgs = [miss]; state.msgKind = "err";
        }
      }
      render();
    });

    container.querySelector("#lab-reset")?.addEventListener("click", () => {
      state.step = 1;
      state.stage1Selected.clear();
      state.activeId = "C2"; state.rot = 0; state.flip = false;
      state.alignedBest.clear();
      state.verdicts = {};
      state.submitted = false;
      state.msgKey = "init"; state.msgArgs = []; state.msgKind = "";
      render();
    });
  }

  render();
  return {
    setLang(lang) {
      state.lang = lang === "en" ? "en" : "zh";
      render();
    },
  };
}
