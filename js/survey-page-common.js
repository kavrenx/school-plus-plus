import { registerIcons } from "./icons.js";
import { createSupabaseServices } from "./supabase-services.js";
import { applyBrowserTheme } from "./theme-controller.js";
import { createSafeStorage, getBrowserStorage } from "./safe-storage.js";
import { createSupportController } from "./support-controller.js";
import { STORAGE_KEYS } from "./app-config.js";
import { pagePath } from "./page-url.js";

function setupSurveyPage() {
  registerIcons();
  document.querySelector(".brand-mark").href = pagePath("");
  const services = createSupabaseServices();
  const storage = createSafeStorage(getBrowserStorage(window));
  const button = document.getElementById("surveyTheme");
  let theme = storage.getItem(STORAGE_KEYS.theme) || "light";
  function applyTheme() {
    applyBrowserTheme(document, theme);
    button.title = theme === "dark" ? "Светлая тема" : "Тёмная тема";
    button.setAttribute("aria-label", button.title);
    button.innerHTML = `<span class="theme-icon"><school-icon name="${theme === "dark" ? "sun-outline" : "contrast-outline"}"></school-icon></span>`;
  }
  applyTheme();
  button.addEventListener("click", () => {
    theme = theme === "dark" ? "light" : "dark";
    storage.setItem(STORAGE_KEYS.theme, theme);
    applyTheme();
  });
  let signingIn;
  async function ensureUser() {
    if (!services) throw new Error("Подключение сервера не настроено.");
    const user = await services.auth.getUser();
    if (user) return user;
    signingIn ||= services.auth
      .signInAnonymously()
      .then((result) => result.user)
      .finally(() => {
        signingIn = null;
      });
    return signingIn;
  }
  if (services) {
    const support = createSupportController({
      root: document,
      windowRef: window,
      repositoryProvider: async () => {
        await ensureUser();
        return services.support;
      },
    });
    support.bind();
    document
      .querySelector("[data-survey-support]")
      .addEventListener("click", () => void support.open());
  }
  return { services, ensureUser };
}

export { setupSurveyPage };
