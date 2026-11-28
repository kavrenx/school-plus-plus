import { escapeHtml as e } from "./ui-utils.js";
import { QUESTIONS } from "./survey-definition.js";
import { renderSurveyAnswer } from "./survey-view.js";
import { createSurveyExport, downloadSurveyExport } from "./survey-export.js";

function mountSurveyAdmin({
  root,
  repository,
  download = (file) => downloadSurveyExport(root.ownerDocument, file),
}) {
  const document = root.ownerDocument;
  root.hidden = false;
  root.innerHTML = `<header><div><p class="panel-label">Исследовательская работа</p><h2>Анкетирование</h2></div><strong data-survey-total>—</strong></header>
    <div class="survey-admin-toolbar"><label class="admin-switch survey-publication-switch"><input type="checkbox" role="switch" data-survey-invitation-toggle><span aria-hidden="true"></span><strong>Показывать приглашение пройти опрос</strong></label>
    <div class="survey-export-actions"><select data-survey-export-format aria-label="Формат выгрузки"><option value="csv">CSV (Excel)</option><option value="json">JSON</option></select><button type="button" data-survey-export="selected" aria-label="Выгрузить выбранные анкеты" title="Выгрузить выбранные анкеты" disabled><school-icon name="download-outline" aria-hidden="true"></school-icon>Выбранные</button><button type="button" data-survey-export="all" aria-label="Выгрузить все анкеты" title="Выгрузить все анкеты" disabled><school-icon name="download-outline" aria-hidden="true"></school-icon>Все анкеты</button></div></div>
    <p class="form-message" role="status" data-survey-admin-status hidden></p>
    <details class="survey-admin-responses"><summary>Ответы участников <small data-survey-selected-count></small></summary>
    <div class="survey-admin-grid"><section class="survey-participant-list"><label class="survey-select-all"><input type="checkbox" data-survey-select-all>Выбрать все</label><div data-survey-participants></div></section><section data-survey-record aria-label="Ответы выбранного участника"><p>Выберите участника.</p></section></div></details>`;
  const toggle = root.querySelector("[data-survey-invitation-toggle]");
  const checked = new Set();
  let records = [];
  let selectedId = "";
  let generation = 0;
  let active = true;
  let saving = false;
  let exporting = false;
  const formatDate = (date) =>
    new Date(date).toLocaleString("ru-RU", {
      timeZone: "Europe/Minsk",
      dateStyle: "short",
      timeStyle: "short",
    });
  function message(text) {
    const element = root.querySelector("[data-survey-admin-status]");
    element.textContent = text;
    element.hidden = !text;
  }
  function syncSelection() {
    root.querySelector("[data-survey-selected-count]").textContent =
      checked.size ? `Выбрано: ${checked.size}` : "";
    const all = root.querySelector("[data-survey-select-all]");
    all.checked = records.length > 0 && checked.size === records.length;
    all.indeterminate = checked.size > 0 && checked.size < records.length;
    all.disabled = !records.length;
    root.querySelector('[data-survey-export="selected"]').disabled =
      exporting || !checked.size;
    root.querySelector('[data-survey-export="all"]').disabled =
      exporting || !records.length;
  }
  function renderRecord() {
    const record = records.find(({ id }) => id === selectedId);
    const panel = root.querySelector("[data-survey-record]");
    if (!record) {
      panel.innerHTML = "<p>Выберите участника.</p>";
      return;
    }
    panel.innerHTML = `<h3 tabindex="-1">${e(record.participant.lastName)} ${e(record.participant.firstName)}</h3><p class="survey-record-meta">${e(formatDate(record.completedAt))} · Версия ${e(record.version)} · ${record.participant.nameSource === "profile" ? "Имя из профиля" : "Имя введено вручную"}</p>
      <ol class="survey-review">${QUESTIONS.map((question) => `<li><h4>${question.id}. ${e(question.title)}</h4>${renderSurveyAnswer(question, record.answers[question.id])}</li>`).join("")}</ol>`;
  }
  function renderList() {
    const list = root.querySelector("[data-survey-participants]");
    list.replaceChildren();
    if (!records.length) list.textContent = "Завершённых анкет пока нет.";
    for (const record of records) {
      const row = document.createElement("div");
      row.className = "survey-participant-row";
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.dataset.surveySelect = record.id;
      checkbox.setAttribute(
        "aria-label",
        `Выбрать для выгрузки: ${record.participant.lastName} ${record.participant.firstName}`,
      );
      checkbox.checked = checked.has(record.id);
      const button = document.createElement("button");
      button.type = "button";
      button.className = "survey-participant";
      button.dataset.surveyRecordId = record.id;
      button.setAttribute("aria-pressed", String(record.id === selectedId));
      const skipped = Object.values(record.answers).some(
        (answer) => answer.status === "unanswered",
      );
      button.innerHTML = `<strong>${e(record.participant.lastName)} ${e(record.participant.firstName)}</strong><small>${e(formatDate(record.completedAt))}${skipped ? " · Есть пропуски" : ""}</small>`;
      button.addEventListener("click", () => {
        selectedId = record.id;
        renderList();
        renderRecord();
        root.querySelector("[data-survey-record]").scrollTop = 0;
        root
          .querySelector("[data-survey-record] h3")
          ?.focus({ preventScroll: true });
      });
      row.append(checkbox, button);
      list.append(row);
    }
    syncSelection();
  }
  async function refresh() {
    const request = ++generation;
    try {
      const [next, settings] = await Promise.all([
        repository.list(),
        repository.getSettings(),
      ]);
      if (!active || request !== generation) return;
      records = next;
      for (const id of checked)
        if (!records.some((record) => record.id === id)) checked.delete(id);
      if (!records.some(({ id }) => id === selectedId))
        selectedId = records[0]?.id || "";
      if (!saving) toggle.checked = settings.invitationEnabled;
      root.querySelector("[data-survey-total]").textContent =
        `${records.length} завершено`;
      renderList();
      renderRecord();
    } catch {
      if (active) {
        records = [];
        checked.clear();
        selectedId = "";
        renderList();
        renderRecord();
        message("Не удалось загрузить анкеты или доступ ограничен.");
      }
    }
  }
  async function changeInvitation() {
    if (saving) return;
    saving = true;
    toggle.disabled = true;
    const value = toggle.checked;
    try {
      await repository.setInvitation(value);
      if (active)
        message(
          value
            ? "Приглашение включено."
            : "Приглашение выключено. Анкета доступна по прямой ссылке.",
        );
    } catch {
      if (active) {
        toggle.checked = !value;
        message("Не удалось сохранить настройку. Попробуйте ещё раз.");
      }
    } finally {
      saving = false;
      if (active) toggle.disabled = false;
    }
  }
  function onChange(event) {
    const input = event.target;
    if (input === toggle) {
      void changeInvitation();
      return;
    }
    if (input.hasAttribute("data-survey-select-all")) {
      checked.clear();
      if (input.checked) for (const record of records) checked.add(record.id);
      root.querySelectorAll("[data-survey-select]").forEach((box) => {
        box.checked = checked.has(box.dataset.surveySelect);
      });
    } else if (input.hasAttribute("data-survey-select")) {
      if (input.checked) checked.add(input.dataset.surveySelect);
      else checked.delete(input.dataset.surveySelect);
    } else return;
    syncSelection();
  }
  async function onClick(event) {
    const button = event.target.closest("[data-survey-export]");
    if (!button || exporting || button.disabled) return;
    const selectedIds =
      button.dataset.surveyExport === "selected" ? [...checked] : null;
    const format = root.querySelector("[data-survey-export-format]").value;
    exporting = true;
    syncSelection();
    try {
      // Recheck access and current records immediately before exporting.
      const fresh = await repository.list();
      if (!active) return;
      const file = createSurveyExport(fresh, { format, selectedIds });
      download(file);
      message("Файл выгружен.");
    } catch {
      if (active)
        message(
          "Не удалось выгрузить анкеты. Проверьте доступ и попробуйте ещё раз.",
        );
    } finally {
      exporting = false;
      if (active) syncSelection();
    }
  }
  root.addEventListener("change", onChange);
  root.addEventListener("click", onClick);
  const unsubscribe = repository.subscribe(() => void refresh());
  void refresh();
  return {
    destroy() {
      active = false;
      generation++;
      unsubscribe();
      root.removeEventListener("change", onChange);
      root.removeEventListener("click", onClick);
    },
  };
}

export { mountSurveyAdmin };
