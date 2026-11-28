import { escapeHtml as e } from "./ui-utils.js";
import { renderRatingInput, renderStars } from "./reviews-view.js";
import {
  QUESTIONS,
  OTHER,
  NO_STATE_USE,
  VOLUNTARY,
  questionScope,
} from "./survey-definition.js";
import {
  surveyAnswerForReview,
  SURVEY_DASH_REASON,
  TEXT_LIMIT,
} from "./survey-model.js";

function renderSurveyIntroduction(participant) {
  return `<h1 tabindex="-1" data-survey-focus>Про анкетирование</h1>
    <p>Расскажите, как вы пользуетесь электронным дневником и чего вам не хватает.</p>
    <p class="survey-services"><strong>e-schools.by</strong> — государственный дневник.<br><strong>School++</strong> — наш интерфейс с данными из него.</p>
    <p>Вход в e-schools.by только для синхронизации здесь не учитывается.</p>
    <p class="survey-consent">${VOLUNTARY}</p>
    ${participant ? `<p class="survey-person">Участник: <strong>${e(participant.lastName)} ${e(participant.firstName)}</strong></p>` : '<div class="survey-name-fields"><label>Фамилия<input name="lastName" autocomplete="family-name" maxlength="80" required aria-describedby="surveyError"></label><label>Имя<input name="firstName" autocomplete="given-name" maxlength="80" required aria-describedby="surveyError"></label></div>'}
    <p class="form-message error" id="surveyError" role="status" hidden></p>
    <div class="survey-actions"><button class="primary-btn" type="submit">Начать опрос</button></div>`;
}

function renderSurveyQuestion(
  state,
  question,
  value = {},
  reviewsUrl = "/reviews",
) {
  const other = value.choices?.includes(OTHER);
  const choices = question.options || [];
  return `<div class="survey-step-meta"><p class="survey-progress" id="surveyProgress">Вопрос ${question.id} из 10${state.revisit ? " · пропущенный" : ""}</p><p class="survey-scope">${e(questionScope(question.id))}</p></div>
    <progress value="${question.id}" max="10" aria-labelledby="surveyProgress"></progress>
    ${question.id === 7 && state.answers[1]?.choices?.[0] === "never" ? `<p class="survey-information" role="note">${NO_STATE_USE}</p>` : ""}
    <h1 tabindex="-1" data-survey-focus id="surveyQuestionTitle">${e(question.title)}</h1>
    ${question.note ? `<p class="survey-question-note">${e(question.note)}</p>` : ""}
    ${question.id === 10 ? `<p class="survey-question-note">Отзыв и оценка появятся на <a href="${e(reviewsUrl)}" target="_blank" rel="noopener">schoolpp.com/reviews</a>. Имя можно скрыть.</p>${renderRatingInput(value)}` : ""}
    ${
      question.type === "text"
        ? `<label class="survey-text-label">${question.required ? "Ваш отзыв <small>Обязательно</small>" : "Ваш ответ <small>Необязательно</small>"}<textarea name="text" rows="5" maxlength="${TEXT_LIMIT}" aria-describedby="surveyError" ${question.required ? 'required placeholder="Что нравится? Чего не хватает?"' : 'placeholder="Напишите здесь"'}>${e(value.text || "")}</textarea></label>`
        : `<fieldset class="survey-options" aria-labelledby="surveyQuestionTitle" aria-describedby="${question.type === "multiple" ? "surveyLimit " : ""}surveyError"><legend class="sr-only">Варианты ответа</legend>
    ${choices.map(([id, title]) => `<label class="survey-option"><input type="${question.type === "single" ? "radio" : "checkbox"}" name="choice" value="${e(id)}"${value.choices?.includes(id) ? " checked" : ""}><span>${e(title)}</span></label>`).join("")}</fieldset>
    ${question.type === "multiple" ? `<p class="survey-limit" id="surveyLimit">${question.max ? `Можно выбрать до ${question.max} вариантов.` : "Можно выбрать несколько вариантов."}</p>` : ""}`
    }
    ${other ? `<label class="survey-other">${e(question.otherLabel)}<textarea name="other" rows="2" maxlength="${TEXT_LIMIT}" aria-describedby="surveyError" required>${e(value.other || "")}</textarea></label>` : ""}
    ${question.id === 10 ? `<label class="admin-switch review-name-switch"><input type="checkbox" role="switch" name="publishName"${value.publishName !== false ? " checked" : ""}><span aria-hidden="true"></span><strong>Показывать фамилию и имя</strong></label><p class="survey-question-note">Если выключить, подпись будет «Аноним». Организатор анкеты по-прежнему увидит ваше ФИ.</p>` : ""}
    <p class="form-message error" id="surveyError" role="status" hidden></p>
    <div class="survey-actions ${question.required ? "" : "survey-actions--question"}"><button type="button" data-survey-back>Назад</button>${question.required ? "" : `<button type="button" data-survey-skip>${state.revisit ? "Оставить без ответа" : "Пропустить"}</button>`}<button type="submit" class="primary-btn">Продолжить</button></div>`;
}

