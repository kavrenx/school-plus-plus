import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("admin groups snapshots by source pupil and keeps the last sync per device", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  const phone = "00000000-0000-4000-8000-000000000101";
  const pc = "00000000-0000-4000-8000-000000000102";
  const namesake = "00000000-0000-4000-8000-000000000103";
  const unknown = "00000000-0000-4000-8000-000000000104";
  const admin = "00000000-0000-4000-8000-000000000105";
  const list = async () =>
    (
      await db.query(
        "select public.get_admin_registered_students() as students",
      )
    ).rows[0].students;
  const signIn = async (id) => {
    await db.exec("reset role");
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [
      id,
    ]);
    await db.exec("set role authenticated");
  };
  const diaryPath = "/api/v1/education/diary/schools/test-school";
  function snapshot(pupil, device, name = "Примеров Алексей") {
    const page = {
      kind: "diary",
      studentIdentity: { name, classTitle: "8 Б" },
    };
    const url =
      device === "desktop"
        ? `${diaryPath}/students/${pupil}/classes`
        : `${diaryPath}/classes/test-class/students/${pupil}/lessons?week_activity_uuid=test`;
    return {
      pages: {
        sample:
          device === "desktop"
            ? {
                ...page,
                route: "/lessons",
                url: "https://diary.e-schools.by/lessons",
              }
            : page,
      },
      network: pupil ? { sample: { url, status: 200 } } : {},
      ...(device === "mobile" ? { import: { transport: "userscript" } } : {}),
    };
  }
  const save = async (owner, payload) => {
    await signIn(owner);
    return (
      await db.query(
        `insert into public.diary_snapshots (owner_id, source, payload)
      values ($1, 'e-schools.by', $2)
      on conflict (owner_id, source) do update set payload = excluded.payload
      returning updated_at`,
        [owner, payload],
      )
    ).rows[0].updated_at;
  };
  const run = (name) =>
    db.exec(
      readFileSync(
        new URL(`../supabase/migrations/${name}.sql`, import.meta.url),
        "utf8",
      ),
    );

  await db.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    create table auth.users(id uuid primary key, email text);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    grant usage on schema public, auth to anon, authenticated;
    create publication supabase_realtime;
  `);
  await run("202609150001_personal_diary");
  await run("202609200001_support_chat");
  await run("202609250001_diary_requests");
  await run("202609250002_admin_dashboard");
  await run("202610020001_admin_registered_students");
  for (const id of [phone, pc, namesake, unknown, admin])
    await db.query("insert into auth.users(id) values($1)", [id]);
  await db.query(
    "insert into public.support_agents(user_id, can_view_admin) values ($1, true)",
    [admin],
  );

  const mobileAt = await save(
    phone,
    snapshot("test-pupil", "mobile", "Алексей Примеров"),
  );
  const desktopAt = await save(
    pc,
    snapshot("test-pupil", "desktop", "Примеров Алексей Текущие"),
  );
  await save(
    namesake,
    snapshot("test-namesake", "mobile", "Примеров Алексей Текущие"),
  );
  await save(unknown, snapshot(null, "unknown", "Примеров Алексей Текущие"));
  await db.exec("reset role");
  await run("202611150001_admin_student_devices");

  await signIn(phone);
  await assert.rejects(list, /ADMIN_REQUIRED/);
  await assert.rejects(
    () => db.query("select * from schoolpp_admin.student_syncs"),
    /permission denied/,
  );

  await signIn(admin);
  const initial = await list();
  assert.equal(initial.length, 3);
  const combined = initial.find(
    (row) => row.mobileUpdatedAt && row.desktopUpdatedAt,
  );
  assert.deepEqual(Object.keys(combined).sort(), [
    "className",
    "desktopUpdatedAt",
    "mobileUpdatedAt",
    "name",
    "updatedAt",
  ]);
  assert.equal(Date.parse(combined.mobileUpdatedAt), +mobileAt);
  assert.equal(Date.parse(combined.desktopUpdatedAt), +desktopAt);
  assert.ok(
    initial.some((row) => !row.mobileUpdatedAt && !row.desktopUpdatedAt),
  );

  const android = snapshot("test-pupil", "mobile");
  android.import.transport = "android";
  const androidAt = await save(pc, android);
  await signIn(admin);
  const both = (await list()).find((row) => row.desktopUpdatedAt);
  assert.equal(Date.parse(both.desktopUpdatedAt), +desktopAt);
  assert.equal(Date.parse(both.mobileUpdatedAt), +androidAt);

  await save(pc, snapshot("test-other-pupil", "mobile", "Примеров Другой"));
  await signIn(admin);
  const changed = await list();
  assert.equal(changed.length, 4);
  assert.ok(changed.every((row) => row.desktopUpdatedAt === null));

  await signIn(phone);
  await db.query("delete from public.diary_snapshots where owner_id = $1", [
    phone,
  ]);
  await signIn(admin);
  assert.equal((await list()).length, 3);
});
