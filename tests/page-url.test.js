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
