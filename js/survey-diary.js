import "../styles/survey.css";
import { createSurveyInvitation } from "./survey-invitation.js";
import { pagePath } from "./page-url.js";

async function mountDiarySurvey({
  root,
  services,
  surveyUrl = pagePath("survey"),
  signal,
}) {
  const repository = await services.getSurvey();
  const context = await repository.getContext();
  if (signal?.aborted || !context.profile) return null;
  const invitation = createSurveyInvitation({
    root,
    repository,
    profileId: context.actor,
    surveyUrl,
  });
  signal?.addEventListener("abort", invitation.destroy, { once: true });
  return invitation;
}

export { mountDiarySurvey };
