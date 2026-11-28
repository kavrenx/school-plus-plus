import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import {
  completeSurvey,
  surveyParticipant,
  saveSurveyAnswer,
} from "../js/survey-model.js";
import { publicReviews, selectReviews } from "../js/reviews-model.js";
import {
  mountReviewAdmin,
  mountPublicReviews,
} from "../js/reviews-controller.js";
import { createSurveyDemoRepository } from "../js/survey-demo-repository.js";
import {
  DEMO_PROFILE,
  surveyState,
  memoryStorage,
} from "./helpers/survey-fixture.js";

const flush = () => new Promise((resolve) => setImmediate(resolve));
function record(id, rating, publishName = true) {
  const state = surveyState(id);
  state.participant.profileId = id;
  state.answers[10].rating = rating;
  state.answers[10].publishName = publishName;
  return completeSurvey(
    state,
    `2026-11-${id === "one" ? "26" : "28"}T10:00:00Z`,
  );
}

test("review ratings require 1–5 and explicit public projection removes private names and all survey answers", () => {
  for (const rating of [0, 6, -1, 2.5, "5", null]) {
    const state = surveyState();
    assert.throws(
      () => saveSurveyAnswer(state, 10, { text: "Отзыв", rating }),
      /звёзд/,
    );
  }
  const one = record("one", 5, false),
    two = record("two", 2);
  const old = record("old", 4);
  delete old.answers[10].rating;
  const rows = publicReviews([one, two, old]);
  assert.equal(rows.length, 2);
  assert.deepEqual(Object.keys(rows[0]).sort(), [
    "author",
    "completedAt",
    "rating",
    "text",
  ]);
  assert.equal(rows[0].author, "Аноним");
  assert.equal(JSON.stringify(rows[0]).includes(DEMO_PROFILE.lastName), false);
  assert.equal(JSON.stringify(rows[0]).includes("profileId"), false);
  assert.equal(
    rows[1].author,
    `${DEMO_PROFILE.lastName} ${DEMO_PROFILE.firstName}`,
  );
  assert.equal(one.participant.lastName, DEMO_PROFILE.lastName);
});

test("manual name validation preserves linked student identity", () => {
  assert.equal(
    surveyParticipant(DEMO_PROFILE, { lastName: "", firstName: "" }),
    null,
  );
  const person = surveyParticipant(DEMO_PROFILE, {
    lastName: "Тестова",
    firstName: "Алёна",
  });
  assert.equal(person.profileId, DEMO_PROFILE.id);
  assert.equal(person.nameSource, "manual");
  assert.equal(person.firstName, "Алёна");
});

test("review moderation is admin-only, survives reload and leaves the research answer intact", async () => {
  const storage = memoryStorage();
  let allowed = true;
  const repository = createSurveyDemoRepository({
    storage,
    isAdmin: () => allowed,
  });
  await repository.submit(surveyState("review"));
  assert.equal((await repository.listPublicReviews()).length, 1);
  allowed = false;
  await assert.rejects(
    repository.setReviewHidden("review", true),
    /ADMIN_REQUIRED/,
  );
  await assert.rejects(repository.deleteReview("review"), /ADMIN_REQUIRED/);
  allowed = true;
  await repository.setReviewHidden("review", true);
  assert.deepEqual(await repository.listPublicReviews(), []);
  assert.equal((await repository.list())[0].reviewState.hidden, true);
  const reload = createSurveyDemoRepository({ storage, isAdmin: () => true });
  assert.deepEqual(await reload.listPublicReviews(), []);
  await reload.setReviewHidden("review", false);
  assert.equal((await reload.listPublicReviews()).length, 1);
  await reload.deleteReview("review");
  const saved = (await reload.list())[0];
  assert.equal(saved.answers[10].status, "answered");
  assert.equal(saved.answers[10].text, surveyState().answers[10].text);
  assert.equal(
    (await reload.getCompletion(saved.participant.profileId)).id,
    "review",
  );
  assert.deepEqual(selectReviews(await reload.list()), []);
  await reload.setReviewHidden("review", false);
  assert.deepEqual(await reload.listPublicReviews(), []);
  await assert.rejects(reload.deleteReview("unknown"), /REVIEW_NOT_FOUND/);
});

