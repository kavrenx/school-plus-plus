import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import { createSubjectHelp } from "../js/subject-help.js";
import { memoryStorage } from "./helpers/survey-fixture.js";

function fixture(t, storage, revision = 0, includeSeen = true) {
  const window = new Window();
  t.after(() => window.happyDOM.close());
  window.document.body.innerHTML =
    "<strong><button>Математика</button></strong>";
  const help = createSubjectHelp(
    window.document,
    storage,
    revision,
    includeSeen,
  );
  const show = () =>
    help.showHint("diary", window.document.querySelector("button"));
  return { help, show, root: window.document };
}

test("help appearance alone is not a seen acknowledgement, including old appearance-only states", (t) => {
  const storage = memoryStorage();
  storage.setItem(
    "schoolpp_subject_help_v1",
    JSON.stringify({ revision: 1, intro: { diary: true } }),
  );
  const f = fixture(t, storage, 1, false);
  f.show();
  assert.ok(f.root.querySelector(".subject-help-hint"));
  const reload = fixture(t, storage, 2, false);
  reload.show();
  assert.ok(reload.root.querySelector(".subject-help-hint"));
});

test("intentional close is seen; repeat toggle controls later publication, including reload", (t) => {
  const storage = memoryStorage();
  const f = fixture(t, storage);
  f.show();
  f.root.querySelector(".subject-help-close").click();
  assert.equal(f.help.startRevision(1, false), false);
  f.show();
  assert.equal(f.root.querySelector(".subject-help-hint"), null);
  const reload = fixture(t, storage, 1, false);
  reload.show();
  assert.equal(reload.root.querySelector(".subject-help-hint"), null);
  assert.equal(reload.help.openGuide("diary"), false);
  assert.equal(reload.help.startRevision(2, true), true);
  reload.show();
  assert.ok(reload.root.querySelector(".subject-help-hint"));
  assert.equal(reload.help.openGuide("diary"), true);
});

test("starting the guide counts as seen but a new forced revision can start it again", (t) => {
  const storage = memoryStorage();
  const f = fixture(t, storage);
  f.show();
  assert.equal(f.help.openGuide("diary"), true);
  assert.equal(f.help.startRevision(1, false), false);
  assert.equal(f.help.startRevision(2, true), true);
  assert.equal(f.help.openGuide("diary"), true);
  assert.equal(f.help.startRevision(2, true), false);
});
