// Instant-feedback bilingual quiz with quiet "Review mm:ss" jump-back links.
// Answers persist across language switches.

import { COPY } from "./i18n.mjs";

const fmtTime = (s) => {
  const sec = Math.max(0, Math.floor(s || 0));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
};

export function mountQuiz(container, { onReview } = {}) {
  let lang = "zh";
  let sceneTimes = {};
  const picked = {};

  function render() {
    const L = COPY[lang];
    const items = L.quizItems
      .map((item, idx) => {
        const sel = picked[idx];
        const opts = item.opts
          .map((opt, oi) => {
            let cls = "";
            if (sel === oi) cls = oi === item.ans ? "correct" : "wrong";
            else if (sel != null && oi === item.ans) cls = "correct";
            return `<button type="button" class="${cls}" data-q="${idx}" data-o="${oi}">${opt}</button>`;
          })
          .join("");
        const jumpSec = sceneTimes[item.scene];
        const reviewHtml =
          sel != null && jumpSec != null
            ? ` <button type="button" class="quiz-review" data-review="${jumpSec}">${L.reviewBtn} ${fmtTime(jumpSec)}</button>`
            : "";
        return `<div class="quiz-item">
          <p class="quiz-q">${item.q}</p>
          <div class="quiz-opts">${opts}</div>
          ${sel != null ? `<p class="quiz-exp">${item.exp}${reviewHtml}</p>` : ""}
        </div>`;
      })
      .join("");

    container.innerHTML = `<h2>${L.quizTitle}</h2><p class="muted">${L.quizIntro}</p><div class="quiz-list">${items}</div>`;
    container.querySelectorAll("button[data-q]").forEach((b) => {
      b.addEventListener("click", () => {
        picked[Number(b.getAttribute("data-q"))] = Number(b.getAttribute("data-o"));
        render();
      });
    });
    container.querySelectorAll("button[data-review]").forEach((b) => {
      b.addEventListener("click", () => {
        onReview?.(Number(b.getAttribute("data-review")));
      });
    });
  }

  render();
  return {
    setLang(next, times = null) {
      lang = next === "en" ? "en" : "zh";
      if (times) sceneTimes = times;
      render();
    },
  };
}
