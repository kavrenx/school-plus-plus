import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import { createSurveyController } from "../js/survey-controller.js";
import { createSurveyDemoRepository } from "../js/survey-demo-repository.js";
import { createSurveyInvitation } from "../js/survey-invitation.js";
import { mountSurveyAdmin } from "../js/survey-admin-controller.js";
import {
  DEMO_PROFILE,
  surveyState,
  memoryStorage,
} from "./helpers/survey-fixture.js";

const flush = () => new Promise((resolve) => setImmediate(resolve));

async function fixture(t, { state, profile = DEMO_PROFILE } = {}) {
  const window = new Window({
    url: "http://localhost:5177/survey",
    settings: {
      disableCSSFileLoading: true,
      disableJavaScriptFileLoading: true,
    },
  });
  window.document.body.innerHTML =
    '<form id="survey"></form><main id="diary"></main><section id="admin"></section>';
  const storage = memoryStorage();
  const repository = createSurveyDemoRepository({
    storage,
    windowRef: window,
    isAdmin: () => true,
  });
  if (state) repository.saveDraft("actor", state);
  const form = window.document.getElementById("survey");
  const controller = createSurveyController({
    form,
    repository,
    profile,
    actor: "actor",
    diaryUrl: "/diary",
    newId: () => "new-record",
  });
  await controller.start();
  t.after(async () => {
    controller.destroy();
    await window.happyDOM.close();
  });
  const submit = () =>
    form.dispatchEvent(
      new window.Event("submit", { bubbles: true, cancelable: true }),
    );
  const input = (name, value) => {
    const element = form.elements.namedItem(name);
    element.value = value;
    element.dispatchEvent(new window.Event("input", { bubbles: true }));
  };
  const choice = (value) =>
    form.querySelector(`input[value="${value}"]`).click();
  const click = (selector) => form.querySelector(selector).click();
  return {
    window,
    storage,
    repository,
    form,
    controller,
    submit,
    input,
    choice,
    click,
  };
}

test("survey UI: a known profile uses its name without fields; selecting does not advance; back retains answer", async (t) => {
  const f = await fixture(t);
  assert.equal(f.form.elements.namedItem("firstName"), null);
  assert.match(
    f.form.querySelector(".survey-person").textContent,
    /Примерова Анна/,
  );
  f.submit();
  assert.equal(f.controller.getState().participant.nameSource, "profile");
  assert.equal(f.controller.getState().participant.profileId, DEMO_PROFILE.id);
  f.choice("never");
  assert.equal(f.controller.getState().questionId, 1);
  f.submit();
  assert.equal(f.controller.getState().questionId, 7);
  assert.ok(f.form.querySelector(".survey-information"));
  f.click("[data-survey-back]");
  assert.equal(f.form.querySelector('[value="never"]').checked, true);
});

test("survey UI: guest requires both names and can refresh with a local draft", async (t) => {
  const f = await fixture(t, { profile: { id: "technical-session" } });
  f.submit();
  assert.equal(f.controller.getState().page, "intro");
  f.input("lastName", "Тестов");
  f.input("firstName", "Илья");
  f.submit();
  assert.equal(f.controller.getState().participant.nameSource, "manual");
  f.choice("never");
  f.submit();
  const restored = createSurveyController({
    form: f.form,
    repository: f.repository,
    profile: null,
    actor: "actor",
    diaryUrl: "/diary",
  });
  f.controller.destroy();
  await restored.start();
  assert.equal(restored.getState().questionId, 7);
  assert.equal(restored.getState().participant.firstName, "Илья");
  restored.destroy();
});

for (const id of [3, 4, 7]) {
  test(`survey UI: empty Other in question ${id} blocks navigation, focuses and then clears error`, async (t) => {
    const state = surveyState("fixture", { first: "daily" });
    state.page = "question";
    state.questionId = id;
    state.answers[id] = { status: "deferred" };
    const f = await fixture(t, { state });
    f.choice("other");
    f.input("other", "   ");
    f.submit();
    assert.equal(f.controller.getState().questionId, id);
    assert.equal(f.window.document.activeElement.name, "other");
    assert.equal(f.form.querySelector("#surveyError").hidden, false);
    f.input("other", "Тестовый ответ");
    assert.equal(f.form.querySelector("#surveyError").hidden, true);
    f.submit();
    assert.equal(f.controller.getState().answers[id].other, "Тестовый ответ");
  });
}

