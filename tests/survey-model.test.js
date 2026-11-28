import assert from "node:assert/strict";
import test from "node:test";
import { QUESTIONS } from "../js/survey-definition.js";
import {
  surveyRoute,
  chooseSurveyOption,
  validateSurveyAnswer,
  saveSurveyAnswer,
  missingSurveyAnswers,
  nextSurveyQuestion,
  surveyAnswerForReview,
  surveyParticipant,
  completeSurvey,
} from "../js/survey-model.js";
import { DEMO_PROFILE, surveyState } from "./helpers/survey-fixture.js";

test("survey: sync-only state use skips 2–6 but old School++ use still opens 9–10", () => {
  const state = surveyState("route", { experience: "tried" });
  assert.deepEqual(surveyRoute(state.answers), [1, 7, 8, 9, 10]);
  const record = completeSurvey(state, "2026-11-28T10:00:00Z");
  for (const id of [2, 3, 4, 5, 6])
    assert.deepEqual(record.answers[id], {
      status: "not_asked",
      reason: "not_applicable",
    });
  assert.equal(record.answers[10].status, "answered");
});

test("survey: state-only users can complete 1–8 without School++ experience", () => {
  for (const experience of ["unaware", "heard"]) {
    const state = surveyState("route", { first: "weekly", experience });
    assert.deepEqual(surveyRoute(state.answers), [1, 2, 3, 4, 5, 6, 7, 8]);
    assert.equal(
      completeSurvey(state, "date").answers[9].reason,
      "not_applicable",
    );
    assert.equal(missingSurveyAnswers(state).length, 0);
  }
});

test("survey: three/five selection caps count Other; exclusive options replace other choices", () => {
  for (const id of [3, 7]) {
    const question = QUESTIONS[id - 1];
    let selected = [];
    for (const [value] of question.options.filter(
      ([value]) => value !== "none",
    ))
      selected = chooseSurveyOption(question, selected, value);
    assert.equal(selected.length, question.max);
    assert.equal(
      validateSurveyAnswer(question, {
        choices: [...selected, "other"],
        other: "Тест",
      }).length > 0,
      true,
    );
    selected = chooseSurveyOption(question, selected, selected[0]);
    selected = chooseSurveyOption(question, selected, "other");
    assert.equal(selected.includes("other"), true);
    assert.equal(selected.length, question.max);
    assert.equal(
      validateSurveyAnswer(question, { choices: selected, other: "Тест" }),
      "",
    );
  }
  const question = QUESTIONS[3];
  let selected = chooseSurveyOption(question, ["loading", "other"], "none");
  assert.deepEqual(selected, ["none"]);
  selected = chooseSurveyOption(question, selected, "unsure");
  assert.deepEqual(selected, ["unsure"]);
  assert.deepEqual(chooseSurveyOption(question, selected, "mobile"), [
    "mobile",
  ]);
  assert.deepEqual(
    chooseSurveyOption(QUESTIONS[6], ["average", "goal"], "none"),
    ["none"],
  );
});

test("survey: Other must be nonblank in 3, 4 and 7, optional text may be empty", () => {
  for (const id of [3, 4, 7]) {
    assert.equal(
      validateSurveyAnswer(QUESTIONS[id - 1], {
        choices: ["other"],
        other: "   ",
      }),
      "Уточните свой ответ",
    );
    assert.equal(
      validateSurveyAnswer(QUESTIONS[id - 1], {
        choices: ["other"],
        other: "Тест",
      }),
      "",
    );
  }
  assert.equal(validateSurveyAnswer(QUESTIONS[4], { text: " " }), "");
  assert.notEqual(validateSurveyAnswer(QUESTIONS[9], { text: " " }), "");
  assert.notEqual(validateSurveyAnswer(QUESTIONS[0], {}), "");
});

