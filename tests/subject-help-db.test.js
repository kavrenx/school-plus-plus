import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("only administrators can publish a new subject guide revision", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  const call = async (sql) =>
    (await db.query(`select ${sql} as value`)).rows[0].value;
  const migration = (name) =>
    readFileSync(
      new URL(`../supabase/migrations/${name}.sql`, import.meta.url),
      "utf8",
    );
  await db.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql as $$ select null::uuid $$;
    create function public.is_schoolpp_admin() returns boolean language sql as $$
      select coalesce(current_setting('test.admin', true), '') = 'yes'
    $$;
  `);
  await db.exec(migration("202609260002_maintenance_mode"));
  await db.exec(migration("20261128201812_subject_help_publication"));
  await db.exec("set role anon");
  assert.deepEqual(
    (await call("public.get_public_site_status()")).subjectHelp,
    { revision: 0, showNow: false },
  );
  await assert.rejects(
    () => call("public.publish_subject_help(true)"),
    /permission denied/,
  );
  await db.exec("reset role; set role authenticated");
  await assert.rejects(
    () => call("public.publish_subject_help(true)"),
    /ADMIN_REQUIRED/,
  );
  await db.exec("set test.admin = 'yes'");
  assert.deepEqual(await call("public.publish_subject_help(false)"), {
    revision: 1,
    showNow: false,
  });
  assert.deepEqual(await call("public.publish_subject_help(true)"), {
    revision: 2,
    showNow: true,
  });
  await call("public.set_maintenance_mode(true)");
  await db.exec("reset role; set role anon");
  const status = await call("public.get_public_site_status()");
  assert.equal(status.maintenanceEnabled, true);
  assert.deepEqual(status.subjectHelp, { revision: 2, showNow: true });
  await db.exec("reset role");
  await db.exec(migration("20261128201813_subject_help_repeat_audience"));
  await db.exec("set role anon");
  await assert.rejects(
    () => call("public.publish_subject_help(true, true)"),
    /permission denied/,
  );
  assert.equal(
    (await call("public.get_public_site_status()")).subjectHelp.includeSeen,
    false,
  );
  await db.exec("reset role; set role authenticated; set test.admin = 'no'");
  await assert.rejects(
    () => call("public.publish_subject_help(true, true)"),
    /ADMIN_REQUIRED/,
  );
  await db.exec("set test.admin = 'yes'");
  assert.deepEqual(await call("public.publish_subject_help(false, false)"), {
    revision: 3,
    showNow: false,
    includeSeen: false,
  });
  assert.deepEqual(await call("public.publish_subject_help(true, true)"), {
    revision: 4,
    showNow: true,
    includeSeen: true,
  });
  assert.equal(
    (await call("public.publish_subject_help(false)")).includeSeen,
    true,
  );
});