test("admin review controls show anonymous marker, hide/show synchronizes the public list and deletion can be cancelled", async (t) => {
  const window = new Window();
  window.document.body.innerHTML =
    '<section id="admin"></section><section id="public"></section>';
  const state = surveyState("review");
  state.answers[10].publishName = false;
  const repository = createSurveyDemoRepository({
    storage: memoryStorage(),
    windowRef: window,
    isAdmin: () => true,
  });
  await repository.submit(state);
  let confirm = false;
  const root = window.document.getElementById("admin"),
    publicRoot = window.document.getElementById("public");
  const admin = mountReviewAdmin({
    root,
    repository,
    confirmDelete: () => confirm,
  });
  const publicView = mountPublicReviews({ root: publicRoot, repository });
  t.after(async () => {
    admin.destroy();
    publicView.destroy();
    await window.happyDOM.close();
  });
  await flush();
  assert.equal(
    root.querySelector("h3 .review-author-anonymous").textContent,
    "(аноним)",
  );
  assert.equal(
    root
      .querySelector('[data-review-action="hide"] school-icon')
      .getAttribute("name"),
    "eye-outline",
  );
  // A search field emits change on blur before the pressed button receives click.
  const hideButton = root.querySelector('[data-review-action="hide"]');
  root
    .querySelector("[data-review-search]")
    .dispatchEvent(new window.Event("change", { bubbles: true }));
  assert.equal(root.querySelector('[data-review-action="hide"]'), hideButton);
  root.querySelector('[data-review-action="hide"]').click();
  await flush();
  assert.equal(publicRoot.querySelectorAll(".review-card").length, 0);
  assert.equal(root.querySelectorAll(".review-card").length, 1);
  assert.equal(
    root
      .querySelector('[data-review-action="show"] school-icon')
      .getAttribute("name"),
    "eye-off-outline",
  );
  const visibility = root.querySelector("[data-review-visibility]");
  visibility.value = "visible";
  visibility.dispatchEvent(new window.Event("change", { bubbles: true }));
  assert.equal(root.querySelectorAll(".review-card").length, 0);
  visibility.value = "hidden";
  visibility.dispatchEvent(new window.Event("change", { bubbles: true }));
  assert.equal(root.querySelectorAll(".review-card").length, 1);
  visibility.value = "all";
  visibility.dispatchEvent(new window.Event("change", { bubbles: true }));
  root.querySelector('[data-review-action="show"]').click();
  await flush();
  assert.equal(publicRoot.querySelectorAll(".review-card").length, 1);
  root.querySelector('[data-review-action="delete"]').click();
  await flush();
  assert.equal(root.querySelectorAll(".review-card").length, 1);
  confirm = true;
  root.querySelector('[data-review-action="delete"]').click();
  await flush();
  assert.equal(root.querySelectorAll(".review-card").length, 0);
  assert.equal(publicRoot.querySelectorAll(".review-card").length, 0);
});

test("failed moderation keeps the review and reports an error", async (t) => {
  const window = new Window();
  window.document.body.innerHTML = '<section id="admin"></section>';
  const storage = memoryStorage();
  const repository = createSurveyDemoRepository({
    storage,
    windowRef: window,
    isAdmin: () => true,
  });
  await repository.submit(surveyState("review"));
  const root = window.document.getElementById("admin");
  const admin = mountReviewAdmin({ root, repository });
  t.after(async () => {
    admin.destroy();
    await window.happyDOM.close();
  });
  await flush();
  storage.setItem = () => false;
  root.querySelector('[data-review-action="hide"]').click();
  await flush();
  assert.equal((await repository.listPublicReviews()).length, 1);
  assert.equal(root.querySelector("[data-review-error]").hidden, false);
  assert.equal(
    root.querySelector('[data-review-action="hide"]').disabled,
    false,
  );
});