test("survey: revisiting a deferred filter expands its dependents and terminates after final skips", () => {
  const state = { answers: {}, revisit: false };
  saveSurveyAnswer(state, 1, {}, true);
  saveSurveyAnswer(state, 7, {}, true);
  saveSurveyAnswer(state, 8, {}, true);
  assert.deepEqual(missingSurveyAnswers(state), [1, 7, 8]);
  state.revisit = true;
  saveSurveyAnswer(state, 1, { choices: ["weekly"] });
  assert.equal(nextSurveyQuestion(state, 1), 2);
  for (const id of [2, 3, 4, 5, 6, 7]) saveSurveyAnswer(state, id, {}, true);
  saveSurveyAnswer(state, 8, { choices: ["tried"] });
  assert.equal(nextSurveyQuestion(state, 8), 9);
  saveSurveyAnswer(state, 9, {}, true);
  saveSurveyAnswer(state, 10, { text: "Не хватает поиска.", rating: 4 });
  assert.equal(nextSurveyQuestion(state, 10), null);
  assert.deepEqual(missingSurveyAnswers(state), []);
});

test("survey: unanswered filters store distinct missing-filter reasons", () => {
  const state = surveyState();
  state.revisit = true;
  saveSurveyAnswer(state, 1, {}, true);
  saveSurveyAnswer(state, 8, {}, true);
  assert.equal(surveyAnswerForReview(state.answers, 2).reason, "missing_q1");
  assert.equal(surveyAnswerForReview(state.answers, 9).reason, "missing_q8");
  assert.equal(completeSurvey(state, "date").answers[1].status, "unanswered");
});

test("survey: changing filters removes formerly answered dependent branches", () => {
  const state = surveyState("route", { first: "daily" });
  saveSurveyAnswer(state, 1, { choices: ["never"] });
  saveSurveyAnswer(state, 8, { choices: ["unaware"] });
  assert.deepEqual(Object.keys(state.answers), ["1", "7", "8"]);
  const record = completeSurvey(state, "date");
  assert.equal(record.answers[2].choices, undefined);
  assert.equal(record.answers[9].choices, undefined);
});

test("survey: a technical session or unusable profile is not a named student", () => {
  assert.equal(surveyParticipant({ id: "auth-user", session: true }), null);
  assert.equal(surveyParticipant({ ...DEMO_PROFILE, synced: false }), null);
  assert.equal(
    surveyParticipant({ ...DEMO_PROFILE, firstName: "Ученик" }),
    null,
  );
  assert.equal(
    surveyParticipant(null, { lastName: "Тестов", firstName: "" }),
    null,
  );
  assert.equal(
    surveyParticipant(null, { lastName: "Тестов", firstName: "Илья" })
      .nameSource,
    "manual",
  );
  assert.equal(surveyParticipant(DEMO_PROFILE).nameSource, "profile");
});

test("survey: completion contains only the survey envelope and rejects incomplete/invalid records", () => {
  const state = surveyState();
  state.diary = { private: true };
  state.participant.session = "should-not-be-saved";
  state.answers[7].private = "should-not-be-saved";
  const json = JSON.stringify(completeSurvey(state, "date"));
  assert.equal(json.includes("should-not-be-saved"), false);
  assert.equal(json.includes('diary"'), false);
  delete state.answers[7];
  assert.throws(() => completeSurvey(state, "date"), /пропущенные/);
  state.answers[7] = { status: "answered", choices: ["other"], other: " " };
  assert.throws(() => completeSurvey(state, "date"), /Уточните/);
});

test("survey: required feedback cannot be empty, skipped or bypassed with an unanswered status", () => {
  const state = surveyState();
  assert.throws(
    () => saveSurveyAnswer(state, 10, { text: "  ", rating: 4 }),
    /отзыв/,
  );
  assert.throws(() => saveSurveyAnswer(state, 10, {}, true), /отзыв/);
  for (const answer of [
    { status: "unanswered" },
    { status: "empty_optional", text: "" },
    { status: "answered", text: " " },
  ]) {
    state.answers[10] = answer;
    assert.ok(missingSurveyAnswers(state).includes(10));
    assert.throws(() => completeSurvey(state, "date"), /пропущенные/);
  }
  const neverUsed = surveyState("nonuser", { experience: "heard" });
  assert.equal(
    completeSurvey(neverUsed, "date").answers[10].status,
    "not_asked",
  );
});
