import { THANKS } from "./survey-definition.js";

function createSurveyInvitation({ root, repository, profileId, surveyUrl }) {
  const document = root.ownerDocument;
  const host = document.createElement("section");
  host.className = "survey-invitation";
  host.hidden = true;
  host.setAttribute("aria-label", "Анкетирование");
  host.setAttribute("role", "status");
  root.prepend(host);
  let dismissed = false;
  let active = true;
  let checking = false;
  let again = false;
  let thanksVisible = false;
  let completedRecordId = null;

  function show(text, thanks = false) {
    host.replaceChildren();
    const message = document.createElement("p");
    message.textContent = (thanks ? "✓ " : "") + text;
    host.append(message);
    if (!thanks) {
      const link = document.createElement("a");
      link.href = surveyUrl;
      link.className = "primary-btn survey-link-button";
      link.textContent = "Пройти опрос";
      host.append(link);
    }
    const close = document.createElement("button");
    close.type = "button";
    close.textContent = "×";
    close.className = "survey-banner-close";
    close.setAttribute("aria-label", "Закрыть приглашение или благодарность");
    host.append(close);
    host.classList.toggle("survey-thanks", thanks);
    host.hidden = false;
  }

  function dismiss() {
    dismissed = true;
    thanksVisible = false;
    host.hidden = true;
  }
  host.addEventListener("click", dismiss);

  async function refresh() {
    if (!active || !profileId) return;
    if (checking) {
      again = true;
      return;
    }
    checking = true;
    try {
      const [settings, completion] = await Promise.all([
        repository.getSettings(),
        repository.getCompletion(profileId),
      ]);
      if (!active) return;
      if (completion) {
        completedRecordId = completion.id;
        if (thanksVisible) return;
        // A background tab must not consume the participant's one-time message.
        if (document.visibilityState === "hidden") {
          host.hidden = true;
          return;
        }
        if (await repository.claimThanks(completion.id, profileId)) {
          if (active) {
            thanksVisible = true;
            show(THANKS, true);
          }
        } else if (active) host.hidden = true;
      } else {
        if (completedRecordId) dismissed = false;
        completedRecordId = null;
        const wasThanks = thanksVisible;
        thanksVisible = false;
        if (!dismissed && settings.invitationEnabled) {
          if (host.hidden || wasThanks)
            show("Помогите улучшить дневник — пройдите короткий опрос");
        } else host.hidden = true;
      }
    } catch {
      if (active) host.hidden = true;
    } finally {
      checking = false;
      if (again && active) {
        again = false;
        void refresh();
      }
    }
  }
  const unsubscribe = repository.subscribe(() => void refresh());
  const onVisible = () => {
    if (document.visibilityState !== "hidden") void refresh();
  };
  document.addEventListener("visibilitychange", onVisible);
  document.defaultView?.addEventListener("pageshow", onVisible);
  void refresh();
  return {
    refresh,
    destroy() {
      active = false;
      unsubscribe();
      host.removeEventListener("click", dismiss);
      document.removeEventListener("visibilitychange", onVisible);
      document.defaultView?.removeEventListener("pageshow", onVisible);
      host.remove();
    },
  };
}

export { createSurveyInvitation };
