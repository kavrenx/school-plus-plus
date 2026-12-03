import { SCHOOL_DIARY } from "./data/diary-data.js";
import { SCHOOL_DATA } from "./data/school-data.js";
import { STORAGE_KEYS, DAY_ORDER, TEXT } from "./js/app-config.js";
import { createDemoRepositories } from "./js/demo-repositories.js";
import {
  createConnectionController,
  createNotificationController,
} from "./js/feedback-controller.js";
import { normalizeDiaryData } from "./js/diary-model.js";
import { createModalController } from "./js/modal-controller.js";
import { createProfileController } from "./js/profile-controller.js";
import { ANDROID_SYNC_LINK, isSchoolppAndroidApp } from "./js/android-app.js";
import { createPresentationController } from "./js/presentation-controller.js";
import { createScreenController } from "./js/screen-controller.js";
import { createSafeStorage, getBrowserStorage } from "./js/safe-storage.js";
import { createStudentDashboardController } from "./js/student-dashboard-controller.js";
import { createImportedFinalGradesView } from "./js/imported-final-grades.js";
import { mount as mountTeacherMode } from "./js/teacher-mode.js";
import { createThemeController } from "./js/theme-controller.js";
import { escapeHtml, hideMessage, showMessage } from "./js/ui-utils.js";
import { registerIcons } from "./js/icons.js";
import { createLocalPreviewData, createPreviewStorage } from "./js/local-preview-data.js";
import {
  notifyExtensionImported,
  requestExtensionSnapshot,
  subscribeToExtensionSnapshots,
} from "./js/extension-import.js";
import { adaptESchoolsSnapshot } from "./js/e-schools-adapter.js";
import { requestStartupExtensionSnapshot } from "./js/startup-diary-source.js";
import { createStartupDiaryLoad } from "./js/startup-history.js";
import { createOwnerOperation } from "./js/owner-operation.js";
import { createStudentStorage, studentSourceContext, isSameStudentSource } from "./js/student-storage.js";
import { createDiaryChangeTracker } from "./js/diary-changes.js";
import { DEMO_DATE, createAnalyticsPreviewData, createPreviewChangeBaseline } from "./js/analytics-preview.js";
import {
  ONBOARDING_KEY,
  createOnboardingController,
} from "./js/onboarding-controller.js";
import { createDeviceController } from "./js/device-controller.js";
import { createDiaryRevisionWatcher } from "./js/device-repository.js";
import { createLinkedDiaryCache } from "./js/linked-diary-cache.js";
import { createMobileViewportController } from "./js/mobile-viewport.js";
import { formatDiaryFreshness } from "./js/diary-freshness.js";
import { readIOSPreview } from "./js/ios-shortcut-preview.js";
import { readUserscriptCache, readUserscriptDiary, USERSCRIPT_CACHE } from "./js/userscript-client.js";
import { createUserscriptImporter } from "./js/userscript-import.js";
import { requiresFreshDiarySync } from "./js/diary-write-context.js";
import { createUserscriptAutoSync } from "./js/userscript-auto-sync.js";
import { transitionToUserscriptSync } from "./js/userscript-progress.js";
import { EXTENSION_STORE_URLS } from "./js/release-config.js";
import { createSupabaseServices } from "./js/supabase-services.js";
import { createSupportController } from "./js/support-controller.js";
import { createActivityReporter } from "./js/site-activity.js";
import { createSiteStatusWatcher } from "./js/site-status.js";
import {
  renderMaintenancePage,
  setMaintenanceNotice,
} from "./js/status-page.js";

registerIcons();