test("admin reviews search both private names and feedback, filter ratings and sort without mutating records", () => {
  const one = record("one", 5, false),
    two = record("two", 2);
  one.answers[10].text = "Нравится расписание";
  two.participant.lastName = "Другова";
  const rows = [one, two];
  assert.deepEqual(
    selectReviews(rows, { query: "ПРИМЕРОВА" }).map((r) => r.id),
    ["one"],
  );
  assert.deepEqual(
    selectReviews(rows, { query: "расписание" }).map((r) => r.id),
    ["one"],
  );
  assert.deepEqual(
    selectReviews(rows, { rating: "2" }).map((r) => r.id),
    ["two"],
  );
  assert.deepEqual(
    selectReviews(rows, { sort: "highest" }).map((r) => r.id),
    ["one", "two"],
  );
  assert.deepEqual(
    selectReviews(rows, { sort: "newest" }).map((r) => r.id),
    ["two", "one"],
  );
  assert.deepEqual(
    rows.map((r) => r.id),
    ["one", "two"],
  );
  two.reviewState = { hidden: true };
  assert.deepEqual(
    selectReviews(rows, { visibility: "visible" }).map((r) => r.id),
    ["one"],
  );
  assert.deepEqual(
    selectReviews(rows, { visibility: "hidden" }).map((r) => r.id),
    ["two"],
  );
  assert.equal(selectReviews(rows, { visibility: "all" }).length, 2);
});

test("public review repository exposes only publication fields while admin access remains checked", async () => {
  const repository = createSurveyDemoRepository({ storage: memoryStorage() });
  const state = surveyState();
  state.answers[10].publishName = false;
  await repository.submit(state);
  assert.equal((await repository.listPublicReviews())[0].author, "Аноним");
  await assert.rejects(repository.list(), /ADMIN_REQUIRED/);
});

test("review edits and account assignment preserve original answers and anonymity; replacement updates completion and thanks once", async () => {
  const storage = memoryStorage();
  const accounts = [
    { id: "fixture-person", name: "Примерова Анна" },
    { id: "another-pupil", name: "Примеров Артём" },
  ];
  let allowed = true;
  const repository = createSurveyDemoRepository({
    storage,
    accounts,
    isAdmin: () => allowed,
  });
  const own = surveyState("own"),
    guest = surveyState("guest");
  guest.participant = {
    profileId: null,
    nameSource: "manual",
    lastName: "Гостева",
    firstName: "Ирина",
  };
  guest.answers[10].text = "Первоначальный отзыв";
  guest.answers[10].publishName = false;
  await repository.submit(own);
  await repository.submit(guest);
  await repository.claimThanks("own");
  await repository.claimThanks("guest");
  await repository.editReview("guest", "Исправленный отзыв", 0);
  await assert.rejects(
    repository.editReview("guest", "Устаревшая вкладка", 0),
    /уже изменён/,
  );
  await repository.linkReview("guest", "fixture-person", 1);
  assert.deepEqual(await repository.listPublicReviews(), [
    {
      text: "Исправленный отзыв",
      rating: 4,
      author: "Аноним",
      completedAt: (await repository.list()).find((r) => r.id === "guest")
        .completedAt,
    },
  ]);
  assert.equal((await repository.getCompletion("fixture-person")).id, "guest");
  assert.equal(await repository.claimThanks("guest", "fixture-person"), false);
  const saved = (await repository.list()).find((r) => r.id === "guest");
  assert.equal(saved.answers[10].text, "Первоначальный отзыв");
  assert.equal(saved.participant.profileId, null);
  assert.equal(
    (await repository.list()).find((r) => r.id === "own").reviewState.replaced,
    true,
  );
  await repository.setReviewHidden("guest", true);
  assert.deepEqual(await repository.listPublicReviews(), []); // Hiding the replacement must not expose the old review.
  await repository.setReviewHidden("guest", false);
  await repository.linkReview("guest", null, 4);
  assert.equal((await repository.getCompletion("fixture-person")).id, "own");
  await repository.linkReview("guest", "another-pupil", 5);
  assert.equal((await repository.getCompletion("another-pupil")).id, "guest");
  assert.equal(await repository.claimThanks("guest", "another-pupil"), true);
  assert.equal(await repository.claimThanks("guest", "another-pupil"), false);
  assert.equal(
    (await repository.listPublicReviews()).find(
      (r) => r.text === "Исправленный отзыв",
    ).author,
    "Аноним",
  );
  allowed = false;
  await assert.rejects(
    repository.editReview("guest", "Текст", 6),
    /ADMIN_REQUIRED/,
  );
  await assert.rejects(
    repository.linkReview("guest", null, 6),
    /ADMIN_REQUIRED/,
  );
  await assert.rejects(repository.listReviewAccounts(), /ADMIN_REQUIRED/);
});

