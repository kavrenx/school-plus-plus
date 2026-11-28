import { SURVEY_VERSION } from "../../js/survey-definition.js";
import { saveSurveyAnswer, surveyParticipant } from "../../js/survey-model.js";

const DEMO_PROFILE = {
  id: "fixture-person",
  synced: true,
  lastName: "Примерова",
  firstName: "Анна",
};

function surveyState(
  id = "fixture-answer",
  { first = "never", experience = "regular" } = {},
) {
  const state = {
    id,
    version: SURVEY_VERSION,
    participant: surveyParticipant(DEMO_PROFILE),
    answers: {},
    drafts: {},
    page: "review",
    questionId: 10,
    revisit: false,
    editing: false,
  };
  saveSurveyAnswer(state, 1, { choices: [first] });
  if (first !== "never") {
    for (const [key, value] of [
      [2, { choices: ["phone"] }],
      [3, { choices: ["homework"] }],
      [4, { choices: ["none"] }],
      [5, { text: "" }],
      [6, { choices: ["3"] }],
    ])
      saveSurveyAnswer(state, key, value);
  }
  saveSurveyAnswer(state, 7, { choices: ["average"] });
  saveSurveyAnswer(state, 8, { choices: [experience] });
  if (["tried", "regular"].includes(experience)) {
    saveSurveyAnswer(state, 9, { choices: ["4"] });
    saveSurveyAnswer(state, 10, {
      text: "Нравится просмотр отметок. Не хватает поиска по заданиям.",
      rating: 4,
      publishName: true,
    });
  }
  return state;
}

function memoryStorage() {
  const values = new Map();
  return {
    values,
    get length() {
      return values.size;
    },
    key: (index) => [...values.keys()][index] ?? null,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
    removeItem: (key) => {
      values.delete(key);
    },
  };
}

export { DEMO_PROFILE, surveyState, memoryStorage };