document.addEventListener("DOMContentLoaded", async () => {
  const androidApp = isSchoolppAndroidApp(window.navigator);
  const mobileViewport = createMobileViewportController(window);
  mobileViewport.start();
  window.addEventListener("pagehide", mobileViewport.stop);
  window.addEventListener("pageshow", (event) => { if (event.persisted) mobileViewport.start(); });
  const publicDemo = /(?:^|\/)demo\/?$/.test(window.location.pathname);
  const mode = publicDemo ? "demo" : import.meta.env.VITE_APP_MODE || "local";
  const surveyPreview = import.meta.env.DEV && mode === "local" &&
    new URLSearchParams(window.location.search).get("surveyDemo") === "1" &&
    new URLSearchParams(window.location.search).get("preview") === "analytics";
  const services = publicDemo || surveyPreview ? null : createSupabaseServices();
  let cloudUserPromise = null;
  let supportOwnerLabel = "Пользователь";
  let initialSiteStatus = { maintenanceEnabled: false, updatedAt: null };
  let restoringRoute = false;
  let appRouteReady = false;
  let studentDashboardController = null;
  let surveyInvitation = null;
  let surveyMountGeneration = 0;
  let deviceController = null;
  let diaryRevisionWatcher = null;
  let deviceAccess = { role: "unpaired" };
  let authUser = null;
  const demoValues = new Map();
  const browserStorage = createSafeStorage(publicDemo ? {
    getItem: (key) => demoValues.get(key),
    setItem: (key, value) => demoValues.set(key, value),
    removeItem: (key) => demoValues.delete(key),
  } : getBrowserStorage(window));
  const linkedCache = createLinkedDiaryCache(browserStorage);
  let studentStorage = null;
  let studentSession = null;
  let sessionOwner = "";
  let sessionInvalidated = false;
  let startupDiaryLoadReady = null;
  let startupHistoryCancelled = false;

  function invalidateStudentSession() {
    if (sessionInvalidated) return;
    sessionInvalidated = true;
    studentStorage?.invalidate();
    startupHistoryCancelled = true;
    diaryRevisionWatcher?.stop();
    deviceController?.stop();
    const status = document.createElement("p");
    status.setAttribute("role", "status");
    status.textContent = "Сеанс изменился. Открываем актуальные данные…";
    document.body.replaceChildren(status);
    window.location.reload();
  }

  function bindStudentSession(user) {
    if (mode !== "cloud" || !user?.id) return;
    if (sessionOwner && sessionOwner !== user.id) invalidateStudentSession();
    if (sessionInvalidated) throw new Error("Сеанс School++ изменился.");
    if (studentSession) return;
    sessionOwner = user.id;
    studentSession = createOwnerOperation({
      expectedOwner: sessionOwner,
      getIdentity: async () => (await services.auth.getCachedUser())?.id || "",
      subscribe: services.auth.onChange,
    });
    studentSession.signal.addEventListener("abort", invalidateStudentSession, { once: true });
  }

  function settleWithin(promise, duration, fallback) {
    return Promise.race([
      Promise.resolve(promise),
      new Promise((resolve) => window.setTimeout(() => resolve(fallback), duration)),
    ]);
  }

  function readRoute() {
    const hash = window.location.hash.replace(/^#\/?/, "").split("?")[0];
    if (hash.startsWith("connect/"))
      return { area: "connect", page: hash.slice("connect/".length) || "diary" };
    if (["diary", "schedule", "results", "profile"].includes(hash))
      return { area: "app", page: hash };
    return { area: "", page: "" };
  }

  function writeRoute(area, page, replace = false) {
    if (restoringRoute) return;
    const hash = area === "connect" ? `#connect/${page}` : `#${page}`;
    if (window.location.hash === hash) return;
    const method = replace ? "replaceState" : "pushState";
    window.history[method]({ schoolpp: true, area, page }, "", hash);
  }

  async function ensureCloudUser() {
    if (!services) throw new Error("Подключение сервера не настроено.");
    if (sessionInvalidated) throw new Error("Сеанс School++ изменился.");
    if (!cloudUserPromise) {
      cloudUserPromise = (async () => {
        const current = await services.auth.getUser();
        if (sessionInvalidated) throw new Error("Сеанс School++ изменился.");
        const user = current || (await services.auth.signInAnonymously()).user;
        bindStudentSession(user);
        return user;
      })().catch((error) => {
        cloudUserPromise = null;
        throw error;
      });
    }
    return cloudUserPromise;
  }

  const reportActivity = createActivityReporter({
    services: mode === "cloud" ? services : null,
    ensureUser: ensureCloudUser,
    navigatorRef: window.navigator,
  });
  if (mode === "cloud") void reportActivity("page_view");

  const relayParams = new URLSearchParams(window.location.search);
  let userscriptOwner;
  try { userscriptOwner = await services?.auth.getCachedUser(); } catch { /* Cached data remain scoped to a known session. */ }
  bindStudentSession(userscriptOwner);
  const userscriptDiary = publicDemo ? null : readUserscriptDiary(browserStorage, userscriptOwner?.id);
  const userscriptCache = import.meta.env.DEV && !userscriptDiary ? readUserscriptCache(browserStorage) : null;
  const iosPreviewRequested = !publicDemo && import.meta.env.DEV && relayParams.get("ios-import") === "preview";
  const iosPreview = iosPreviewRequested ? readIOSPreview(window.sessionStorage) || userscriptCache : null;
  if (iosPreviewRequested && !iosPreview?.snapshot) {
    const setup = mode === "local" && import.meta.env.VITE_PAIRING_ORIGIN
      ? "userscripts-setup.html"
      : "ios-setup.html#iosFullTest";
    window.location.replace(new URL(setup, window.location.href));
    return;
  }
  const isLocalPreview = Boolean(iosPreview) || mode === "local" && ["diary", "analytics"].includes(relayParams.get("preview"));
  const diaryNetworkEnabled = Boolean(services) && !isLocalPreview;
  const pairingCode = new URLSearchParams(window.location.hash.split("?")[1] || "").get("pair") || "";
  const relayAction = relayParams.get("extension-action");
  const relayImport = relayParams.get("extension-sync") === "background";
  if (mode === "cloud" && (relayImport || relayAction === "delete")) {
    document.body.innerHTML =
      '<main class="relay-status" role="status">Обновляем School++…</main>';
    try {
      const relayUser = await ensureCloudUser();
      if (relayAction === "delete") {
        await services.diary.remove({ expectedOwner: relayUser.id, signal: studentSession?.signal });
        browserStorage.removeItem(USERSCRIPT_CACHE);
      } else {
        const snapshot = await requestExtensionSnapshot(window, 4_000);
        if (!snapshot) throw new Error("Расширение не передало данные.");
        await services.diary.save(snapshot, { expectedOwner: relayUser.id, signal: studentSession?.signal });
        void reportActivity("sync_received");
      }
      notifyExtensionImported(window);
      document.querySelector(".relay-status").textContent = "Готово";
    } catch (error) {
      console.warn("Не удалось сохранить фоновое обновление.", error);
      document.querySelector(".relay-status").textContent =
        requiresFreshDiarySync(error) ? error.message : "Не удалось обновить данные";
    }
    return;
  }

  if (!publicDemo && relayParams.get("preview") === "maintenance") {
    renderMaintenancePage(document, { preview: true });
    return;
  }

  if (mode === "cloud" && services) {
    try {
      initialSiteStatus = await settleWithin(services.status.get(), 5_000, initialSiteStatus);
      if (initialSiteStatus.maintenanceEnabled) {
        renderMaintenancePage(document);
        return;
      }
    } catch (error) {
      console.warn("Не удалось проверить состояние сервиса.", error);
    }
  }

  const presentationController = createPresentationController({
    root: document,
    windowRef: window,
  });
  presentationController.bind();

  const supportController = createSupportController({
    root: document,
    windowRef: window,
    repositoryProvider: async () => {
      await ensureCloudUser();
      return services.support;
    },
    ownerLabelProvider: () => supportOwnerLabel,
    onOpen: () => void reportActivity("support_opened"),
  });
  if (!publicDemo) supportController.bind();

  if (diaryNetworkEnabled) {
    try {
      authUser = await services.auth.getCachedUser();
      const cached = linkedCache.read(authUser?.id);
      if (cached) deviceAccess = cached.access;
      else {
        authUser = await settleWithin(ensureCloudUser(), 4_000, null);
        if (authUser) deviceAccess = await settleWithin(services.devices.access(), 4_000, deviceAccess);
      }
    } catch { /* A local extension diary remains usable if the server is unavailable. */ }
  }

  const onboarding = createOnboardingController({
    root: document,
    windowRef: window,
    storeUrls: EXTENSION_STORE_URLS,
    initialStep: pairingCode ? "mobile" : readRoute().area === "connect" ? readRoute().page : "",
    shortcutSetupUrl: import.meta.env.DEV ? new URL("ios-setup.html", window.location.href).href : "",
    userscriptSetupUrl: new URL("userscripts-setup.html", window.location.href).href,
    androidPlayAvailable: import.meta.env.VITE_ANDROID_PLAY_AVAILABLE === "true",
    pairingCode,
    onMobileOpen: () => void deviceController?.resumeClient(),
    requestSubmitter: async (request) => {
      await ensureCloudUser();
      return services.support.createDiaryRequest(request);
    },
    eventReporter: reportActivity,
    onStepChange: (step) => writeRoute("connect", step, !window.location.hash),
  });
  deviceController = createDeviceController({
    root: document, windowRef: window,
    origin: (import.meta.env.DEV && import.meta.env.VITE_PAIRING_ORIGIN) || window.location.href,
    repositoryProvider: async () => { authUser = await ensureCloudUser(); return services.devices; },
    prepareOwner: async () => {
      authUser = await ensureCloudUser();
      const access = await services.devices.access();
      if (access.role === "linked") return;
      const snapshot = await requestExtensionSnapshot(window, 2_500) || localData.rawSnapshot;
      if (snapshot) await services.diary.save(snapshot, {
        expectedOwner: authUser.id, signal: studentSession?.signal,
        ...(snapshot === localData.rawSnapshot && userscriptDiary
          ? { writeContext: userscriptDiary.writeContext ?? { version: 1 } } : {}),
      });
      const events = changeTracker.getState().changes;
      const ownerOptions = { expectedOwner: authUser.id, signal: studentSession?.signal };
      if (events.length && !(await services.devices.history(ownerOptions)).length) await services.devices.saveEvents(events.map(({ read: _read, ...event }) => event), ownerOptions);
      deviceAccess = await services.devices.access();
    },
    onPaired: async () => {
      authUser = await ensureCloudUser();
      deviceAccess = await services.devices.access();
      const snapshot = await services.devices.readLinked();
      if (studentSession) await studentSession.assertCurrent();
      if (!adaptESchoolsSnapshot(snapshot?.payload)?.diary?.weeks?.length) throw new Error("Дневник пока не готов. Обнови данные на компьютере и попробуй снова.");
      linkedCache.save(authUser.id, deviceAccess, snapshot);
      onboarding.complete();
      window.location.reload();
    },
    onDisconnected: disconnectLinkedDevice,
  });
  deviceController.bind();
  window.addEventListener("popstate", () => {
    const route = readRoute();
    let normalizeAppRoute = false;
    restoringRoute = true;
    try {
      if (appRouteReady) {
        studentDashboardController?.showSection(
          route.area === "app" ? route.page : "diary",
          false,
        );
        normalizeAppRoute = route.area !== "app";
      } else if (route.area === "connect") onboarding.navigateToStep(route.page);
    } finally {
      restoringRoute = false;
    }
    if (normalizeAppRoute) writeRoute("app", "diary", true);
  });
  if (publicDemo || iosPreview) {
    document.getElementById("onboardingScreen").classList.add("hidden");
    document.getElementById("onboardingScreen").setAttribute("aria-hidden", "true");
  } else if (
    mode === "local" &&
    ["diary", "analytics"].includes(new URLSearchParams(window.location.search).get("preview"))
  ) {
    onboarding.complete();
    try {
      window.localStorage.removeItem(ONBOARDING_KEY);
    } catch {
      /* Preview mode must not affect the next real onboarding check. */
    }
  } else if (deviceAccess.role === "linked" && !["methods", "device-choice"].includes(readRoute().page)) onboarding.complete();
  else await onboarding.start();
  const dashboardScreen = document.getElementById("dashboardScreen");
  const presentationScreen = document.getElementById("presentationScreen");
  const teacherScreen = document.getElementById("teacherScreen");
  const themeIcon = document.getElementById("themeIcon");
  const themeText = document.getElementById("themeText");
  const logoutModal = document.getElementById("logoutModal");
  const cancelLogoutBtn = document.getElementById("cancelLogoutBtn");
  const confirmLogoutBtn = document.getElementById("confirmLogoutBtn");
  const appNotification = document.getElementById("appNotification");
  const connectionStatus = document.getElementById("connectionStatus");
  const connectionStatusText = document.getElementById("connectionStatusText");
  document.getElementById("logoutModalTitle").textContent =
    "Вернуться к подключению?";
  logoutModal.querySelector("p").textContent =
    "Сохранённые данные останутся в School++ и в расширении.";
  confirmLogoutBtn.textContent = "Продолжить";

  window.addEventListener("pagehide", (event) => {
    // BFCache pauses this document; the read rechecks its owner when resumed.
    if (event.persisted) return;
    studentSession?.dispose();
    studentStorage?.invalidate();
    startupHistoryCancelled = true;
    void startupDiaryLoadReady?.then((load) => load?.cancel()).catch(() => {});
  });
  let localData = await loadAppData();
  if (studentSession) {
    try { await studentSession.assertCurrent(); }
    catch {
      if (!studentSession.signal.aborted) {
        const status = document.createElement("p");
        status.setAttribute("role", "status");
        status.textContent = "Не удалось подтвердить сеанс. Проверьте соединение и обновите страницу.";
        document.body.replaceChildren(status);
      }
      return;
    }
  }
  if (!sessionOwner && diaryNetworkEnabled) {
    try { bindStudentSession(await services.auth.getCachedUser()); } catch { /* Unidentified local data stay in memory only. */ }
  }
  const analyticsPreview = publicDemo || mode === "local" && relayParams.get("preview") === "analytics";
  const previewValues = new Map();
  if (iosPreview) previewValues.set(STORAGE_KEYS.theme, browserStorage.getItem(STORAGE_KEYS.theme));
  if (mode === "cloud" && !isLocalPreview) {
    studentStorage = createStudentStorage(browserStorage, {
      viewerId: sessionOwner || "",
      ownerId: deviceAccess.role === "linked" ? deviceAccess.ownerId : sessionOwner || "",
      ...studentSourceContext(localData),
    });
  }
  const changeTracker = createDiaryChangeTracker(analyticsPreview || iosPreview ? { getItem: (key) => previewValues.get(key), setItem: (key, value) => previewValues.set(key, value) } : studentStorage || browserStorage);
  if (analyticsPreview) {
    const previewNow = Date.now();
    const baseline = createPreviewChangeBaseline(localData);
    baseline.importedAt = new Date(previewNow - 2 * 86_400_000).toISOString();
    changeTracker.record(baseline);
    const previousDay = structuredClone(baseline);
    previousDay.importedAt = new Date(previewNow - 86_400_000).toISOString();
    const marked = previousDay.journalEntries.find((entry) => entry.grades.length && entry.grades[0] !== "зачёт");
    if (marked) marked.grades = ["5"];
    changeTracker.record(previousDay);
    localData.importedAt = new Date(previewNow).toISOString();
  }
  if (localData.hasSyncedData) changeTracker.record(localData);
  if (Array.isArray(localData.sharedChanges) && localData.sharedChanges.length) changeTracker.importShared(localData.sharedChanges);
  const diaryPreview =
    mode === "local" &&
    new URLSearchParams(window.location.search).get("preview") === "diary";
  if (!localData.hasSyncedData && !diaryPreview) {
    try {
      window.localStorage.removeItem(ONBOARDING_KEY);
    } catch {
      /* The onboarding still opens for the current visit. */
    }
    await onboarding.start();
    window.location.reload();
    return;
  }
  let lastExtensionRefresh = 0;
  subscribeToExtensionSnapshots(window, async (snapshot) => {
    if (analyticsPreview || iosPreview || deviceAccess.role === "linked") return;
    if (Date.now() - lastExtensionRefresh < 2_000) return;
    lastExtensionRefresh = Date.now();
    const nextImport = adaptESchoolsSnapshot(snapshot);
    if (nextImport?.diary?.weeks?.length && isSameStudentSource(localData, nextImport)) changeTracker.record(nextImport);
    if (diaryNetworkEnabled) {
      try {
        const cloudUser = await ensureCloudUser();
        await services.diary.save(snapshot, { expectedOwner: cloudUser.id, signal: studentSession?.signal });
        void reportActivity("sync_received");
        notifyExtensionImported(window);
      } catch (error) {
        console.warn("Не удалось сохранить обновление дневника.", error);
        showDiarySaveFailure(error);
        return;
      }
    }
    window.location.reload();
  });
  const schoolData = localData.school;
  const diary = normalizeDiaryData(localData.diary, DAY_ORDER, schoolData);
  const accounts = normalizeUsers(diary.school.users);
  const syncedStudent = accounts.find((account) => account.role === "student");
  supportOwnerLabel =
    syncedStudent?.displayName ||
    [syncedStudent?.firstName, syncedStudent?.lastName].filter(Boolean).join(" ") ||
    "Ученик";
  const storage = createPreviewStorage(createSafeStorage(analyticsPreview || iosPreview ? { getItem: (key) => previewValues.get(key), setItem: (key, value) => previewValues.set(key, value), removeItem: (key) => previewValues.delete(key) } : getBrowserStorage(window), {
    onError: ({ operation, error }) =>
      console.warn(`Не удалось выполнить операцию с хранилищем: ${operation}`, error),
  }));
  const repositories = createDemoRepositories({
    storage,
    storageKeys: STORAGE_KEYS,
  });
  const studentRepositories = studentStorage ? createDemoRepositories({
    storage: createPreviewStorage(studentStorage), storageKeys: STORAGE_KEYS,
  }) : repositories;
  const journalStore = studentRepositories.journal;
  importJournalEntries(journalStore, localData.journalEntries);
  const modalController = createModalController();
  connectionStatusText.textContent = t("connectionOffline");
  const notificationController = createNotificationController({
    element: appNotification,
  });
  const previewHelp = import.meta.env.DEV && surveyPreview ? (await import("./dev/subject-help-demo.js")).createPreviewHelp(window) : null;
  const startupHelp = previewHelp?.read() || initialSiteStatus.subjectHelp;
  const siteStatusWatcher =
    mode === "cloud" && services
      ? createSiteStatusWatcher({
          repository: services.status,
          windowRef: window,
          onChange: (status) =>
            setMaintenanceNotice(document, status.maintenanceEnabled),
          onSubjectHelp: (revision, includeSeen) =>
            studentDashboardController?.publishSubjectHelp(revision, includeSeen),
        })
      : null;
  siteStatusWatcher?.start(initialSiteStatus);
  previewHelp?.subscribe(publication => { if (publication.showNow) studentDashboardController?.publishSubjectHelp(publication.revision, publication.includeSeen); });
  const connectionController = createConnectionController({
    element: connectionStatus,
    windowRef: window,
    onRestored: () =>
      notificationController.show(t("connectionRestored"), {
        type: "success",
      }),
  });
  const { close: closeModal, open: openModal } = modalController;
  const screenController = createScreenController({
    screens: [presentationScreen, dashboardScreen, teacherScreen],
  });
  const themeController = createThemeController({
    root: document.body,
    icon: themeIcon,
    label: themeText,
    storage,
    storageKey: STORAGE_KEYS.theme,
    translate: t,
  });
  studentDashboardController = createStudentDashboardController({
    root: document,
    diary,
    ...(publicDemo ? { now: () => new Date(DEMO_DATE + "T12:00:00+03:00") } : {}),
    translate: t,
    onLogout: () => openModal(logoutModal),
    onThemeToggle: themeController.toggle,
    journalStore: createImportedFinalGradesView(
      journalStore, () => localData.finalGrades,
    ),
    readOnlyDevice: deviceAccess.role === "linked",
    extensionMaterialsAvailable: !publicDemo && !userscriptDiary && !androidApp,
    subjectHelpRevision: startupHelp?.revision,
    subjectHelpIncludeSeen: startupHelp?.includeSeen !== false,
    subjectHelpStorage: analyticsPreview ? createPreviewStorage(browserStorage)
      : studentStorage || (localData.hasSyncedData ? createStudentStorage(browserStorage, {
        viewerId: "local-preview",
        ownerId: "local-preview",
        ...studentSourceContext(localData),
      }) : null),
    changeTracker,
    coverageNotice: localData.coverage && !localData.coverage.hasSchedule ? "Расписание получено не полностью. Количество оставшихся уроков может быть неточным." : "",
    onSectionChange: (section) => {
      if (appRouteReady) writeRoute("app", section);
    },
  });
  const profileController = createProfileController({
    root: document,
    avatarRepository: studentRepositories.avatars,
    translate: t,
    modal: { close: closeModal, open: openModal },
    feedback: { hide: hideMessage, show: showMessage },
    notify: notificationController.show,
  });
  let teacherMode = null;

  init();
  if (startupDiaryLoadReady) {
    const scope = changeTracker.getState().scope;
    void startupDiaryLoadReady.then((load) => load?.finish({
      isSameDiary: () => changeTracker.getState().scope === scope,
      onChanges: (changes) => {
        if (changes.length) changeTracker.importShared(changes);
      },
      onState: (state) => studentDashboardController.refreshChanges(state),
    })).catch(() => { console.warn("Не удалось загрузить историю изменений."); });
  }
  const devicesButton = document.getElementById("studentDevicesButton");
  if (devicesButton) devicesButton.hidden = !diaryNetworkEnabled || deviceAccess.role === "linked";
  setDiaryFreshness();
  if (diaryNetworkEnabled) {
    deviceController.start();
    diaryRevisionWatcher = createDiaryRevisionWatcher({
      repository: services.devices, windowRef: window, initialAccess: deviceAccess,
      initialRevision: localData.cloudUpdatedAt,
      onUpdate: async (access) => {
        const saved = access.role === "linked" ? await services.devices.readLinked() : await services.diary.load();
        if (studentSession) await studentSession.assertCurrent();
        const imported = adaptESchoolsSnapshot(saved?.payload);
        if (!imported?.diary?.weeks?.length) return;
        if (studentStorage && !isSameStudentSource(localData, imported)) {
          notificationController.show("На сервере изменился дневник. Запустите синхронизацию, чтобы открыть актуальные данные.");
          return;
        }
        if (access.role === "linked") linkedCache.save(authUser?.id, access, saved);
        if (!localData.importedAt || !imported.importedAt || imported.importedAt >= localData.importedAt) {
          localData = { ...imported, rawSnapshot: saved.payload, hasSyncedData: true, cloudUpdatedAt: saved.updated_at };
          changeTracker.record(localData);
          if (Array.isArray(saved.changes) && (access.role === "linked" || saved.changes.length)) changeTracker.importShared(saved.changes);
          importJournalEntries(journalStore, imported.journalEntries);
          studentDashboardController.updateDiary(normalizeDiaryData(imported.diary, DAY_ORDER, imported.school));
          setDiaryFreshness();
        }
      },
      onRevoked: disconnectLinkedDevice,
      onHealthy: () => setDiaryFreshness(),
      onError: () => setDiaryFreshness(true),
    });
    diaryRevisionWatcher.start();
    window.addEventListener("pagehide", () => diaryRevisionWatcher.stop());
    window.addEventListener("pageshow", (event) => { if (event.persisted) { diaryRevisionWatcher.start(); void diaryRevisionWatcher.check(); } });
  }

  function setDiaryFreshness(unavailable = false) {
    const node = document.getElementById("studentSyncFreshness");
    if (!node) return;
    node.textContent = formatDiaryFreshness(localData.importedAt);
    node.title = unavailable ? "Не удаётся обновить данные. Показываем последнюю сохранённую версию." : "";
    node.classList.toggle("is-unavailable", unavailable);
  }

  function showDiarySaveFailure(error) {
    if (!requiresFreshDiarySync(error) || sessionInvalidated) return;
    const status = document.getElementById("studentSyncStatus");
    if (status) {
      status.hidden = false;
      status.textContent = "Облачный дневник уже изменился. Обнови страницу и выполни синхронизацию заново.";
    }
  }

  async function disconnectLinkedDevice() {
    diaryRevisionWatcher?.stop(); deviceController?.stop();
    linkedCache.clear();
    browserStorage.removeItem(ONBOARDING_KEY);
    (studentStorage || browserStorage).removeItem("schoolpp_empty_schoolPlusPlus_journalEntries");
    (studentStorage || browserStorage).removeItem("schoolpp_diary_changes_v1");
    studentStorage?.invalidate();
    window.history.replaceState(null, "", "#connect/mobile");
    window.location.reload();
  }

  function init() {
    if (publicDemo) {
      dashboardScreen.querySelectorAll("[data-open-support], #logoutBtn, #studentProfileLogout").forEach((button) => { button.style.display = "none"; });
      const notice = document.createElement("p");
      notice.className = "ios-preview-notice";
      notice.textContent = "Демо-дневник · учебные данные вымышлены";
      dashboardScreen.prepend(notice);
    }
    if (!publicDemo && androidApp && deviceAccess.role !== "linked") {
      const update = document.getElementById("studentAndroidSync");
      if (update) { update.href = ANDROID_SYNC_LINK; update.hidden = false; }
    } else if (userscriptDiary && deviceAccess.role !== "linked" && !iosPreview) {
      const update = document.getElementById("studentSyncButton");
      const syncStatus = document.getElementById("studentSyncStatus");
      const synchronize = () => void transitionToUserscriptSync(window, new URL("userscripts-sync.html", window.location.href).href);
      if (update) { update.hidden = false; update.addEventListener("click", synchronize); }
      if (userscriptDiary.cloudPending) {
        if (syncStatus) { syncStatus.hidden = false; syncStatus.textContent = "Дневник сохранён на телефоне. Ожидаем подтверждение сервера…"; }
        void createUserscriptImporter({ services, storage: browserStorage }).retryUpload(userscriptOwner.id).then((saved) => {
          if (syncStatus) { syncStatus.hidden = saved; syncStatus.textContent = saved ? "" : "Дневник доступен на телефоне. Сохранение на сервере можно повторить кнопкой синхронизации."; }
        }).catch((error) => { if (syncStatus) syncStatus.textContent = requiresFreshDiarySync(error) ? error.message : "Дневник доступен на телефоне. Для сохранения на сервере проверь соединение."; });
      }
      createUserscriptAutoSync({
        windowRef: window, ownerId: userscriptOwner.id,
        getCache: () => readUserscriptDiary(browserStorage, userscriptOwner.id), onSync: synchronize,
      }).start();
    }
    if (iosPreview) {
      const notice = document.createElement("p");
      notice.className = "ios-preview-notice";
      notice.textContent = "Тест данных с iPhone · данные на сервере не изменяются. ";
      const back = document.createElement("a");
      back.href = new URL("ios-setup.html#iosFullTest", window.location.href).href;
      if (iosPreview.snapshot.import?.transport === "userscript-test") {
        back.href = new URL("userscripts-setup.html", window.location.href).href;
        const update = document.createElement("button");
        update.type = "button";
        update.className = "onboarding-secondary";
        update.textContent = "Обновить данные с iPhone";
        update.addEventListener("click", () => { window.location.href = new URL("userscripts-setup.html?sync=1", window.location.href).href; });
        notice.append(update, document.createTextNode(" "));
      }
      back.textContent = "Вернуться к проверке";
      notice.append(back);
      dashboardScreen.prepend(notice);
    }
    if ("scrollRestoration" in window.history) {
      window.history.scrollRestoration = "manual";
    }
    themeController.load();
    connectionController.bind();
    studentDashboardController.bind();
    profileController.bind();
    bindEvents();

    const savedUser = syncedStudent || accounts[0];
    if (savedUser) {
      appRouteReady = true;
      const initialRoute = readRoute();
      const initialSection =
        initialRoute.area === "app" ? initialRoute.page : "diary";
      writeRoute("app", initialSection, true);
      showAppForUser(savedUser, initialSection);
      if (!publicDemo && import.meta.env.DEV && analyticsPreview && relayParams.get("surveyDemo") === "1") {
        void import("./dev/survey-diary-demo.js").then(({ mountSurveyDiaryDemo }) => mountSurveyDiaryDemo(document));
      }
    } else {
      returnToOnboarding();
    }
  }

  function bindEvents() {
    cancelLogoutBtn.addEventListener("click", () => closeModal(logoutModal));
    confirmLogoutBtn.addEventListener("click", logout);
    document.querySelectorAll("[data-close-modal]").forEach((button) => {
      button.addEventListener("click", () => {
        closeModal(document.getElementById(button.dataset.closeModal));
      });
    });

    document.querySelectorAll(".modal-overlay").forEach((modal) => {
      modal.addEventListener("click", (event) => {
        if (event.target === modal) closeModal(modal);
      });
    });

    document.addEventListener("keydown", (event) => {
      modalController.handleKeydown(event);
    });
  }

  function t(key) {
    return TEXT[key] ?? key;
  }

  function showAppForUser(user, initialSection) {
    profileController.setUser(user);
    if (user?.role === "teacher") {
      showTeacherDashboard(user);
      return;
    }

    if (user?.role === "admin") {
      showAdminDashboard(user);
      return;
    }

    showStudentDashboard(user, initialSection);
  }

  function showStudentDashboard(user, initialSection) {
    destroyTeacherMode();
    studentDashboardController.show(user, initialSection, false);
    screenController.show(dashboardScreen);
    if (mode === "cloud" && services && !surveyInvitation) {
      const generation = ++surveyMountGeneration;
      void import("./js/survey-diary.js").then(({ mountDiarySurvey }) =>
        mountDiarySurvey({ root: document.body, services, signal: studentSession?.signal })
      ).then(invitation => {
        if (generation !== surveyMountGeneration) invitation?.destroy();
        else surveyInvitation = invitation;
      }).catch(() => { /* Survey availability must not block the diary. */ });
    }
    resetPageScroll();
  }

  function showTeacherDashboard(user) {
    studentDashboardController.destroy();
    teacherMode?.destroy();
    teacherMode = mountTeacherMode(teacherScreen, {
      user,
      model: diary,
      store: repositories.journal,
      onLogout: () => openModal(logoutModal),
      onThemeToggle: themeController.toggle,
      syncTheme: () => themeController.syncControl(teacherScreen),
      notify: notificationController.show,
    });
    screenController.show(teacherScreen);
    resetPageScroll();
  }

  function showAdminDashboard(user) {
    studentDashboardController.destroy();
    destroyTeacherMode();
    teacherScreen.innerHTML = `
      <header class="topbar teacher-topbar">
        <span class="brand-mark">SCHOOL++</span>
        <div class="topbar-actions">
          <button class="support-btn" type="button" data-open-support>
            <school-icon name="headset-outline" aria-hidden="true"></school-icon>
            <span>Поддержка</span>
          </button>
          <button class="theme-toggle" type="button" data-admin-theme>
            <span class="theme-icon"></span>
            <span class="theme-text"></span>
          </button>
          <button class="logout-btn" type="button" data-admin-logout>${t("logout")}</button>
        </div>
      </header>
      <main class="teacher-layout admin-placeholder" id="adminMainContent">
        <section class="teacher-hero">
          <div>
            <p class="card-label">Администратор</p>
            <h1>${escapeHtml(user.displayName || `${user.firstName || ""} ${user.lastName || ""}`.trim() || "Администратор")}</h1>
            <p>Панель администратора появится позже.</p>
          </div>
        </section>
      </main>
    `;
    const adminThemeButton = teacherScreen.querySelector("[data-admin-theme]");
    themeController.syncControl(adminThemeButton);
    adminThemeButton?.addEventListener("click", () => {
      themeController.toggle();
      themeController.syncControl(adminThemeButton);
    });
    teacherScreen.querySelector("[data-admin-logout]")?.addEventListener("click", () => openModal(logoutModal));
    screenController.show(teacherScreen);
    resetPageScroll();
  }

  function destroyTeacherMode() {
    teacherMode?.destroy();
    teacherMode = null;
  }

  function resetPageScroll() {
    window.scrollTo({ top: 0, left: 0, behavior: "auto" });
  }

  function logout() {
    profileController.setUser(null);
    closeModal(logoutModal);
    returnToOnboarding();
  }

  function returnToOnboarding() {
    surveyMountGeneration++;
    surveyInvitation?.destroy();
    surveyInvitation = null;
    if (iosPreview) {
      const setup = iosPreview.snapshot.import?.transport === "userscript-test"
        ? "userscripts-setup.html"
        : "ios-setup.html#iosFullTest";
      window.location.href = new URL(setup, window.location.href).href;
      return;
    }
    try {
      window.localStorage.removeItem(ONBOARDING_KEY);
    } catch {
      /* Reload still returns to the current connection flow. */
    }
    window.location.reload();
  }

  async function loadAppData() {
    if (publicDemo) return createAnalyticsPreviewData(SCHOOL_DIARY, SCHOOL_DATA, { publicDemo });
    if (iosPreview) return { ...iosPreview.data, rawSnapshot: iosPreview.snapshot, hasSyncedData: true };
    if (mode === "local" && relayParams.get("preview") === "analytics") return createAnalyticsPreviewData(SCHOOL_DIARY, SCHOOL_DATA);
    if (deviceAccess.role === "linked") {
      const cached = linkedCache.read(authUser?.id);
      const saved = cached?.snapshot || await services.devices.readLinked();
      const imported = adaptESchoolsSnapshot(saved?.payload);
      if (imported?.diary?.weeks?.length) return { ...imported, rawSnapshot: saved.payload, sharedChanges: saved.changes || [], hasSyncedData: true, cloudUpdatedAt: saved.updated_at };
      throw new Error("Не удалось загрузить подключённый дневник.");
    }
    if (userscriptDiary) return { ...userscriptDiary.data, rawSnapshot: userscriptDiary.snapshot, hasSyncedData: true };
    if (diaryNetworkEnabled) {
      startupDiaryLoadReady = ensureCloudUser().then((owner) => {
        if (startupHistoryCancelled) return null;
        return createStartupDiaryLoad({
          repository: services.diary, auth: services.auth, ownerId: owner.id,
        });
      });
    }
    const savedDiaryPromise =
      diaryNetworkEnabled
        ? settleWithin(
            startupDiaryLoadReady.then((load) => load?.snapshot),
            5_000,
            null,
          ).catch((error) => {
            console.warn("Не удалось загрузить сохранённый дневник.", error);
            return null;
          })
        : Promise.resolve(null);
    try {
      const snapshot = androidApp ? null : await requestStartupExtensionSnapshot(window);
      if (snapshot) {
        if (diaryNetworkEnabled) {
          void (async () => {
            try {
              const cloudUser = await settleWithin(ensureCloudUser(), 5_000, null);
              if (!cloudUser) return;
              await services.diary.save(snapshot, { expectedOwner: cloudUser.id, signal: studentSession?.signal });
              void reportActivity("sync_received");
              notifyExtensionImported(window);
            } catch (error) {
              console.warn("Не удалось сохранить данные расширения в облаке.", error);
              showDiarySaveFailure(error);
            }
          })();
        }
        const imported = adaptESchoolsSnapshot(snapshot);
        if (imported?.diary?.weeks?.length)
          return { ...imported, rawSnapshot: snapshot, hasSyncedData: true };
      }
    } catch (error) {
      console.warn("Не удалось получить данные расширения.", error);
    }
    if (diaryNetworkEnabled) {
      const saved = await savedDiaryPromise;
      try {
        const imported = adaptESchoolsSnapshot(saved?.payload);
        if (imported?.diary?.weeks?.length)
          return { ...imported, rawSnapshot: saved.payload, sharedChanges: saved.changes || [], hasSyncedData: true, cloudUpdatedAt: saved.updated_at };
      } catch (error) {
        console.warn("Не удалось разобрать сохранённый дневник.", error);
      }
    }
    return {
      ...createLocalPreviewData(SCHOOL_DIARY, SCHOOL_DATA),
      hasSyncedData: false,
    };
  }

  function normalizeUsers(users = []) {
    return users.filter(Boolean).map((user) => {
      const id = user.id || user.userId;
      return { ...user, id, userId: user.userId || id };
    });
  }

  function importJournalEntries(store, entries = []) {
    if (typeof store.saveJournalEntries === "function") {
      store.saveJournalEntries(entries);
      return;
    }
    entries.forEach((entry) => store.saveJournalEntry(entry));
  }
});
