import assert from "node:assert/strict";
import test from "node:test";
import { createSurveyRepository } from "../js/survey-repository.js";
import { surveyState, memoryStorage } from "./helpers/survey-fixture.js";

test("cloud questionnaire sends only a validated envelope and refuses changed sessions", async () => {
  let userId = "fixture-user";
  const calls = [];
  const context = { actor: "fixture-person", userId, profile: null };
  let changeDuringCall = false;
  const client = {
    auth: {
      getSession: async () => ({ data: { session: { user: { id: userId } } } }),
    },
    rpc: async (name, params) => {
      calls.push({ name, params });
      if (changeDuringCall) userId = "other-user";
      return {
        data:
          name === "get_survey_context"
            ? context
            : name === "submit_schoolpp_survey"
              ? { id: "saved" }
              : null,
      };
    },
  };
  const storage = memoryStorage();
  const repository = createSurveyRepository(client, { storage });
  await repository.getContext();
  const state = surveyState();
  state.diary = { secret: "not submitted" };
  repository.saveDraft(context.actor, state);
  assert.ok(repository.readDraft(context.actor));
  assert.equal(repository.readDraft("another-actor"), null);
  await repository.submit(state);
  const request = calls.at(-1);
  assert.equal(request.params.p_identity, context.actor);
  assert.equal(JSON.stringify(request).includes("not submitted"), false);
  changeDuringCall = true;
  await assert.rejects(
    repository.getCompletion(context.actor),
    /Сеанс изменился/,
  );
  const count = calls.length;
  await assert.rejects(repository.submit(state), /Сеанс изменился/);
  assert.equal(calls.length, count);
});

test("cloud public reviews need no session; failed writes are not announced", async () => {
  let writes = 0;
  const storage = {
    ...memoryStorage(),
    setItem: () => {
      writes++;
    },
  };
  const client = {
    auth: { getSession: async () => ({ data: { session: null } }) },
    rpc: async () => ({ data: [] }),
  };
  const repository = createSurveyRepository(client, { storage });
  assert.deepEqual(await repository.listPublicReviews(), []);
  await assert.rejects(repository.deleteReview("id"), /Сеанс изменился/);
  assert.equal(writes, 0);
});
