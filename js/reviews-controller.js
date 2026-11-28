import {
  hasReview,
  selectReviews,
  validReviewRating,
  reviewText,
  reviewAuthor,
  reviewRegistered,
} from "./reviews-model.js";
import { renderReviewCard } from "./reviews-view.js";
import { openReviewDialog } from "./review-admin-dialog.js";

const SORT_OPTIONS =
  '<option value="newest">Сначала новые</option><option value="oldest">Сначала старые</option><option value="highest">Сначала высокая оценка</option><option value="lowest">Сначала низкая оценка</option>';

function mountReviewAdmin({
  root,
  repository,
  confirmDelete = () =>
    root.ownerDocument.defaultView.confirm(
      "Удалить отзыв? Ответы анкеты сохранятся.",
    ),
  confirmUnlink = () =>
    root.ownerDocument.defaultView.confirm("Отвязать отзыв от ученика?"),
}) {
  root.hidden = false;
  root.innerHTML = `<details class="review-admin-details"><summary>Отзывы <small data-review-count>—</small></summary><div class="review-filters"><input type="search" data-review-search placeholder="Поиск по ФИ или отзыву" aria-label="Поиск по ФИ или содержанию отзыва"><select data-review-rating aria-label="Фильтр по звёздам"><option value="all">Все оценки</option>${[5, 4, 3, 2, 1].map((n) => `<option value="${n}">${n} из 5 звёзд</option>`).join("")}<option value="unrated">Без оценки</option></select><select data-review-visibility aria-label="Видимость отзывов"><option value="all">Все отзывы</option><option value="visible">Видимые</option><option value="hidden">Скрытые</option></select><select data-review-sort aria-label="Сортировка отзывов">${SORT_OPTIONS}</select></div><p data-review-error role="status" hidden></p><div class="review-admin-list" data-review-list></div></details>`;
  let records = [],
    active = true,
    generation = 0,
    changing = false;
  let editor;
  function render() {
    const rows = selectReviews(records, {
      query: root.querySelector("[data-review-search]").value,
      rating: root.querySelector("[data-review-rating]").value,
      sort: root.querySelector("[data-review-sort]").value,
      visibility: root.querySelector("[data-review-visibility]").value,
    });
    root.querySelector("[data-review-count]").textContent =
      `${rows.length} из ${records.filter(hasReview).length}`;
    root.querySelector("[data-review-list]").innerHTML =
      rows
        .map((record) => {
          const review = record.answers[10];
          return renderReviewCard({
            author: reviewAuthor(record),
            text: reviewText(record),
            rating: review.rating,
            completedAt: record.completedAt,
            anonymous: review.publishName !== true,
            adminNote: [
              reviewRegistered(record) ? "Зарегистрирован" : "Гость",
              record.reviewState?.hidden ? "Скрыт" : "",
              !validReviewRating(review.rating) ? "Без оценки" : "",
              record.reviewState?.editedAt ? "Изменён" : "",
            ]
              .filter(Boolean)
              .join(" · "),
          });
        })
        .join("") || '<p class="reviews-empty">Отзывы не найдены.</p>';
    root.querySelectorAll(".review-card").forEach((card, index) => {
      const record = rows[index];
      card.dataset.reviewId = record.id;
      const actions = root.ownerDocument.createElement("div");
      actions.className = "review-moderation-actions";
      for (const [action, label] of [
        [
          record.reviewState?.hidden ? "show" : "hide",
          record.reviewState?.hidden ? "Показать" : "Скрыть",
        ],
        ["delete", "Удалить"],
        ["edit", "Изменить"],
        ...(!record.participant.profileId
          ? [
              [
                record.reviewState?.linkedProfile ? "unlink" : "link",
                record.reviewState?.linkedProfile ? "Отвязать" : "Привязать",
              ],
            ]
          : []),
      ]) {
        const button = root.ownerDocument.createElement("button");
        button.type = "button";
        button.setAttribute("aria-label", `${label} отзыв`);
        button.title = `${label} отзыв`;
        const icon = root.ownerDocument.createElement("school-icon");
        icon.setAttribute(
          "name",
          {
            delete: "trash-outline",
            show: "eye-off-outline",
            hide: "eye-outline",
            edit: "create-outline",
            link: "link-outline",
            unlink: "unlink-outline",
          }[action],
        );
        icon.setAttribute("aria-hidden", "true");
        button.append(icon);
        if (["hide", "show"].includes(action))
          button.setAttribute(
            "aria-pressed",
            String(record.reviewState?.hidden === true),
          );
        button.dataset.reviewAction = action;
        button.disabled = changing;
        actions.append(button);
      }
      card.append(actions);
    });
  }
  async function refresh() {
    const request = ++generation;
    try {
      const next = await repository.list();
      if (!active || request !== generation) return;
      records = next;
      render();
      root.querySelector("[data-review-error]").hidden = true;
    } catch {
      if (active) {
        root.querySelector("[data-review-list]").replaceChildren();
        const error = root.querySelector("[data-review-error]");
        error.textContent = "Не удалось загрузить отзывы.";
        error.hidden = false;
      }
    }
  }
  async function moderate(event) {
    const button = event.target.closest("[data-review-action]");
    if (!button || changing || !active) return;
    const id = button.closest("[data-review-id]").dataset.reviewId;
    const action = button.dataset.reviewAction;
    const record = records.find((row) => row.id === id);
    if (!record) return;
    if (["edit", "link"].includes(action)) {
      editor?.destroy();
      editor = openReviewDialog({
        root,
        repository,
        record,
        mode: action,
        onSaved: refresh,
        restoreFocus: () => {
          if (!active) return;
          const card = [...root.querySelectorAll("[data-review-id]")].find(
            (card) => card.dataset.reviewId === id,
          );
          (
            card?.querySelector(`[data-review-action="${action}"]`) ||
            root.querySelector("summary")
          )?.focus();
        },
      });
      return;
    }
    if (action === "delete" && !confirmDelete()) return;
    if (action === "unlink" && !confirmUnlink()) return;
    changing = true;
    root.querySelectorAll("[data-review-action]").forEach((control) => {
      control.disabled = true;
    });
    try {
      if (action === "delete") await repository.deleteReview(id);
      else if (action === "unlink")
        await repository.linkReview(
          id,
          null,
          record.reviewState?.revision || 0,
        );
      else await repository.setReviewHidden(id, action === "hide");
      if (active) await refresh();
    } catch {
      if (active) {
        await refresh();
        if (active) {
          const error = root.querySelector("[data-review-error]");
          error.textContent = "Не удалось изменить отзыв. Попробуйте ещё раз.";
          error.hidden = false;
        }
      }
    } finally {
      changing = false;
      if (active)
        root.querySelectorAll("[data-review-action]").forEach((control) => {
          control.disabled = false;
        });
    }
  }
  function onInput(event) {
    if (event.target.matches("[data-review-search]")) render();
  }
  function onChange(event) {
    if (event.target.matches("select")) render();
  }
  root.addEventListener("input", onInput);
  root.addEventListener("change", onChange);
  root.addEventListener("click", moderate);
  const unsubscribe = repository.subscribe(() => {
    if (!changing) void refresh();
  });
  void refresh();
  return {
    destroy() {
      active = false;
      editor?.destroy();
      generation++;
      unsubscribe();
      root.removeEventListener("input", onInput);
      root.removeEventListener("change", onChange);
      root.removeEventListener("click", moderate);
    },
  };
}

