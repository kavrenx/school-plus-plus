import { QUESTIONS } from "./survey-definition.js";
import { SURVEY_DASH_REASON } from "./survey-model.js";

function exportAnswer(answer = {}) {
  return Object.fromEntries(
    ["status", "reason", "choices", "text", "other", "rating", "publishName"]
      .filter((key) => answer[key] !== undefined)
      .map((key) => [key, structuredClone(answer[key])]),
  );
}

function exportRecord(record) {
  const person = record.participant;
  return {
    id: record.id,
    surveyId: record.surveyId,
    version: record.version,
    completedAt: record.completedAt,
    participant: {
      profileId: person.profileId,
      nameSource: person.nameSource,
      lastName: person.lastName,
      firstName: person.firstName,
    },
    answers: Object.fromEntries(
      QUESTIONS.map((q) => [q.id, exportAnswer(record.answers[q.id])]),
    ),
  };
}

function answerText(question, answer) {
  if (answer.status !== "answered") return "";
  if (question.type === "text") return answer.text || "";
  return (answer.choices || [])
    .map((id) =>
      id === "other"
        ? `Другое: ${answer.other || ""}`
        : question.options.find(([key]) => key === id)?.[1] || id,
    )
    .join(" | ");
}

function csvCell(value) {
  let text = String(value ?? "");
  // Spreadsheet programs must treat participants' text as text, never formulas.
  if (/^\s*[=+@-]/.test(text) || /^[\t\r\n]/.test(text)) text = "'" + text;
  return `"${text.replaceAll('"', '""')}"`;
}

function createSurveyExport(
  records,
  { format = "csv", selectedIds = null } = {},
) {
  if (!["csv", "json"].includes(format))
    throw new Error("Неизвестный формат выгрузки");
  const selected = selectedIds === null ? null : new Set(selectedIds);
  const rows = records
    .filter((record) => selected === null || selected.has(record.id))
    .map(exportRecord);
  if (!rows.length) throw new Error("Нет анкет для выгрузки");
  const fileName = `schoolpp-survey-${selected ? "selected" : "all"}.${format}`;
  if (format === "json")
    return {
      fileName,
      mimeType: "application/json;charset=utf-8",
      content: JSON.stringify(
        {
          questions: QUESTIONS.map((q) => ({
            id: q.id,
            title: q.title,
            type: q.type,
            required: q.required === true,
            ...(q.options ? { options: q.options } : {}),
          })),
          records: rows,
        },
        null,
        2,
      ),
    };
  const headers = [
    "ID ответа",
    "ID анкеты",
    "Версия",
    "Фамилия",
    "Имя",
    "Источник имени",
    "ID профиля",
    "Завершено (ISO)",
    ...QUESTIONS.flatMap((q) => [
      `${q.id}. ${q.title}`,
      `Причина прочерка ${q.id}`,
    ]),
    "Звёзды отзыва",
    "Показывать ФИ в отзыве",
  ];
  const values = rows.map((record) => [
    record.id,
    record.surveyId,
    record.version,
    record.participant.lastName,
    record.participant.firstName,
    record.participant.nameSource === "profile"
      ? "Из профиля"
      : "Введено вручную",
    record.participant.profileId,
    record.completedAt,
    ...QUESTIONS.flatMap((question) => {
      const answer = record.answers[question.id];
      return [
        answerText(question, answer),
        answer.status === "answered"
          ? ""
          : SURVEY_DASH_REASON[answer.reason || answer.status] ||
            "Ответ отсутствует",
      ];
    }),
    record.answers[10]?.rating ?? "",
    record.answers[10]?.publishName === true ? "Да" : "Нет",
  ]);
  return {
    fileName,
    mimeType: "text/csv;charset=utf-8",
    content:
      "\uFEFF" +
      [headers, ...values]
        .map((row) => row.map(csvCell).join(";"))
        .join("\r\n"),
  };
}

function downloadSurveyExport(document, file) {
  const window = document.defaultView;
  const url = window.URL.createObjectURL(
    new window.Blob([file.content], { type: file.mimeType }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = file.fileName;
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
  }
}

export { createSurveyExport, downloadSurveyExport };