test("survey UI: fifth answer is kept, sixth is refused and Other is removed when unchecked", async (t) => {
  const state = surveyState();
  state.page = "question";
  state.questionId = 7;
  state.answers[7] = { status: "deferred" };
  const f = await fixture(t, { state });
  for (const value of [
    "subject",
    "average",
    "goal",
    "changes",
    "devices",
    "other",
  ])
    f.choice(value);
  assert.equal(f.form.querySelectorAll("input:checked").length, 5);
  assert.equal(f.form.querySelector('[value="other"]').checked, false);
  f.choice("devices");
  f.choice("other");
  f.input("other", "Не должно сохраниться");
  f.choice("other");
  f.submit();
  assert.equal(f.controller.getState().answers[7].other, undefined);
});

test("survey UI: deferred filters are revisited first, new branches appear and final skip ends the loop", async (t) => {
  const f = await fixture(t);
  f.submit();
  for (let i = 0; i < 3; i++) f.click("[data-survey-skip]");
  assert.equal(f.controller.getState().page, "review");
  f.click("[data-survey-revisit]");
  assert.equal(f.controller.getState().questionId, 1);
  f.choice("weekly");
  f.submit();
  assert.equal(f.controller.getState().questionId, 2);
  let count = 0;
  while (f.controller.getState().page === "question" && count++ < 12)
    f.click("[data-survey-skip]");
  assert.equal(count, 7);
  assert.equal(f.controller.getState().page, "review");
  assert.equal(f.form.querySelector("[data-survey-revisit]"), null);
  assert.equal(f.form.querySelector('button[type="submit"]').disabled, false);
  f.submit();
  f.submit();
  await flush();
  assert.equal((await f.repository.list()).length, 1);
  assert.equal((await f.repository.list())[0].answers[9].reason, "missing_q8");
});

test("survey UI: review edits prune answers and newly applicable questions must be answered or skipped", async (t) => {
  const f = await fixture(t, {
    state: surveyState("fixture", { first: "daily" }),
  });
  f.click('[data-survey-edit="1"]');
  f.choice("never");
  f.submit();
  assert.equal(f.controller.getState().page, "review");
  assert.equal(f.controller.getState().answers[2], undefined);
  f.click('[data-survey-edit="1"]');
  f.choice("weekly");
  f.submit();
  assert.equal(f.form.querySelector('button[type="submit"]').disabled, true);
  f.click("[data-survey-leave-missing]");
  assert.equal(f.form.querySelector('button[type="submit"]').disabled, false);
  f.submit();
  await flush();
  assert.equal((await f.repository.list())[0].answers[2].status, "unanswered");
});

test("survey UI: storage failure keeps final review usable and does not show completion", async (t) => {
  const f = await fixture(t, { state: surveyState() });
  f.storage.setItem = () => false;
  f.submit();
  await flush();
  assert.equal(f.controller.getState().page, "review");
  assert.equal(f.form.querySelector('button[type="submit"]').disabled, false);
  assert.equal(f.form.querySelector("#surveyError").hidden, false);
});

test("survey demo: admin, invitation and submission share only local records and once-only thanks", async (t) => {
  const f = await fixture(t, { state: surveyState() });
  const root = f.window.document.getElementById("diary");
  const adminRoot = f.window.document.getElementById("admin");
  const admin = mountSurveyAdmin({ root: adminRoot, repository: f.repository });
  let invitation = createSurveyInvitation({
    root,
    repository: f.repository,
    profileId: DEMO_PROFILE.id,
    surveyUrl: "/survey",
  });
  t.after(() => {
    admin.destroy();
    invitation.destroy();
  });
  await flush();
  assert.equal(root.firstElementChild.hidden, true);
  const toggle = adminRoot.querySelector("input");
  toggle.click();
  await flush();
  assert.equal(root.firstElementChild.hidden, false);
  // Moving between sections keeps the same banner instance.
  root.append(f.window.document.createElement("article"));
  assert.equal(root.querySelector(".survey-invitation").hidden, false);
  root.querySelector("p").click();
  await invitation.refresh();
  assert.equal(root.querySelector(".survey-invitation").hidden, true);
  invitation.destroy();
  invitation = createSurveyInvitation({
    root,
    repository: f.repository,
    profileId: DEMO_PROFILE.id,
    surveyUrl: "/survey",
  });
  await flush();
  assert.equal(root.querySelector(".survey-invitation").hidden, false);
  f.submit();
  await flush();
  assert.match(
    root.querySelector(".survey-invitation").textContent,
    /Спасибо за участие/,
  );
  assert.equal(
    adminRoot.querySelector("[data-survey-total]").textContent,
    "1 завершено",
  );
  invitation.destroy();
  invitation = createSurveyInvitation({
    root,
    repository: f.repository,
    profileId: DEMO_PROFILE.id,
    surveyUrl: "/survey",
  });
  await flush();
  assert.equal(root.querySelector(".survey-invitation").hidden, true);
});

