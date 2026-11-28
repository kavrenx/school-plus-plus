import { escapeHtml as e } from "./ui-utils.js";
import { validReviewRating } from "./reviews-model.js";

const STAR =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 2.5 2.9 5.9 6.5.9-4.7 4.6 1.1 6.5-5.8-3.1-5.8 3.1 1.1-6.5-4.7-4.6 6.5-.9Z"/></svg>';

function renderRatingInput(value = {}) {
  const score = validReviewRating(value.rating) ? value.rating : 0;
  return `<fieldset class="review-stars" data-score="${score}" aria-label="Оценка School++"><legend>Ваша оценка</legend>${[1, 2, 3, 4, 5].map((n) => `<label data-review-star="${n}" class="${n <= score ? "is-filled" : ""}"><input type="radio" name="rating" value="${n}" aria-label="${n} из 5 звёзд" aria-describedby="surveyError" required${n === score ? " checked" : ""}>${STAR}</label>`).join("")}</fieldset>`;
}

function updateRatingPreview(fieldset, score, preview = false) {
  fieldset.dataset.score = score;
  fieldset.classList.toggle("is-preview", preview);
  fieldset
    .querySelectorAll("[data-review-star]")
    .forEach((label) =>
      label.classList.toggle(
        "is-filled",
        Number(label.dataset.reviewStar) <= score,
      ),
    );
}

function renderStars(score) {
  if (!validReviewRating(score))
    return '<span class="review-unrated">Без оценки</span>';
  return `<span class="review-score" data-score="${score}" role="img" aria-label="${score} из 5 звёзд">${[1, 2, 3, 4, 5].map((n) => `<span class="${n <= score ? "is-filled" : ""}">${STAR}</span>`).join("")}</span>`;
}

function renderReviewCard({
  author,
  text,
  rating,
  completedAt,
  adminNote = "",
  anonymous = false,
}) {
  const date = new Date(completedAt);
  const label = Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleDateString("ru-RU", { timeZone: "Europe/Minsk" });
  return `<article class="review-card"><header><h3>${e(author)}${anonymous ? '<small class="review-author-anonymous">(аноним)</small>' : ""}</h3>${renderStars(rating)}</header><p class="review-text">${e(text)}</p><footer>${e(label)}${adminNote ? ` · ${e(adminNote)}` : ""}</footer></article>`;
}

export {
  renderRatingInput,
  updateRatingPreview,
  renderStars,
  renderReviewCard,
};
