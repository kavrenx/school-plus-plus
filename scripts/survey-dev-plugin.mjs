import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

export function surveyDevPlugin() {
  let root;
  async function supportMarkup() {
    const main = await readFile(resolve(root, "index.html"), "utf8");
    return (
      main.match(/<button class="support-backdrop"[\s\S]*?<\/aside>/)?.[0] || ""
    );
  }
  return {
    name: "schoolpp-survey-pages",
    configResolved(config) {
      root = config.root;
    },
    transformIndexHtml: {
      order: "pre",
      async handler(html) {
        return html.includes("<!--survey-support-->")
          ? html.replace("<!--survey-support-->", await supportMarkup())
          : html;
      },
    },
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        const path = new URL(request.url, "http://localhost").pathname;
        const base = server.config.base.replace(/\/$/, "");
        if (
          request.method !== "GET" ||
          ![
            `${base}/survey`,
            `${base}/survey/`,
            `${base}/reviews`,
            `${base}/reviews/`,
          ].includes(path)
        )
          return next();
        try {
          const [source, main] = await Promise.all([
            readFile(
              resolve(
                server.config.root,
                path.replace(/\/$/, "").endsWith("/reviews")
                  ? "dev/reviews.html"
                  : "dev/survey.html",
              ),
              "utf8",
            ),
            readFile(resolve(server.config.root, "index.html"), "utf8"),
          ]);
          // Reuse the diary's support panel instead of maintaining a second copy.
          const support =
            main.match(
              /<button class="support-backdrop"[\s\S]*?<\/aside>/,
            )?.[0] || "";
          const html = await server.transformIndexHtml(
            request.url,
            source.replace("<!--survey-support-->", support),
          );
          response.setHeader("Content-Type", "text/html; charset=utf-8");
          response.setHeader("Cache-Control", "no-store");
          response.end(html);
        } catch (error) {
          next(error);
        }
      });
    },
  };
}
