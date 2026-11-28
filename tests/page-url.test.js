import assert from "node:assert/strict";
import test from "node:test";
import { pagePath } from "../js/page-url.js";

test("survey links follow the document root independently of the build's asset base", () => {
  for (const pathname of ["/", "/diary", "/diary/", "/survey", "/survey/"])
    assert.equal(
      pagePath("reviews", { pathname, base: "/school-plus-plus/" }),
      "/reviews",
    );
  for (const pathname of [
    "/school-plus-plus",
    "/school-plus-plus/diary",
    "/school-plus-plus/survey/",
  ])
    assert.equal(
      pagePath("reviews", { pathname, base: "/school-plus-plus/" }),
      "/school-plus-plus/reviews",
    );
});

test("return from the survey uses the diary hash route rather than a nonexistent page", () => {
  for (const pathname of ["/survey", "/survey.html", "/survey/"]) {
    assert.equal(
      pagePath("diary", { pathname, base: "/school-plus-plus/" }),
      "/#diary",
    );
  }
  assert.equal(
    pagePath("diary", {
      pathname: "/school-plus-plus/survey/",
      base: "/school-plus-plus/",
    }),
    "/school-plus-plus/#diary",
  );
});
