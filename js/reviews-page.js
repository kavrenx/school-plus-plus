import "../styles/survey.css";
import { setupSurveyPage } from "./survey-page-common.js";
import { mountPublicReviews } from "./reviews-controller.js";

const { services } = setupSurveyPage();
const root = document.getElementById("reviewsPage");
try {
  if (!services) throw new Error("Server unavailable");
  mountPublicReviews({ root, repository: await services.getSurvey() });
} catch {
  root.innerHTML =
    "<h1>Отзывы о School++</h1><p>Не удалось загрузить отзывы. Попробуйте обновить страницу.</p>";
}
