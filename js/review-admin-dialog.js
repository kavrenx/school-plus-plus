import { reviewText } from "./reviews-model.js";

function openReviewDialog({
  root,
  repository,
  record,
  mode,
  onSaved,
  restoreFocus,
}) {
  const document = root.ownerDocument;
  const dialog = document.createElement("dialog");
  dialog.className = "review-editor";
  dialog.setAttribute("aria-labelledby", "reviewEditorTitle");
  dialog.innerHTML = `<form><h2 id="reviewEditorTitle"></h2><p class="review-editor-note"></p><div data-review-fields></div><p role="alert" data-review-editor-error hidden></p><div class="review-editor-actions"><button type="button" data-review-cancel>Отмена</button><button type="submit" class="primary-btn" data-review-save>Сохранить</button></div></form>`;
  const form = dialog.querySelector("form");
  const fields = dialog.querySelector("[data-review-fields]");
  const save = dialog.querySelector("[data-review-save]");
  const error = dialog.querySelector("[data-review-editor-error]");
  const revision = record.reviewState?.revision || 0;
  const wasLocked = document.body.classList.contains("modal-open");
  let active = true,
    saving = false,
    selected = null;
  function showError(message) {
    error.textContent = message;
    error.hidden = false;
  }
  function close() {
    if (!active) return;
    active = false;
    if (dialog.open) dialog.close();
    dialog.remove();
    if (!wasLocked) document.body.classList.remove("modal-open");
    restoreFocus?.();
  }
  if (mode === "edit") {
    dialog.querySelector("h2").textContent = "Редактировать отзыв";
    dialog.querySelector(".review-editor-note").textContent =
      "Исправьте некорректную лексику, сохранив смысл. Исходный ответ анкеты сохранится.";
    fields.innerHTML =
      '<label>Текст отзыва<textarea name="reviewText" rows="6" maxlength="3000" required></textarea></label>';
    fields.querySelector("textarea").value = reviewText(record);
  } else {
    dialog.querySelector("h2").textContent = "Привязать отзыв";
    dialog.querySelector(".review-editor-note").textContent =
      "Опрос будет считаться пройденным. Этот отзыв заменит прежний отзыв ученика. Анонимность и исходные анкеты сохранятся.";
    fields.innerHTML =
      '<label>Найти ученика<input type="search" data-review-account-search placeholder="Фамилия, имя или класс"></label><div class="review-account-list" data-review-accounts role="group" aria-label="Ученики"><p>Загрузка…</p></div>';
    save.textContent = "Привязать";
    save.disabled = true;
    void repository
      .listReviewAccounts()
      .then((accounts) => {
        if (!active) return;
        const list = fields.querySelector("[data-review-accounts]");
        function render() {
          const query = fields
            .querySelector("input[type=search]")
            .value.trim()
            .toLocaleLowerCase("ru-RU");
          const rows = accounts.filter((account) =>
            `${account.name} ${account.className || ""}`
              .toLocaleLowerCase("ru-RU")
              .includes(query),
          );
          if (!rows.some((account) => account.id === selected)) selected = null;
          save.disabled = !selected;
          list.replaceChildren();
          if (!rows.length) list.textContent = "Ученики не найдены.";
          for (const account of rows) {
            const label = document.createElement("label");
            label.className = "review-account-option";
            const radio = document.createElement("input");
            radio.type = "radio";
            radio.name = "reviewAccount";
            radio.value = account.id;
            radio.checked = selected === account.id;
            const name = document.createElement("span");
            name.textContent = account.name;
            if (account.className) {
              const detail = document.createElement("small");
              detail.textContent = account.className;
              name.append(detail);
            }
            label.append(radio, name);
            list.append(label);
          }
        }
        fields
          .querySelector("input[type=search]")
          .addEventListener("input", render);
        list.addEventListener("change", (event) => {
          selected = event.target.value;
          save.disabled = false;
        });
        render();
      })
      .catch(() => {
        if (active)
          showError(
            "Не удалось загрузить учеников. Закройте окно и попробуйте снова.",
          );
      });
  }
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (saving || !active || (mode === "link" && !selected)) return;
    const text =
      mode === "edit" ? fields.querySelector("textarea").value.trim() : null;
    if (mode === "edit" && (!text || text.length > 3000)) {
      showError("Напишите от 1 до 3000 символов.");
      fields.querySelector("textarea").focus();
      return;
    }
    saving = true;
    form.querySelectorAll("button,input,textarea").forEach((control) => {
      control.disabled = true;
    });
    try {
      if (mode === "edit")
        await repository.editReview(record.id, text, revision);
      else await repository.linkReview(record.id, selected, revision);
      if (active) {
        await onSaved();
        if (active) close();
      }
    } catch (reason) {
      if (active) {
        showError(
          reason.message || "Не удалось сохранить отзыв. Попробуйте снова.",
        );
        form.querySelectorAll("button,input,textarea").forEach((control) => {
          control.disabled = false;
        });
      }
    } finally {
      saving = false;
    }
  });
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    if (!saving) close();
  });
  dialog.querySelector("[data-review-cancel]").addEventListener("click", close);
  root.append(dialog);
  document.body.classList.add("modal-open");
  dialog.showModal();
  fields.querySelector("textarea,input")?.focus();
  return { destroy: close };
}

export { openReviewDialog };