function renderSurveyAnswer(question, answer) {
  if (answer.status !== "answered") {
    const reason =
      SURVEY_DASH_REASON[answer.reason || answer.status] || "Ответ отсутствует";
    return `<p class="survey-dash">— <small>${e(reason)}</small></p>`;
  }
  if (question.type === "text")
    return `${question.id === 10 ? `${renderStars(answer.rating)}<p class="survey-question-note">Подпись отзыва: ${answer.publishName === true ? "фамилия и имя" : "Аноним"}</p>` : ""}<p class="survey-answer-text">${e(answer.text)}</p>`;
  return `<ul>${question.options
    .filter(([id]) => answer.choices.includes(id))
    .map(
      ([id, label]) =>
        `<li>${e(label)}${id === OTHER ? ` <span class="survey-answer-text">${e(answer.other)}</span>` : ""}</li>`,
    )
    .join("")}</ul>`;
}

function renderSurveyReview(state, missing) {
  const optionalMissing = missing.filter((id) => !QUESTIONS[id - 1].required);
  return `<h1 tabindex="-1" data-survey-focus>Проверьте ваши ответы</h1>
    <p>Участник: <strong>${e(state.participant.lastName)} ${e(state.participant.firstName)}</strong></p>
    ${missing.length ? `<section class="survey-information"><h2>Остались пропущенные вопросы</h2><p>${missing.map((id) => `${id}. ${e(QUESTIONS[id - 1].short)}`).join(" · ")}</p><div class="survey-actions"><button type="button" data-survey-revisit>Ответить на пропущенные</button>${optionalMissing.length ? `<button type="button" data-survey-leave-missing>${optionalMissing.length === missing.length ? "Завершить без этих ответов" : "Оставить остальные без ответа"}</button>` : ""}</div></section>` : ""}
    <ol class="survey-review">${QUESTIONS.map((question) => {
      const answer = surveyAnswerForReview(state.answers, question.id);
      if (answer.status === "not_asked") return "";
      return `<li><h2>${question.id}. ${e(question.title)}</h2>${renderSurveyAnswer(question, answer)}<button class="survey-edit" type="button" data-survey-edit="${question.id}" aria-label="Изменить ответ ${question.id}">Изменить</button></li>`;
    }).join("")}</ol>
    <p class="form-message error" id="surveyError" role="status" hidden></p>
    <div class="survey-actions"><button type="button" data-survey-back>Назад</button><button type="submit" class="primary-btn"${missing.length ? " disabled" : ""}>Завершить опрос</button></div>`;
}

export {
  renderSurveyIntroduction,
  renderSurveyQuestion,
  renderSurveyReview,
  renderSurveyAnswer,
};
