import assert from "node:assert/strict";
import test from "node:test";
import {
  createSurveyDemoRepository,
  resetSurveyDemoStorage,
} from "../js/survey-demo-repository.js";
import { memoryStorage, surveyState } from "./helpers/survey-fixture.js";
import { completeSurvey } from "../js/survey-model.js";

test("survey preview reset removes answers and drafts once, preserves diary/Auth, enables a clean invitation", async () => {
  const storage = memoryStorage();
  storage.setItem(
    "schoolpp_survey_demo_v2",
    JSON.stringify({
      invitationEnabled: false,
      records: [{ id: "old" }],
      thanks: ["old"],
    }),
  );
  storage.setItem("schoolpp_survey_demo_draft_v2:actor", "old draft");
  storage.setItem("schoolpp_survey_demo_v1", "older answers");
  storage.setItem("schoolpp_survey_demo_actor", "guest");
  storage.setItem("schoolpp_survey_demo_theme", "dark");
  storage.setItem("fixture_auth_session", "keep");
  storage.setItem("fixture_diary_cache", "keep");
  assert.equal(resetSurveyDemoStorage(storage, "reset-1"), true);
  const repository = createSurveyDemoRepository({
    storage,
    isAdmin: () => true,
    seed: [{ id: "must-not-return" }],
  });
  assert.deepEqual(await repository.list(), []);
  assert.deepEqual(await repository.getSettings(), { invitationEnabled: true });
  assert.equal(repository.readDraft("actor"), null);
  assert.equal(storage.getItem("schoolpp_survey_demo_v1"), null);
  assert.equal(storage.getItem("schoolpp_survey_demo_actor"), null);
  assert.equal(storage.getItem("schoolpp_survey_demo_theme"), "dark");
  assert.equal(storage.getItem("fixture_auth_session"), "keep");
  assert.equal(storage.getItem("fixture_diary_cache"), "keep");
  await repository.submit(surveyState());
  await repository.setInvitation(false);
  assert.equal(resetSurveyDemoStorage(storage, "reset-1"), false);
  assert.equal((await repository.list()).length, 1);
  assert.equal((await repository.getSettings()).invitationEnabled, false);
});

test("survey repository: double submission and retries are idempotent for a profile", async () => {
  const repository = createSurveyDemoRepository({
    storage: memoryStorage(),
    isAdmin: () => true,
  });
  const first = surveyState("first");
  const results = await Promise.all([
    repository.submit(first),
    repository.submit(first),
    repository.submit(surveyState("retry")),
  ]);
  assert.deepEqual(
    results.map(({ id }) => id),
    ["first", "first", "first"],
  );
  assert.equal((await repository.list()).length, 1);
});

test("survey repository: matching names do not merge different profiles or guests", async () => {
  const repository = createSurveyDemoRepository({
    storage: memoryStorage(),
    isAdmin: () => true,
  });
  for (const [id, profileId] of [
    ["a", "person-a"],
    ["b", "person-b"],
    ["c", null],
    ["d", null],
  ]) {
    const state = surveyState(id);
    state.participant.profileId = profileId;
    state.participant.nameSource = profileId ? "profile" : "manual";
    await repository.submit(state);
  }
  assert.equal((await repository.list()).length, 4);
  assert.equal(await repository.getCompletion(null), null);
});

test("survey repository: admin operations require explicit demo authority each time", async () => {
  let admin = false;
  const repository = createSurveyDemoRepository({
    storage: memoryStorage(),
    isAdmin: () => admin,
  });
  await assert.rejects(repository.list(), /ADMIN_REQUIRED/);
  await assert.rejects(repository.setInvitation(true), /ADMIN_REQUIRED/);
  admin = true;
  await repository.setInvitation(true);
  admin = false;
  assert.deepEqual(await repository.getSettings(), { invitationEnabled: true });
  await assert.rejects(repository.list(), /ADMIN_REQUIRED/);
});

test("survey repository: thanks is claimed once and reset affects only its participant", async () => {
  const storage = memoryStorage();
  storage.setItem("real-storage-key", "untouched");
  const repository = createSurveyDemoRepository({
    storage,
    isAdmin: () => true,
  });
  await repository.submit(surveyState());
  repository.saveDraft("actor", { text: "partial" });
  assert.equal(await repository.claimThanks("fixture-answer"), true);
  assert.equal(await repository.claimThanks("fixture-answer"), false);
  await repository.resetParticipant("actor", "fixture-person");
  assert.equal(repository.readDraft("actor"), null);
  assert.equal(await repository.getCompletion("fixture-person"), null);
  assert.equal(storage.getItem("real-storage-key"), "untouched");
});

test("survey repository: failed storage is reported instead of claiming success", async () => {
  const storage = memoryStorage();
  storage.setItem = () => false;
  const repository = createSurveyDemoRepository({ storage });
  await assert.rejects(repository.submit(surveyState()), /сохранить/);
  assert.throws(() => repository.saveDraft("actor", {}), /сохранить/);
  assert.equal(await repository.getCompletion("fixture-person"), null);
});

test("new review consent version preserves old responses without treating them as current completion", async () => {
  const old = completeSurvey(surveyState("old"), "2026-11-28T10:00:00Z");
  old.version = "2026-11-28-v2";
  delete old.answers[10].rating;
  delete old.answers[10].publishName;
  const repository = createSurveyDemoRepository({
    storage: memoryStorage(),
    isAdmin: () => true,
    seed: [old],
  });
  assert.equal(await repository.getCompletion(old.participant.profileId), null);
  assert.deepEqual(await repository.listPublicReviews(), []);
  await repository.submit(surveyState("new"));
  assert.equal((await repository.list()).length, 2);
  assert.equal(
    (await repository.getCompletion(old.participant.profileId)).id,
    "new",
  );
});