test("survey admin: matching names remain distinct and free text is escaped", async (t) => {
  const f = await fixture(t);
  const one = surveyState("one");
  one.answers[10].status = "answered";
  one.answers[10].text = '<img src=x onerror="alert(1)">';
  const two = surveyState("two", { first: "daily", experience: "heard" });
  two.participant.profileId = "another-person";
  two.answers[3] = { status: "unanswered" };
  await f.repository.submit(one);
  await f.repository.submit(two);
  const root = f.window.document.getElementById("admin");
  const admin = mountSurveyAdmin({ root, repository: f.repository });
  t.after(admin.destroy);
  await flush();
  assert.equal(root.querySelectorAll(".survey-participant").length, 2);
  root.querySelector('[data-survey-record-id="one"]').click();
  assert.equal(root.querySelector("[data-survey-record] img"), null);
  assert.match(
    root.querySelector("[data-survey-record]").textContent,
    /<img src=x/,
  );
  root.querySelector('[data-survey-record-id="two"]').click();
  assert.match(
    root.querySelector("[data-survey-record]").textContent,
    /Участник оставил вопрос без ответа/,
  );
});

test("survey invitation: a hidden tab defers thanks until visible and removes lifecycle listeners", async (t) => {
  const f = await fixture(t);
  const document = f.window.document;
  let visibility = "hidden";
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => visibility,
  });
  await f.repository.submit(surveyState());
  let claims = 0;
  const repository = {
    ...f.repository,
    claimThanks: async (...args) => {
      claims++;
      return f.repository.claimThanks(...args);
    },
  };
  const invitation = createSurveyInvitation({
    root: document.getElementById("diary"),
    repository,
    profileId: DEMO_PROFILE.id,
    surveyUrl: "/survey",
  });
  await flush();
  assert.equal(claims, 0);
  visibility = "visible";
  document.dispatchEvent(new f.window.Event("visibilitychange"));
  await flush();
  assert.equal(claims, 1);
  assert.match(
    document.querySelector(".survey-invitation").textContent,
    /Спасибо за участие/,
  );
  invitation.destroy();
  document.dispatchEvent(new f.window.Event("visibilitychange"));
  await flush();
  assert.equal(claims, 1);
});

test("survey UI: LAN preview creates an ID without secure-context randomUUID", async (t) => {
  const f = await fixture(t, { profile: null });
  f.controller.destroy();
  Object.defineProperty(f.window.crypto, "randomUUID", {
    configurable: true,
    value: undefined,
  });
  const controller = createSurveyController({
    form: f.form,
    repository: f.repository,
    profile: null,
    actor: "insecure-lan",
    diaryUrl: "/diary",
  });
  await controller.start();
  assert.match(
    controller.getState().id,
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  );
  controller.destroy();
});

test("survey UI: guest completion saves manual identity and shows thanks only once", async (t) => {
  const state = surveyState();
  state.participant.profileId = null;
  state.participant.nameSource = "manual";
  const f = await fixture(t, { state, profile: null });
  f.submit();
  await flush();
  assert.match(
    f.form.querySelector(".survey-thanks").textContent,
    /Спасибо за участие/,
  );
  assert.equal((await f.repository.list())[0].participant.nameSource, "manual");
  f.controller.destroy();
  const controller = createSurveyController({
    form: f.form,
    repository: f.repository,
    profile: null,
    actor: "actor",
    diaryUrl: "/diary",
  });
  await controller.start();
  assert.equal(f.form.querySelector(".survey-thanks"), null);
  controller.destroy();
});

test("survey review hides inapplicable questions but admin retains their routing reasons", async (t) => {
  const f = await fixture(t, {
    state: surveyState("review", { experience: "heard" }),
  });
  assert.equal(f.form.querySelectorAll(".survey-review > li").length, 3);
  assert.deepEqual(
    [...f.form.querySelectorAll("[data-survey-edit]")].map(
      (button) => button.dataset.surveyEdit,
    ),
    ["1", "7", "8"],
  );
  f.submit();
  await flush();
  const root = f.window.document.getElementById("admin");
  const admin = mountSurveyAdmin({ root, repository: f.repository });
  t.after(admin.destroy);
  await flush();
  assert.equal(root.querySelectorAll(".survey-review > li").length, 10);
  assert.match(root.textContent, /Вопрос не задавался по маршруту/);
});

