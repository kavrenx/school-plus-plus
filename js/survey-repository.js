import { SURVEY_VERSION } from "./survey-definition.js";
import { completeSurvey } from "./survey-model.js";

const CHANGE_KEY = "schoolpp_survey_changed";
const EVENT = "schoolpp-survey-change";

function createSurveyRepository(
  client,
  { storage, windowRef = globalThis.window, timeoutMs = 12000 } = {},
) {
  let context = null;
  async function call(name, params = {}, privateCall = false) {
    const expected = context?.userId;
    if (privateCall) {
      const auth = await client.auth.getSession();
      if (
        auth.error ||
        !auth.data?.session?.user ||
        (expected && auth.data.session.user.id !== expected)
      )
        throw new Error("Сеанс изменился. Обновите страницу.");
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      let request = client.rpc(name, params);
      if (request.abortSignal) request = request.abortSignal(controller.signal);
      const result = await request;
      if (result.error) throw result.error;
      if (privateCall && expected) {
        const auth = await client.auth.getSession();
        if (auth.error || auth.data?.session?.user?.id !== expected)
          throw new Error("Сеанс изменился. Обновите страницу.");
      }
      return result.data;
    } catch (error) {
      const reviewErrors = {
        REVIEW_CHANGED:
          "Отзыв уже изменён. Закройте окно и откройте его снова.",
        REVIEW_ACCOUNT_NOT_FOUND:
          "Профиль больше недоступен. Обновите список учеников.",
        REVIEW_INVALID_TEXT: "Напишите от 1 до 3000 символов.",
      };
      if (reviewErrors[error?.message])
        throw new Error(reviewErrors[error.message], { cause: error });
      if (error instanceof Error && error.message.startsWith("Сеанс"))
        throw error;
      throw new Error(
        "Не удалось связаться с сервером. Проверьте соединение и попробуйте снова.",
        { cause: error },
      );
    } finally {
      clearTimeout(timer);
    }
  }
  function announce() {
    storage?.setItem(CHANGE_KEY, String(Date.now()));
    windowRef?.dispatchEvent(new windowRef.Event(EVENT));
  }
  async function change(name, params) {
    const result = await call(name, params, true);
    announce();
    return result;
  }
  function draftKey(actor) {
    if (!context || actor !== context.actor)
      throw new Error("Сеанс изменился. Обновите страницу.");
    return `schoolpp_survey_draft:${SURVEY_VERSION}:${context.userId}:${actor}`;
  }
  return Object.freeze({
    async getContext() {
      const auth = await client.auth.getSession();
      if (auth.error || !auth.data?.session?.user)
        throw new Error("Обновите страницу, чтобы начать опрос.");
      const expected = auth.data.session.user.id;
      const next = await call("get_survey_context", {}, true);
      if (next.userId !== expected)
        throw new Error("Сеанс изменился. Обновите страницу.");
      context = next;
      return structuredClone(context);
    },
    getSettings: () => call("get_survey_settings"),
    async getCompletion(profileId) {
      if (!context || profileId !== context.actor)
        throw new Error("Сеанс изменился. Обновите страницу.");
      return call("get_my_survey_completion", {}, true);
    },
    async submit(state) {
      if (!context) throw new Error("Обновите страницу, чтобы начать опрос.");
      const record = completeSurvey(state, new Date().toISOString());
      return change("submit_schoolpp_survey", {
        p_record: record,
        p_identity: context.actor,
      });
    },
    claimThanks: (id) => call("claim_survey_thanks", { p_id: id }, true),
    list: () => call("get_admin_schoolpp_surveys", {}, true),
    listPublicReviews: () => call("get_public_schoolpp_reviews"),
    setInvitation: (enabled) =>
      change("set_survey_invitation", { p_enabled: enabled === true }),
    setReviewHidden: (id, hidden) =>
      change("moderate_schoolpp_review", {
        p_id: id,
        p_action: hidden ? "hide" : "show",
      }),
    deleteReview: (id) =>
      change("moderate_schoolpp_review", { p_id: id, p_action: "delete" }),
    listReviewAccounts: () => call("get_review_link_accounts", {}, true),
    editReview: (id, text, revision) =>
      change("edit_schoolpp_review", {
        p_id: id,
        p_text: text,
        p_expected_revision: revision,
      }),
    linkReview: (id, profileId, revision) =>
      change("link_schoolpp_review", {
        p_id: id,
        p_profile_key: profileId,
        p_expected_revision: revision,
      }),
    readDraft(actor) {
      try {
        return JSON.parse(storage?.getItem(draftKey(actor)) || "null");
      } catch {
        return null;
      }
    },
    saveDraft(actor, state) {
      if (storage?.setItem(draftKey(actor), JSON.stringify(state)) === false)
        throw new Error("Не удалось сохранить прохождение на этом устройстве.");
    },
    subscribe(listener) {
      if (!windowRef) return () => {};
      let timer;
      let active = true;
      function schedule() {
        windowRef.clearTimeout(timer);
        if (active && !windowRef.document.hidden)
          timer = windowRef.setTimeout(tick, 30000);
      }
      function tick() {
        if (!active) return;
        listener();
        schedule();
      }
      function visible() {
        if (!windowRef.document.hidden) tick();
        else windowRef.clearTimeout(timer);
      }
      const onStorage = (event) => {
        if (event.key === CHANGE_KEY || event.key === null) tick();
      };
      windowRef.addEventListener(EVENT, tick);
      windowRef.addEventListener("storage", onStorage);
      windowRef.addEventListener("pageshow", visible);
      windowRef.document.addEventListener("visibilitychange", visible);
      schedule();
      return () => {
        active = false;
        windowRef.clearTimeout(timer);
        windowRef.removeEventListener(EVENT, tick);
        windowRef.removeEventListener("storage", onStorage);
        windowRef.removeEventListener("pageshow", visible);
        windowRef.document.removeEventListener("visibilitychange", visible);
      };
    },
  });
}

export { createSurveyRepository };
