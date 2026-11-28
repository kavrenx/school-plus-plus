import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { completeSurvey } from "../js/survey-model.js";
import { surveyState } from "./helpers/survey-fixture.js";

test("survey PostgreSQL: identity, linked devices, validation, idempotency, private answers and review moderation", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  const ids = [1, 2, 3, 4, 5].map(
    (n) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`,
  );
  const caller = async (n, admin = false) => {
    await db.exec("reset role");
    await db.query(
      "select set_config('request.jwt.claim.sub',$1,false),set_config('test.admin',$2,false)",
      [ids[n], admin ? "yes" : "no"],
    );
    await db.exec("set role authenticated");
  };
  const rpc = async (name, params = []) =>
    (
      await db.query(
        `select public.${name}(${params.map((_, i) => `$${i + 1}`).join(",")}) as value`,
        params,
      )
    ).rows[0].value;
  await db.exec(`create role anon; create role authenticated; create schema auth; create schema schoolpp_admin;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth to anon,authenticated;
    create table public.diary_device_links(owner_id uuid,member_id uuid,revoked_at timestamptz);
    create table public.diary_snapshots(owner_id uuid,source text,payload jsonb,updated_at timestamptz default now());
    create function public.is_schoolpp_admin() returns boolean language sql stable as $$select current_setting('test.admin',true)='yes'$$;
    create function schoolpp_admin.snapshot_identity(payload jsonb) returns table(student_key text[], device text)
      language sql immutable as $$select array[payload->>'school',payload->>'student'],null::text$$;
  `);
  for (const id of ids)
    await db.query("insert into auth.users values($1)", [id]);
  for (const n of [0, 2, 3])
    await db.query(
      "insert into public.diary_snapshots(owner_id,source,payload) values($1,'e-schools.by',$2)",
      [
        ids[n],
        {
          school: n === 3 ? "other-school" : "fixture-school",
          student: "fixture-student",
          profile: { label: "Примерова Анна Текущие" },
        },
      ],
    );
  await db.query("insert into public.diary_device_links values($1,$2,null)", [
    ids[0],
    ids[1],
  ]);
  await db.exec(
    readFileSync(
      new URL(
        "../supabase/migrations/20261128201814_survey_and_reviews.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  await db.query(
    "insert into schoolpp_surveys.responses(id,version,identity_key,submitted_by,participant,answers,thanks_claimed) values('80000000-0000-0000-0000-000000000001','2026-11-28-v3','fixture-legacy',$1,'{}','{}',true)",
    [ids[0]],
  );
  await db.exec(
    readFileSync(
      new URL(
        "../supabase/migrations/20261128212209_review_editing_and_account_links.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  assert.equal(
    (
      await db.query(
        "select exists(select 1 from schoolpp_surveys.thanks where identity_key='fixture-legacy') as preserved",
      )
    ).rows[0].preserved,
    true,
  );
  await db.exec(
    "delete from schoolpp_surveys.responses where identity_key='fixture-legacy'",
  );
  await db.exec("set role anon");
  assert.deepEqual(await rpc("get_public_schoolpp_reviews"), []);
  assert.equal((await rpc("get_survey_settings")).invitationEnabled, true);
  await assert.rejects(rpc("get_survey_context"), /permission denied/);
  await assert.rejects(rpc("get_review_link_accounts"), /permission denied/);
  await assert.rejects(
    rpc("edit_schoolpp_review", [ids[0], "Отзыв", 0]),
    /permission denied/,
  );
  await assert.rejects(
    db.query("select * from schoolpp_surveys.responses"),
    /permission denied/,
  );
  await caller(0);
  const who = await rpc("get_survey_context");
  assert.equal(who.profile.firstName, "Анна");
  assert.equal(who.profile.lastName, "Примерова");
  const state = surveyState("10000000-0000-0000-0000-000000000001");
  const record = completeSurvey(state, "2000-01-01");
  record.participant.firstName = "Подмена";
  record.secret = "must be discarded";
  record.answers[10].publishName = false;
  record.answers[10].secret = "discard";
  await assert.rejects(
    rpc("submit_schoolpp_survey", [record, "forged-actor"]),
    /SURVEY_IDENTITY_CHANGED/,
  );
  for (const rating of [0, 6, 2.5, null]) {
    const broken = structuredClone(record);
    broken.answers[10].rating = rating;
    await assert.rejects(
      rpc("submit_schoolpp_survey", [broken, who.actor]),
      /SURVEY_INVALID_REVIEW/,
    );
  }
  const missing = structuredClone(record);
  missing.answers[10] = { status: "unanswered" };
  await assert.rejects(
    rpc("submit_schoolpp_survey", [missing, who.actor]),
    /SURVEY_INVALID_ANSWERS/,
  );
  const badChoices = structuredClone(record);
  badChoices.answers[7].choices = ["average", "average"];
  await assert.rejects(
    rpc("submit_schoolpp_survey", [badChoices, who.actor]),
    /SURVEY_INVALID_CHOICES/,
  );
  const invalidBranch = structuredClone(record);
  invalidBranch.answers[2] = { status: "answered", choices: ["invalid"] };
  const saved = await rpc("submit_schoolpp_survey", [invalidBranch, who.actor]);
  assert.notEqual(saved.completedAt, "2000-01-01");
  assert.deepEqual(
    await rpc("submit_schoolpp_survey", [record, who.actor]),
    saved,
  );
  assert.equal(await rpc("claim_survey_thanks", [saved.id]), true);
  assert.equal(await rpc("claim_survey_thanks", [saved.id]), false);
  await assert.rejects(rpc("get_admin_schoolpp_surveys"), /ADMIN_REQUIRED/);
  await assert.rejects(
    rpc("moderate_schoolpp_review", [saved.id, "delete"]),
    /ADMIN_REQUIRED/,
  );
  const visible = await rpc("get_public_schoolpp_reviews");
  assert.deepEqual(Object.keys(visible[0]).sort(), [
    "author",
    "completedAt",
    "rating",
    "text",
  ]);
  assert.equal(visible[0].author, "Аноним");
  await caller(1); // approved linked device
  assert.equal((await rpc("get_survey_context")).actor, who.actor);
  assert.deepEqual(await rpc("get_my_survey_completion"), saved);
  assert.equal(await rpc("claim_survey_thanks", [saved.id]), false);
  await caller(2); // independently synced, same source school/student
  assert.equal((await rpc("get_survey_context")).actor, who.actor);
  assert.deepEqual(await rpc("get_my_survey_completion"), saved);
  await caller(3); // same name/student number, different school
  assert.notEqual((await rpc("get_survey_context")).actor, who.actor);
  assert.equal(await rpc("get_my_survey_completion"), null);
  assert.equal(await rpc("claim_survey_thanks", [saved.id]), false);
  await caller(4); // guest
  const guest = await rpc("get_survey_context");
  assert.equal(guest.profile, null);
  const guestRecord = completeSurvey(
    surveyState("10000000-0000-0000-0000-000000000002", {
      experience: "regular",
    }),
    "2000-01-01",
  );
  guestRecord.participant.firstName = "";
  await assert.rejects(
    rpc("submit_schoolpp_survey", [guestRecord, guest.actor]),
    /SURVEY_INVALID_NAME/,
  );
  guestRecord.participant.firstName = "Илья";
  await rpc("submit_schoolpp_survey", [guestRecord, guest.actor]);
  assert.equal((await rpc("get_public_schoolpp_reviews")).length, 2);
  await assert.rejects(rpc("get_review_link_accounts"), /ADMIN_REQUIRED/);
  await assert.rejects(
    rpc("edit_schoolpp_review", [guestRecord.id, "Отзыв", 0]),
    /ADMIN_REQUIRED/,
  );
  await assert.rejects(
    rpc("link_schoolpp_review", [guestRecord.id, who.actor, 0]),
    /ADMIN_REQUIRED/,
  );
  await caller(4, true);
  const accounts = await rpc("get_review_link_accounts");
  assert.equal(accounts.length, 2); // Two independent owners of one pupil are grouped.
  assert.ok(accounts.some((account) => account.id === who.actor));
  await assert.rejects(
    rpc("edit_schoolpp_review", [guestRecord.id, " ", 0]),
    /REVIEW_INVALID_TEXT/,
  );
  await assert.rejects(
    rpc("edit_schoolpp_review", [guestRecord.id, "a".repeat(3001), 0]),
    /REVIEW_INVALID_TEXT/,
  );
  await rpc("edit_schoolpp_review", [
    guestRecord.id,
    "Исправленный синтетический отзыв",
    0,
  ]);
  await assert.rejects(
    rpc("edit_schoolpp_review", [guestRecord.id, "Старая вкладка", 0]),
    /REVIEW_CHANGED/,
  );
  await assert.rejects(
    rpc("link_schoolpp_review", [guestRecord.id, "missing-account", 1]),
    /REVIEW_ACCOUNT_NOT_FOUND/,
  );
  await rpc("link_schoolpp_review", [guestRecord.id, who.actor, 1]);
  let edited = (await rpc("get_admin_schoolpp_surveys")).find(
    (row) => row.id === guestRecord.id,
  );
  assert.equal(edited.participant.profileId, null);
  assert.equal(edited.participant.firstName, "Илья");
  assert.equal(edited.answers[10].text, guestRecord.answers[10].text);
  assert.equal(edited.reviewState.linkedProfile.name, "Примерова Анна");
  const publicEdited = (await rpc("get_public_schoolpp_reviews")).find(
    (row) => row.text === "Исправленный синтетический отзыв",
  );
  assert.equal(publicEdited.author, "Примерова Анна");
  assert.deepEqual(Object.keys(publicEdited).sort(), [
    "author",
    "completedAt",
    "rating",
    "text",
  ]);
  assert.equal((await rpc("get_public_schoolpp_reviews")).length, 1);
  assert.equal(
    (await rpc("get_admin_schoolpp_surveys")).find((row) => row.id === saved.id)
      .reviewState.replaced,
    true,
  );
  await caller(0);
  assert.equal((await rpc("get_my_survey_completion")).id, guestRecord.id);
  assert.equal(await rpc("claim_survey_thanks", [guestRecord.id]), false); // This pupil already received thanks for their own response.
  const staleOwnSubmission = structuredClone(record);
  staleOwnSubmission.id = "10000000-0000-0000-0000-000000000003";
  assert.equal(
    (await rpc("submit_schoolpp_survey", [staleOwnSubmission, who.actor])).id,
    guestRecord.id,
  );
  await caller(4, true);
  await assert.rejects(
    rpc("edit_schoolpp_review", [saved.id, "Старая вкладка", 0]),
    /REVIEW_CHANGED/,
  );
  await assert.rejects(
    rpc("link_schoolpp_review", [saved.id, null, 0]),
    /REVIEW_CHANGED/,
  ); // Natural source ownership is immutable.
  await rpc("link_schoolpp_review", [guestRecord.id, null, 2]);
  edited = (await rpc("get_admin_schoolpp_surveys")).find(
    (row) => row.id === guestRecord.id,
  );
  assert.equal(edited.reviewState.linkedProfile, null);
  assert.equal(edited.reviewState.revision, 3);
  assert.equal(
    (await rpc("get_admin_schoolpp_surveys")).find((row) => row.id === saved.id)
      .reviewState.replaced,
    false,
  );
  assert.equal(await rpc("claim_survey_thanks", [guestRecord.id]), true); // A guest's thanks do not consume the registered recipient's message.
  const otherAccount = accounts.find((account) => account.id !== who.actor);
  await rpc("link_schoolpp_review", [guestRecord.id, otherAccount.id, 3]);
  await caller(3);
  assert.equal((await rpc("get_my_survey_completion")).id, guestRecord.id);
  assert.equal(await rpc("claim_survey_thanks", [guestRecord.id]), true);
  assert.equal(await rpc("claim_survey_thanks", [guestRecord.id]), false);
  await caller(1);
  assert.equal(await rpc("claim_survey_thanks", [guestRecord.id]), false);
  await caller(4, true);
  await rpc("link_schoolpp_review", [guestRecord.id, null, 4]);
  await caller(3);
  assert.equal(await rpc("get_my_survey_completion"), null);
  await db.exec("begin");
  const afterUnlink = structuredClone(record);
  afterUnlink.id = "10000000-0000-0000-0000-000000000003";
  const ownAfterUnlink = await rpc("submit_schoolpp_survey", [
    afterUnlink,
    otherAccount.id,
  ]);
  assert.equal(ownAfterUnlink.id, afterUnlink.id);
  assert.equal(await rpc("claim_survey_thanks", [ownAfterUnlink.id]), false);
  await db.exec("rollback");
  await caller(4, true);
  let adminRows = await rpc("get_admin_schoolpp_surveys");
  const original = adminRows.find((r) => r.id === saved.id);
  assert.equal(original.participant.firstName, "Анна");
  assert.equal(original.answers[2].status, "not_asked");
  assert.equal(JSON.stringify(original).includes("discard"), false);
  await rpc("set_survey_invitation", [false]);
  assert.equal((await rpc("get_survey_settings")).invitationEnabled, false);
  await rpc("moderate_schoolpp_review", [saved.id, "hide"]);
  assert.equal((await rpc("get_public_schoolpp_reviews")).length, 1);
  await rpc("moderate_schoolpp_review", [saved.id, "show"]);
  assert.equal((await rpc("get_public_schoolpp_reviews")).length, 2);
  await rpc("moderate_schoolpp_review", [saved.id, "delete"]);
  await rpc("moderate_schoolpp_review", [saved.id, "show"]);
  assert.equal((await rpc("get_public_schoolpp_reviews")).length, 1);
  await assert.rejects(
    rpc("edit_schoolpp_review", [saved.id, "Deleted", 4]),
    /REVIEW_CHANGED/,
  );
  adminRows = await rpc("get_admin_schoolpp_surveys");
  assert.equal(
    adminRows.find((r) => r.id === saved.id).answers[10].text,
    record.answers[10].text,
  );
  assert.equal(adminRows.length, 2);
  await db.exec("reset role");
  await db.query(
    "update public.diary_device_links set revoked_at=now() where member_id=$1",
    [ids[1]],
  );
  await caller(1);
  assert.notEqual((await rpc("get_survey_context")).actor, who.actor);
  assert.equal(await rpc("get_my_survey_completion"), null);
});
