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
    create table public.diary_snapshots(owner_id uuid,source text,payload jsonb);
    create function public.is_schoolpp_admin() returns boolean language sql stable as $$select current_setting('test.admin',true)='yes'$$;
    create function schoolpp_admin.snapshot_identity(payload jsonb) returns table(student_key text[], device text)
      language sql immutable as $$select array[payload->>'school',payload->>'student'],null::text$$;
  `);
  for (const id of ids)
    await db.query("insert into auth.users values($1)", [id]);
  for (const n of [0, 2, 3])
    await db.query(
      "insert into public.diary_snapshots values($1,'e-schools.by',$2)",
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
  await db.exec("set role anon");
  assert.deepEqual(await rpc("get_public_schoolpp_reviews"), []);
  assert.equal((await rpc("get_survey_settings")).invitationEnabled, true);
  await assert.rejects(rpc("get_survey_context"), /permission denied/);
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
      experience: "unaware",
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
  assert.equal((await rpc("get_public_schoolpp_reviews")).length, 1);
  await caller(4, true);
  let adminRows = await rpc("get_admin_schoolpp_surveys");
  const original = adminRows.find((r) => r.id === saved.id);
  assert.equal(original.participant.firstName, "Анна");
  assert.equal(original.answers[2].status, "not_asked");
  assert.equal(JSON.stringify(original).includes("discard"), false);
  await rpc("set_survey_invitation", [false]);
  assert.equal((await rpc("get_survey_settings")).invitationEnabled, false);
  await rpc("moderate_schoolpp_review", [saved.id, "hide"]);
  assert.deepEqual(await rpc("get_public_schoolpp_reviews"), []);
  await rpc("moderate_schoolpp_review", [saved.id, "show"]);
  assert.equal((await rpc("get_public_schoolpp_reviews")).length, 1);
  await rpc("moderate_schoolpp_review", [saved.id, "delete"]);
  await rpc("moderate_schoolpp_review", [saved.id, "show"]);
  assert.deepEqual(await rpc("get_public_schoolpp_reviews"), []);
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