test("review editor keeps a conflicting draft, releases the scroll lock and supports guest assignment and detach", async (t) => {
  const window = new Window();
  window.document.body.innerHTML = '<section id="admin"></section>';
  const root = window.document.getElementById("admin");
  const state = surveyState("guest");
  state.participant.profileId = null;
  state.participant.nameSource = "manual";
  const repository = createSurveyDemoRepository({
    storage: memoryStorage(),
    windowRef: window,
    isAdmin: () => true,
    accounts: [
      { id: "linked-pupil", name: "Примеров Артём", className: "8 Б" },
    ],
  });
  await repository.submit(state);
  const controller = mountReviewAdmin({
    root,
    repository,
    confirmUnlink: () => true,
  });
  t.after(async () => {
    controller.destroy();
    await window.happyDOM.close();
  });
  await flush();
  assert.match(root.querySelector(".review-card footer").textContent, /Гость/);
  root.querySelector('[data-review-action="edit"]').click();
  assert.ok(root.querySelector("dialog").open);
  root.querySelector("textarea").value = "Мой черновик";
  await repository.setReviewHidden("guest", true);
  await flush();
  root
    .querySelector("dialog form")
    .dispatchEvent(
      new window.Event("submit", { cancelable: true, bubbles: true }),
    );
  await flush();
  assert.equal(root.querySelector("textarea").value, "Мой черновик");
  assert.match(
    root.querySelector("[data-review-editor-error]").textContent,
    /уже изменён/,
  );
  root.querySelector("[data-review-cancel]").click();
  assert.equal(window.document.body.classList.contains("modal-open"), false);
  root.querySelector('[data-review-action="link"]').click();
  await flush();
  root.querySelector('[name="reviewAccount"]').click();
  root
    .querySelector("dialog form")
    .dispatchEvent(
      new window.Event("submit", { cancelable: true, bubbles: true }),
    );
  await flush();
  assert.equal(root.querySelector("dialog"), null);
  assert.match(
    root.querySelector(".review-card footer").textContent,
    /Зарегистрирован/,
  );
  assert.ok(root.querySelector('[data-review-action="unlink"]'));
  root.querySelector('[data-review-action="unlink"]').click();
  await flush();
  assert.match(root.querySelector(".review-card footer").textContent, /Гость/);
});

test("closing the admin during review saving prevents late UI changes", async (t) => {
  const window = new Window();
  window.document.body.innerHTML = '<section id="admin"></section>';
  const root = window.document.getElementById("admin");
  const repository = createSurveyDemoRepository({
    storage: memoryStorage(),
    isAdmin: () => true,
  });
  await repository.submit(surveyState("one"));
  let finish;
  const controller = mountReviewAdmin({
    root,
    repository: {
      ...repository,
      editReview: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    },
  });
  t.after(() => window.happyDOM.close());
  await flush();
  root.querySelector('[data-review-action="edit"]').click();
  root
    .querySelector("dialog form")
    .dispatchEvent(
      new window.Event("submit", { cancelable: true, bubbles: true }),
    );
  controller.destroy();
  finish();
  await flush();
  assert.equal(root.querySelector("dialog"), null);
  assert.equal(window.document.body.classList.contains("modal-open"), false);
});

test("review screens escape text, keep admin list folded and update search without losing controls", async (t) => {
  const window = new Window();
  t.after(() => window.happyDOM.close());
  window.document.body.innerHTML =
    '<section id="admin"></section><main id="public"></main>';
  const one = record("one", 3, false),
    two = record("two", 5);
  one.answers[10].text = '<img src=x onerror="alert(1)">';
  const repository = createSurveyDemoRepository({
    storage: memoryStorage(),
    isAdmin: () => true,
    seed: [one, two],
  });
  const admin = mountReviewAdmin({
    root: window.document.getElementById("admin"),
    repository,
  });
  const publicView = mountPublicReviews({
    root: window.document.getElementById("public"),
    repository,
  });
  t.after(() => {
    admin.destroy();
    publicView.destroy();
  });
  await flush();
  const root = window.document.getElementById("admin");
  assert.equal(root.querySelector("details").open, false);
  assert.equal(window.document.querySelector("img"), null);
  const query = root.querySelector("input");
  query.value = "<img";
  query.dispatchEvent(new window.Event("input", { bubbles: true }));
  assert.equal(root.querySelectorAll(".review-card").length, 1);
  assert.equal(root.querySelector("input"), query);
  assert.match(window.document.getElementById("public").textContent, /Аноним/);
});
