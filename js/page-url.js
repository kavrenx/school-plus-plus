// A Pages build can also run at a custom-domain root with its assets under the repository path.
function pagePath(
  page,
  {
    pathname = globalThis.location?.pathname || "/",
    base = import.meta.env?.BASE_URL || "/",
  } = {},
) {
  const prefix =
    base !== "/" &&
    (pathname.startsWith(base) || pathname === base.replace(/\/$/, ""))
      ? base
      : "/";
  const route = ["diary", "schedule", "results", "profile"].includes(page)
    ? `#${page}`
    : page;
  return `${prefix}${route}`;
}

export { pagePath };
