import "../styles/survey.css";
import { setupSurveyPage } from "./survey-page-common.js";
import { createSurveyController } from "./survey-controller.js";
import { pagePath } from "./page-url.js";

const { services, ensureUser } = setupSurveyPage();
const form = document.getElementById("surveyForm");
let controller;
let owner = null;
let generation = 0;
async function start() {
  const current = ++generation;
  try {
    owner = (await ensureUser()).id;
    const repository = await services.getSurvey();
    const context = await repository.getContext();
    if (current !== generation || context.userId !== owner) return;
    controller = createSurveyController({
      form,
      repository,
      ...context,
      diaryUrl: pagePath("diary"),
      reviewsUrl: pagePath("reviews"),
    });
    await controller.start();
  } catch {
    if (current !== generation) return;
    form.innerHTML =
      '<h1>Не удалось открыть анкету</h1><p>Проверьте соединение и попробуйте снова.</p><button type="button" class="primary-btn" data-survey-retry>Повторить</button>';
    form.querySelector("button").addEventListener(
      "click",
      () => {
        controller?.destroy();
        void start();
      },
      { once: true },
    );
  }
}
services?.auth.onChange((event, session) => {
  if (
    event === "SIGNED_OUT" ||
    event === "USER_DELETED" ||
    (owner && session?.user?.id !== owner)
  ) {
    generation++;
    controller?.destroy();
    form.innerHTML =
      "<p>Сеанс изменился. Обновите страницу, чтобы продолжить.</p>";
  }
});
void start();