function mountPublicReviews({ root, repository }) {
  root.innerHTML = `<header class="reviews-heading"><h1>Отзывы о School++</h1><p data-reviews-count></p><span class="review-sort-control"><select data-public-review-sort aria-label="Сортировка отзывов">${SORT_OPTIONS}</select><school-icon name="chevron-forward-outline" aria-hidden="true"></school-icon></span></header><div class="public-review-list" data-public-reviews aria-live="polite"></div>`;
  let rows = [],
    active = true,
    generation = 0;
  function render() {
    const sort = root.querySelector("[data-public-review-sort]").value;
    const sorted = [...rows].sort((a, b) =>
      sort === "highest"
        ? b.rating - a.rating
        : sort === "lowest"
          ? a.rating - b.rating
          : sort === "oldest"
            ? a.completedAt.localeCompare(b.completedAt)
            : b.completedAt.localeCompare(a.completedAt),
    );
    root.querySelector("[data-reviews-count]").textContent =
      `Отзывов: ${rows.length}`;
    root.querySelector("[data-public-reviews]").innerHTML =
      sorted.map(renderReviewCard).join("") ||
      '<p class="reviews-empty">Отзывов пока нет.</p>';
  }
  async function refresh() {
    const request = ++generation;
    try {
      const next = await repository.listPublicReviews();
      if (!active || request !== generation) return;
      rows = next;
      render();
    } catch {
      if (active)
        root.querySelector("[data-public-reviews]").textContent =
          "Не удалось загрузить отзывы. Попробуйте обновить страницу.";
    }
  }
  const sortControl = root.querySelector("[data-public-review-sort]");
  sortControl.addEventListener("change", render);
  const unsubscribe = repository.subscribe(() => void refresh());
  void refresh();
  return {
    destroy() {
      active = false;
      generation++;
      unsubscribe();
      sortControl.removeEventListener("change", render);
    },
  };
}

export { mountReviewAdmin, mountPublicReviews };
