import assert from "node:assert/strict";
import test from "node:test";
import { completeSurvey } from "../js/survey-model.js";
import { createSurveyExport } from "../js/survey-export.js";
import { surveyState } from "./helpers/survey-fixture.js";

function record(id, profileId = id) {
  const state = surveyState(id);
  state.participant.profileId = profileId;
  return completeSurvey(state, "2026-11-28T10:00:00Z");
}

function parseCsv(text) {
  const rows = [];
  let row = [],
    cell = "",
    quoted = false;
  text = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = !quoted;
    } else if (c === ";" && !quoted) {
      row.push(cell);
      cell = "";
    } else if (c === "\r" && !quoted && text[i + 1] === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      i++;
    } else cell += c;
  }
  row.push(cell);
  rows.push(row);
  return rows;
}

test("survey export: selects by record ID, preserves matching names and explicit fields only", () => {
  const one = record("one"),
    two = record("two");
  one.diary = "excluded";
  one.participant.session = "excluded";
  one.answers[10].token = "excluded";
  const selected = createSurveyExport([one, two], {
    format: "json",
    selectedIds: ["two", "deleted"],
  });
  assert.deepEqual(
    JSON.parse(selected.content).records.map((row) => row.id),
    ["two"],
  );
  const all = createSurveyExport([one, two], { format: "json" });
  assert.equal(JSON.parse(all.content).records.length, 2);
  assert.equal(all.content.includes("excluded"), false);
  assert.equal(
    JSON.parse(all.content).records[0].answers[2].reason,
    "not_applicable",
  );
  assert.equal(one.answers[10].token, "excluded");
  assert.throws(
    () => createSurveyExport([one], { selectedIds: [] }),
    /Нет анкет/,
  );
  assert.throws(() => createSurveyExport([one], { format: "bad" }), /формат/);
});

test("survey CSV: preserves Cyrillic, multiline text, quotes, Other and skipped reasons without spreadsheet formulas", () => {
  const one = record("one"),
    two = record("two");
  one.answers[10].text = 'Строка; "цитата"\nПродолжение';
  two.answers[10].text = "  =HYPERLINK(1)";
  const file = createSurveyExport([one, two]);
  assert.equal(file.content[0], "\uFEFF");
  const rows = parseCsv(file.content);
  assert.equal(rows.length, 3);
  assert.ok(rows.every((row) => row.length === rows[0].length));
  assert.equal(rows[1][3], one.participant.lastName);
  assert.equal(rows[1][26], one.answers[10].text);
  assert.equal(rows[2][26], "'  =HYPERLINK(1)");
  assert.match(rows[1][11], /не задавался/);
  const state = surveyState("other", { first: "daily" });
  state.answers[3] = {
    status: "answered",
    choices: ["other"],
    other: "Тестовое действие",
  };
  const other = parseCsv(
    createSurveyExport([completeSurvey(state, "date")]).content,
  );
  assert.equal(other[1][12], "Другое: Тестовое действие");
});
