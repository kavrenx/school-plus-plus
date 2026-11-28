import { SURVEY_ID, SURVEY_VERSION } from "./survey-definition.js";
import { completeSurvey } from "./survey-model.js";
import { publicReviews } from "./reviews-model.js";

const KEY = "schoolpp_survey_demo_v2";
const DRAFT_PREFIX = "schoolpp_survey_demo_draft_v2:";
const EVENT = "schoolpp-survey-demo-change";
const RESET_KEY = "schoolpp_survey_demo_reset";

// Deliberately restricted to questionnaire previews; diary/Auth storage is untouched.
function resetSurveyDemoStorage(storage, revision) {
  if (!storage || storage.getItem(RESET_KEY) === revision) return false;
  const keys = Array.from({ length: storage.length }, (_, index) =>
    storage.key(index),
  );
  const owned = keys.filter(
    (key) =>
      /^schoolpp_survey_demo_v\d+$/.test(key) ||
      /^schoolpp_survey_demo_draft_v\d+:/.test(key) ||
      key === "schoolpp_survey_demo_actor",
  );
  for (const key of owned) {
    storage.removeItem(key);
    if (storage.getItem(key) !== null)
      throw new Error("Не удалось очистить данные анкеты");
  }
  const value = JSON.stringify({
    invitationEnabled: true,
    records: [],
    thanks: [],
  });
  storage.setItem(KEY, value);
  if (storage.getItem(KEY) !== value)
    throw new Error("Не удалось сбросить анкету");
  storage.setItem(RESET_KEY, revision);
  if (storage.getItem(RESET_KEY) !== revision)
    throw new Error("Не удалось подтвердить сброс анкеты");
  return true;
}

function createSurveyDemoRepository({
  storage,
  windowRef,
  isAdmin = () => false,
  seed = [],
  initialInvitationEnabled = false,
}) {
  function read() {
    const text = storage.getItem(KEY);
    if (!text)
      return {
        invitationEnabled: initialInvitationEnabled,
        records: structuredClone(seed),
        thanks: [],
      };
    const data = JSON.parse(text);
    if (!Array.isArray(data.records) || !Array.isArray(data.thanks))
      throw new Error("Не удалось прочитать тестовое хранилище");
    return data;
  }
  function write(data) {
    const text = JSON.stringify(data);
    if (storage.setItem(KEY, text) === false || storage.getItem(KEY) !== text)
      throw new Error(
        "Не удалось сохранить тестовые данные на этом устройстве",
      );
    windowRef?.dispatchEvent(new windowRef.Event(EVENT));
  }
  async function mutate(run) {
    const change = () => {
      const data = read();
      const before = JSON.stringify(data);
      const result = run(data);
      if (JSON.stringify(data) !== before) write(data);
      return result;
    };
    return windowRef?.navigator.locks
      ? windowRef.navigator.locks.request(KEY, change)
      : change();
  }
  function admin() {
    if (!isAdmin()) throw new Error("ADMIN_REQUIRED");
  }
  function completion(data, profileId) {
    if (!profileId) return null;
    return (
      data.records.find(
        (row) =>
          row.surveyId === SURVEY_ID &&
          row.version === SURVEY_VERSION &&
          row.participant.profileId === profileId,
      ) || null
    );
  }
  function reviewRows(data) {
    return data.records.map((record) => ({
      ...record,
      reviewState: {
        hidden: data.reviewModeration?.[record.id]?.hidden === true,
        deleted: data.reviewModeration?.[record.id]?.deleted === true,
      },
    }));
  }
  async function moderateReview(recordId, change) {
    admin();
    return mutate((data) => {
      admin();
      if (!data.records.some((record) => record.id === recordId))
        throw new Error("REVIEW_NOT_FOUND");
      data.reviewModeration ||= {};
      data.reviewModeration[recordId] = {
        ...data.reviewModeration[recordId],
        ...change,
      };
    });
  }
  return Object.freeze({
    listPublicReviews: async () => publicReviews(reviewRows(read())),
    setReviewHidden: (recordId, hidden) =>
      moderateReview(recordId, { hidden: hidden === true }),
    deleteReview: (recordId) => moderateReview(recordId, { deleted: true }),
    getSettings: async () => ({
      invitationEnabled: read().invitationEnabled === true,
    }),
    getCompletion: async (profileId) => {
      const row = completion(read(), profileId);
      return row ? { id: row.id, completedAt: row.completedAt } : null;
    },
    async submit(state) {
      // Only the explicit questionnaire envelope is persisted. No diary object is accepted.
      const record = completeSurvey(state, new Date().toISOString());
      return mutate((data) => {
        const existing =
          data.records.find((row) => row.id === record.id) ||
          completion(data, record.participant.profileId);
        if (existing)
          return { id: existing.id, completedAt: existing.completedAt };
        data.records.push(record);
        return { id: record.id, completedAt: record.completedAt };
      });
    },
    async claimThanks(recordId) {
      return mutate((data) => {
        if (
          !data.records.some((record) => record.id === recordId) ||
          data.thanks.includes(recordId)
        )
          return false;
        data.thanks.push(recordId);
        return true;
      });
    },
    async list() {
      admin();
      return structuredClone(reviewRows(read())).sort((a, b) =>
        b.completedAt.localeCompare(a.completedAt),
      );
    },
    async setInvitation(enabled) {
      admin();
      return mutate((data) => {
        data.invitationEnabled = enabled === true;
      });
    },
    readDraft: (actor) => {
      try {
        return JSON.parse(storage.getItem(DRAFT_PREFIX + actor));
      } catch {
        return null;
      }
    },
    saveDraft: (actor, state) => {
      if (
        storage.setItem(DRAFT_PREFIX + actor, JSON.stringify(state)) === false
      )
        throw new Error("Не удалось сохранить тестовое прохождение");
    },
    async resetParticipant(actor, profileId, recordId) {
      await mutate((data) => {
        const removed = data.records
          .filter((row) =>
            profileId
              ? row.participant.profileId === profileId
              : row.id === recordId,
          )
          .map((row) => row.id);
        data.records = data.records.filter((row) => !removed.includes(row.id));
        data.thanks = data.thanks.filter((id) => !removed.includes(id));
        for (const id of removed)
          if (data.reviewModeration) delete data.reviewModeration[id];
      });
      storage.removeItem(DRAFT_PREFIX + actor);
    },
    subscribe(listener) {
      const storageListener = (event) => {
        if (event.key === KEY || event.key === null) listener();
      };
      windowRef?.addEventListener("storage", storageListener);
      windowRef?.addEventListener(EVENT, listener);
      return () => {
        windowRef?.removeEventListener("storage", storageListener);
        windowRef?.removeEventListener(EVENT, listener);
      };
    },
  });
}

export { createSurveyDemoRepository, resetSurveyDemoStorage };