test("survey invitation returns after resetting completed answers in another view, respecting admin's switch", async (t) => {
  const f = await fixture(t);
  await f.repository.setInvitation(true);
  await f.repository.submit(surveyState());
  const root = f.window.document.getElementById("diary");
  const invitation = createSurveyInvitation({
    root,
    repository: f.repository,
    profileId: DEMO_PROFILE.id,
    surveyUrl: "/survey",
  });
  t.after(invitation.destroy);
  await flush();
  root.querySelector("p").click();
  assert.equal(root.querySelector(".survey-invitation").hidden, true);
  const otherView = createSurveyDemoRepository({
    storage: f.storage,
    windowRef: f.window,
    isAdmin: () => true,
  });
  await otherView.resetParticipant("actor", DEMO_PROFILE.id);
  await flush();
  assert.equal(root.querySelector(".survey-invitation").hidden, false);
  assert.ok(root.querySelector(".survey-invitation a"));
  await otherView.setInvitation(false);
  await flush();
  assert.equal(root.querySelector(".survey-invitation").hidden, true);
});

test("survey UI: required feedback focuses errors, cannot be skipped and must contain text before completion", async (t) => {
  const state = surveyState();
  state.page = "question";
  state.questionId = 10;
  state.answers[10] = { status: "unanswered" };
  const f = await fixture(t, { state });
  assert.equal(f.form.querySelector("[data-survey-skip]"), null);
  assert.equal(f.form.elements.namedItem("text").required, true);
  f.choice("4");
  f.input("text", "   ");
  f.submit();
  assert.equal(f.controller.getState().questionId, 10);
  assert.equal(f.window.document.activeElement.name, "text");
  assert.equal(f.form.querySelector("#surveyError").hidden, false);
  f.input("text", "Нравятся итоги, не хватает поиска.");
  f.submit();
  assert.equal(f.controller.getState().page, "review");
  f.submit();
  await flush();
  assert.equal(
    (await f.repository.list())[0].answers[10].text,
    "Нравятся итоги, не хватает поиска.",
  );
});

test("survey UI: leaving other missing answers cannot bypass the required review field", async (t) => {
  const state = surveyState();
  state.answers[7] = { status: "deferred" };
  state.answers[10] = { status: "empty_optional", text: "" };
  const f = await fixture(t, { state });
  f.click("[data-survey-leave-missing]");
  assert.equal(f.controller.getState().page, "question");
  assert.equal(f.controller.getState().questionId, 10);
  assert.equal(f.controller.getState().answers[7].status, "unanswered");
  assert.equal((await f.repository.list()).length, 0);
});

test("survey admin: collapsed list, multi-selection export, select-all and permission recheck", async (t) => {
  const f = await fixture(t);
  await f.repository.submit(surveyState("one"));
  const two = surveyState("two");
  two.participant.profileId = "other-person";
  await f.repository.submit(two);
  let access = true;
  const repository = {
    ...f.repository,
    list: async () => {
      if (!access) throw new Error("ADMIN_REQUIRED");
      return f.repository.list();
    },
  };
  const files = [];
  const root = f.window.document.getElementById("admin");
  const admin = mountSurveyAdmin({
    root,
    repository,
    download: (file) => files.push(file),
  });
  t.after(admin.destroy);
  await flush();
  assert.equal(root.querySelector("details").open, false);
  root.querySelector("details").open = true;
  const format = root.querySelector("[data-survey-export-format]");
  format.value = "json";
  root.querySelector('[data-survey-select="two"]').click();
  assert.equal(
    root.querySelector("[data-survey-select-all]").indeterminate,
    true,
  );
  root.querySelector('[data-survey-export="selected"]').click();
  await flush();
  assert.deepEqual(
    JSON.parse(files[0].content).records.map((row) => row.id),
    ["two"],
  );
  root.querySelector("[data-survey-select-all]").click();
  assert.equal(root.querySelectorAll("[data-survey-select]:checked").length, 2);
  root.querySelector('[data-survey-export="all"]').click();
  await flush();
  assert.equal(JSON.parse(files[1].content).records.length, 2);
  assert.equal(root.querySelector("details").open, true);
  access = false;
  root.querySelector('[data-survey-export="all"]').click();
  await flush();
  assert.equal(files.length, 2);
  assert.match(
    root.querySelector("[data-survey-admin-status]").textContent,
    /Не удалось выгрузить/,
  );
});

test("survey admin: closing the view during export prevents a late download", async (t) => {
  const f = await fixture(t);
  await f.repository.submit(surveyState());
  let resolve,
    hold = false;
  const repository = {
    ...f.repository,
    list: () =>
      hold
        ? new Promise((done) => {
            resolve = done;
          })
        : f.repository.list(),
  };
  const files = [],
    root = f.window.document.getElementById("admin");
  const admin = mountSurveyAdmin({
    root,
    repository,
    download: (file) => files.push(file),
  });
  await flush();
  hold = true;
  root.querySelector('[data-survey-export="all"]').click();
  admin.destroy();
  resolve(await f.repository.list());
  await flush();
  assert.equal(files.length, 0);
});
