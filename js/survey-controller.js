import { QUESTIONS, SURVEY_VERSION, THANKS } from "./survey-definition.js";
import { updateRatingPreview } from "./reviews-view.js";
import {
  surveyParticipant,
  surveyRoute,
  chooseSurveyOption,
  validateSurveyAnswer,
  saveSurveyAnswer,
  missingSurveyAnswers,
  nextSurveyQuestion,
} from "./survey-model.js";
import {
  renderSurveyIntroduction,
  renderSurveyQuestion,
  renderSurveyReview,
} from "./survey-view.js";

function createSurveyRecordId(cryptoRef) {
  if (cryptoRef.randomUUID) return cryptoRef.randomUUID();
  // Local phone previews use HTTP over LAN, where randomUUID is unavailable.
  const bytes = cryptoRef.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = [...bytes]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function createSurveyController({
  form,
  repository,
  profile,
  actor,
  diaryUrl,
  reviewsUrl = "/reviews",
  newId = () => createSurveyRecordId(form.ownerDocument.defaultView.crypto),
}) {
  const document = form.ownerDocument;
  const saved = repository.readDraft(actor);
  let state =
    saved?.version === SURVEY_VERSION
      ? saved
      : {
          id: newId(),
          version: SURVEY_VERSION,
          participant: null,
          answers: {},
          drafts: {},
          page: "intro",
          questionId: 1,
          revisit: false,
          editing: false,
        };
  let busy = false;
  let active = true;
  let previousPage = "";

  function error(message, focusField = "") {
    const element = form.querySelector("#surveyError");
    element.textContent = message;
    element.hidden = false;
    const target =
      focusField === "rating"
        ? form.querySelector('[name="rating"]')
        : focusField
          ? form.elements.namedItem(focusField)
          : null;
    target?.setAttribute("aria-invalid", "true");
    target?.focus();
  }

  function persist() {
    try {
      repository.saveDraft(actor, state);
    } catch {
      error(
        "Не удалось сохранить прохождение на этом устройстве. Проверьте настройки браузера.",
      );
    }
  }

  function render(focus = true) {
    if (!active) return;
    const pageKey = `${state.page}:${state.questionId}`;
    if (state.page === "done") {
      form.innerHTML = `<h1 tabindex="-1" data-survey-focus>Спасибо за участие!</h1><p>Ваши ответы сохранены.</p><a class="primary-btn survey-link-button" data-survey-diary>Вернуться в дневник</a>`;
      form.querySelector("[data-survey-diary]").href = diaryUrl;
    } else if (state.page === "intro") {
      form.innerHTML = renderSurveyIntroduction(surveyParticipant(profile));
      for (const name of ["lastName", "firstName"])
        if (form.elements.namedItem(name))
          form.elements.namedItem(name).value =
            state.manual?.[name] ?? surveyParticipant(profile)?.[name] ?? "";
    } else if (state.page === "review") {
      form.innerHTML = renderSurveyReview(state, missingSurveyAnswers(state));
    } else {
      const question = QUESTIONS[state.questionId - 1];
      form.innerHTML = renderSurveyQuestion(
        state,
        question,
        state.drafts[question.id] || state.answers[question.id],
        reviewsUrl,
      );
    }
    if (focus) {
      form.querySelector("[data-survey-focus]")?.focus({ preventScroll: true });
      // Keep the service label and routing explanation in view on each new step.
      form.scrollIntoView?.({ block: "start", behavior: "instant" });
    }
    if (
      previousPage &&
      previousPage !== pageKey &&
      !document.defaultView.matchMedia("(prefers-reduced-motion: reduce)")
        .matches
    )
      form.animate?.(
        [
          { opacity: 0, transform: "translateY(5px)" },
          { opacity: 1, transform: "translateY(0)" },
        ],
        { duration: 160 },
      );
    previousPage = pageKey;
  }

  function currentDraft() {
    const id = state.questionId;
    state.drafts[id] ||= {
      ...state.answers[id],
      choices: [...(state.answers[id]?.choices || [])],
    };
    return state.drafts[id];
  }

  function afterAnswer() {
    // Remove drafts as well as committed answers when a filter excludes a branch.
    const route = surveyRoute(state.answers);
    for (const key of Object.keys(state.drafts))
      if (!route.includes(Number(key))) delete state.drafts[key];
    const next = state.editing
      ? null
      : nextSurveyQuestion(state, state.questionId);
    state.editing = false;
    state.page = next ? "question" : "review";
    if (next) state.questionId = next;
    persist();
    render();
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (busy || state.page === "done") return;
    if (state.page === "intro") {
      let participant = surveyParticipant(profile);
      if (!participant) {
        state.manual = Object.fromEntries(
          ["lastName", "firstName"].map((name) => [
            name,
            form.elements.namedItem(name).value,
          ]),
        );
        participant = surveyParticipant(null, state.manual);
      }
      if (!participant) {
        error("Укажите фамилию и имя буквами");
        const invalid = [...form.querySelectorAll("input")].find(
          (input) => !input.value.trim(),
        );
        invalid?.focus();
        return;
      }
      state.participant = participant;
      state.page = "question";
      persist();
      render();
      return;
    }
    if (state.page === "review") {
      if (missingSurveyAnswers(state).length) return;
      busy = true;
      form.querySelectorAll("button").forEach((button) => {
        button.disabled = true;
      });
      try {
        const result = await repository.submit(state);
        state.recordId = result.id;
        state.page = "done";
        persist();
        render();
        if (
          !state.participant.profileId &&
          (await repository.claimThanks(result.id).catch(() => false))
        ) {
          const message = document.createElement("p");
          message.className = "survey-thanks";
          message.textContent = `✓ ${THANKS}`;
          if (active) form.append(message);
        }
      } catch (reason) {
        if (active) {
          error(
            reason.message ||
              "Не удалось сохранить анкету. Попробуйте ещё раз.",
          );
          form.querySelectorAll("button").forEach((button) => {
            button.disabled = false;
          });
        }
      } finally {
        busy = false;
      }
      return;
    }
    const question = QUESTIONS[state.questionId - 1];
    const value = currentDraft();
    const validation = validateSurveyAnswer(question, value);
    if (validation) {
      error(
        validation,
        validation.startsWith("Поставьте")
          ? "rating"
          : question.required
            ? "text"
            : validation === "Уточните свой ответ"
              ? "other"
              : "",
      );
      return;
    }
    saveSurveyAnswer(state, question.id, value);
    afterAnswer();
  }

  function handleChange(event) {
    const input = event.target;
    if (
      state.page === "question" &&
      state.questionId === 10 &&
      ["rating", "publishName"].includes(input.name)
    ) {
      const draft = currentDraft();
      if (input.name === "rating") draft.rating = Number(input.value);
      else draft.publishName = input.checked;
      persist();
      if (input.name === "rating") {
        updateRatingPreview(
          input.closest(".review-stars"),
          Number(input.value),
        );
        form.querySelector("#surveyError").hidden = true;
        form
          .querySelectorAll('[name="rating"]')
          .forEach((radio) => radio.removeAttribute("aria-invalid"));
      }
      return;
    }
    if (input.name !== "choice" || state.page !== "question") return;
    const question = QUESTIONS[state.questionId - 1];
    const draft = currentDraft();
    const selected = draft.choices || [];
    const next = chooseSurveyOption(question, selected, input.value);
    draft.choices = next;
    if (!next.includes("other")) draft.other = "";
    persist();
    render(false);
    form
      .querySelector(`input[value="${input.value}"]`)
      ?.focus({ preventScroll: true });
  }

  function handleInput(event) {
    const input = event.target;
    if (state.page === "intro") {
      state.manual ||= {};
      if (["lastName", "firstName"].includes(input.name))
        state.manual[input.name] = input.value;
    } else if (
      state.page === "question" &&
      ["text", "other"].includes(input.name)
    ) {
      currentDraft()[input.name] = input.value;
    }
    const errorMessage = form.querySelector("#surveyError");
    if (errorMessage) errorMessage.hidden = true;
    input.removeAttribute("aria-invalid");
    persist();
  }

  function handleClick(event) {
    if (busy) return;
    const button = event.target.closest("button");
    if (!button) return;
    if (button.hasAttribute("data-survey-skip")) {
      delete state.drafts[state.questionId];
      saveSurveyAnswer(state, state.questionId, {}, true);
      afterAnswer();
      return;
    }
    if (button.hasAttribute("data-survey-revisit")) {
      state.revisit = true;
      state.questionId = missingSurveyAnswers(state)[0];
      state.page = "question";
    } else if (button.hasAttribute("data-survey-leave-missing")) {
      for (const id of missingSurveyAnswers(state)) {
        if (!QUESTIONS[id - 1].required)
          state.answers[id] = { status: "unanswered" };
      }
      const required = missingSurveyAnswers(state)[0];
      if (required) {
        state.page = "question";
        state.questionId = required;
        state.revisit = true;
        state.editing = false;
      }
    } else if (button.hasAttribute("data-survey-edit")) {
      state.questionId = Number(button.dataset.surveyEdit);
      state.page = "question";
      state.editing = true;
    } else if (button.hasAttribute("data-survey-back")) {
      const route = surveyRoute(state.answers);
      if (state.page === "review") {
        state.page = "question";
        state.questionId = route.at(-1);
        state.editing = true;
      } else {
        const previous = route[route.indexOf(state.questionId) - 1];
        state.page = previous ? "question" : "intro";
        state.questionId = previous || 1;
      }
    } else return;
    persist();
    render();
  }

  function handleRatingOver(event) {
    const star = event.target.closest?.("[data-review-star]");
    if (star)
      updateRatingPreview(
        star.closest(".review-stars"),
        Number(star.dataset.reviewStar),
        true,
      );
  }
  function handleRatingOut(event) {
    const fieldset = event.target.closest?.(".review-stars");
    if (fieldset && !fieldset.contains(event.relatedTarget))
      updateRatingPreview(
        fieldset,
        Number(form.querySelector('[name="rating"]:checked')?.value || 0),
      );
  }

  async function start() {
    const participant = surveyParticipant(profile);
    if (participant || actor) {
      const done = await repository.getCompletion(participant?.profileId || actor);
      if (done) {
        state.page = "done";
        state.recordId = done.id;
      }
    }
    if (active) render(false);
  }
  form.noValidate = true;
  form.addEventListener("submit", handleSubmit);
  form.addEventListener("change", handleChange);
  form.addEventListener("input", handleInput);
  form.addEventListener("click", handleClick);
  form.addEventListener("pointerover", handleRatingOver);
  form.addEventListener("pointerout", handleRatingOut);

  return {
    start,
    getState: () => structuredClone(state),
    destroy() {
      active = false;
      form.removeEventListener("submit", handleSubmit);
      form.removeEventListener("change", handleChange);
      form.removeEventListener("input", handleInput);
      form.removeEventListener("click", handleClick);
      form.removeEventListener("pointerover", handleRatingOver);
      form.removeEventListener("pointerout", handleRatingOut);
    },
  };
}

export { createSurveyController };
