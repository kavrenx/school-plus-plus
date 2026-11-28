import {
  SURVEY_ID,
  SURVEY_VERSION,
  QUESTIONS,
  OTHER,
} from "./survey-definition.js";

const TEXT_LIMIT = 3000;
const settled = (answer) =>
  ["answered", "unanswered", "empty_optional"].includes(answer?.status);
const selected = (answers, id) =>
  answers[id]?.status === "answered" ? answers[id].choices?.[0] : null;

function surveyRoute(answers) {
  const route = [1];
  const first = selected(answers, 1);
  if (first && first !== "never") route.push(2, 3, 4, 5, 6);
  route.push(7, 8);
  if (["tried", "regular"].includes(selected(answers, 8))) route.push(9, 10);
  return route;
}

function chooseSurveyOption(question, choices, value) {
  if (!question.options?.some(([id]) => id === value)) return choices;
  if (question.type === "single") return [value];
  if (choices.includes(value)) return choices.filter((id) => id !== value);
  const exclusive = question.exclusive || [];
  if (exclusive.includes(value)) return [value];
  const next = choices.filter((id) => !exclusive.includes(id));
  if (next.length >= (question.max || question.options.length)) return choices;
  return [...next, value];
}

function validateSurveyAnswer(question, value = {}) {
  if (
    question.id === 10 &&
    (!Number.isInteger(value.rating) || value.rating < 1 || value.rating > 5)
  )
    return "Поставьте оценку от 1 до 5 звёзд";
  if (question.required && !String(value.text || "").trim())
    return "Напишите отзыв о School++";
  if (question.type === "text")
    return String(value.text || "").length > TEXT_LIMIT
      ? "Ответ слишком длинный"
      : "";
  const choices = value.choices || [];
  if (!choices.length) return "Выберите ответ или нажмите “Пропустить”";
  if (
    new Set(choices).size !== choices.length ||
    choices.some((id) => !question.options.some(([key]) => key === id))
  )
    return "Выберите варианты из списка";
  if (
    choices.length >
    (question.type === "single" ? 1 : question.max || question.options.length)
  )
    return `Можно выбрать не более ${question.max || 1} вариантов`;
  if (
    choices.length > 1 &&
    choices.some((id) => question.exclusive?.includes(id))
  )
    return "Этот вариант выбирается отдельно";
  if (choices.includes(OTHER) && !String(value.other || "").trim())
    return "Уточните свой ответ";
  if (String(value.other || "").length > TEXT_LIMIT)
    return "Ответ слишком длинный";
  return "";
}

function saveSurveyAnswer(state, id, value, skip = false) {
  const question = QUESTIONS.find((item) => item.id === id);
  if (!question || !surveyRoute(state.answers).includes(id))
    throw new Error("Вопрос недоступен");
  if (skip) {
    if (question.required) throw new Error("Напишите отзыв о School++");
    state.answers[id] = { status: state.revisit ? "unanswered" : "deferred" };
  } else {
    const error = validateSurveyAnswer(question, value);
    if (error) throw new Error(error);
    const text = String(value.text || "").trim();
    state.answers[id] =
      question.type === "text"
        ? {
            status: text ? "answered" : "empty_optional",
            text,
            ...(question.id === 10
              ? {
                  rating: value.rating,
                  publishName: value.publishName !== false,
                }
              : {}),
          }
        : {
            status: "answered",
            choices: [...value.choices],
            ...(value.choices.includes(OTHER)
              ? { other: value.other.trim() }
              : {}),
          };
  }
  const route = surveyRoute(state.answers);
  for (const key of Object.keys(state.answers))
    if (!route.includes(Number(key))) delete state.answers[key];
}

function missingSurveyAnswers(state) {
  return surveyRoute(state.answers).filter((id) => {
    const answer = state.answers[id];
    const question = QUESTIONS[id - 1];
    return (
      !settled(answer) ||
      (question.required &&
        (answer.status !== "answered" ||
          Boolean(validateSurveyAnswer(question, answer))))
    );
  });
}

function nextSurveyQuestion(state, current) {
  const route = surveyRoute(state.answers);
  if (state.revisit) return missingSurveyAnswers(state)[0] || null;
  return route[route.indexOf(current) + 1] || null;
}

function surveyAnswerForReview(answers, id) {
  if (!surveyRoute(answers).includes(id)) {
    const filter = id < 7 ? 1 : 8;
    const used = selected(answers, filter);
    return {
      status: "not_asked",
      reason: used ? "not_applicable" : `missing_q${filter}`,
    };
  }
  return answers[id] || { status: "deferred" };
}

function validPersonName(value) {
  return (
    typeof value === "string" &&
    value.trim().length <= 80 &&
    /^[\p{L}][\p{L}\p{M} .’'-]*$/u.test(value.trim()) &&
    !["Ученик", "Пользователь"].includes(value.trim())
  );
}

function surveyParticipant(profile, manual) {
  const known =
    profile?.synced === true &&
    profile?.id &&
    validPersonName(profile.lastName) &&
    validPersonName(profile.firstName);
  const person = manual ?? (known ? profile : {});
  if (!validPersonName(person.lastName) || !validPersonName(person.firstName))
    return null;
  return {
    profileId: known ? String(profile.id) : null,
    nameSource:
      known &&
      person.lastName.trim() === profile.lastName.trim() &&
      person.firstName.trim() === profile.firstName.trim()
        ? "profile"
        : "manual",
    lastName: person.lastName.trim(),
    firstName: person.firstName.trim(),
  };
}

function completeSurvey(state, completedAt) {
  if (!state.id || (state.version && state.version !== SURVEY_VERSION))
    throw new Error("Неизвестная версия анкеты");
  if (!state.participant || !surveyParticipant(null, state.participant))
    throw new Error("Укажите фамилию и имя");
  if (missingSurveyAnswers(state).length)
    throw new Error("Проверьте пропущенные вопросы");
  const answers = {};
  for (const question of QUESTIONS) {
    const answer = surveyAnswerForReview(state.answers, question.id);
    if (answer.status === "answered" || answer.status === "empty_optional") {
      const error = validateSurveyAnswer(question, answer);
      if (error) throw new Error(error);
      if (question.type === "text") {
        const text = String(answer.text || "").trim();
        answers[question.id] = {
          status: text ? "answered" : "empty_optional",
          text,
          ...(question.id === 10
            ? {
                rating: answer.rating,
                publishName: answer.publishName !== false,
              }
            : {}),
        };
      } else {
        answers[question.id] = {
          status: "answered",
          choices: [...answer.choices],
          ...(answer.choices.includes(OTHER)
            ? { other: answer.other.trim() }
            : {}),
        };
      }
    } else {
      answers[question.id] = {
        status: answer.status,
        ...(answer.reason ? { reason: answer.reason } : {}),
      };
    }
  }
  return {
    id: state.id,
    surveyId: SURVEY_ID,
    version: SURVEY_VERSION,
    participant: {
      profileId: state.participant.profileId,
      nameSource: state.participant.nameSource,
      lastName: state.participant.lastName,
      firstName: state.participant.firstName,
    },
    completedAt,
    answers,
  };
}

const SURVEY_DASH_REASON = {
  deferred: "Вопрос отложен участником",
  unanswered: "Участник оставил вопрос без ответа",
  empty_optional: "Необязательное поле оставлено пустым",
  not_applicable: "Вопрос не задавался по маршруту",
  missing_q1: "Не задавался — нет ответа на вопрос 1",
  missing_q8: "Не задавался — нет ответа на вопрос 8",
};

export {
  TEXT_LIMIT,
  surveyRoute,
  chooseSurveyOption,
  validateSurveyAnswer,
  saveSurveyAnswer,
  missingSurveyAnswers,
  nextSurveyQuestion,
  surveyAnswerForReview,
  validPersonName,
  surveyParticipant,
  completeSurvey,
  SURVEY_DASH_REASON,
};
