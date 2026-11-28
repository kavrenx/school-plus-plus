import { DAY_ORDER, TEXT } from "./app-config.js";
import { capitalize, createDateTools } from "./date-tools.js";
import { getLessonWord, renderDiaryTable } from "./diary-view.js";
import { escapeHtml } from "./ui-utils.js";
import { getStudentSubjects, getSubjectResult } from "./achievement-model.js";
import {
  renderAchievementTable,
  renderSubjectDetails,
  renderGradeOptions,
  renderTrialGrades,
  renderProjection,
} from "./achievement-view.js";
import { calculateGradeOptions, projectGrades } from "./subject-analytics.js";
import { createSubjectHelp } from "./subject-help.js";
import {
  renderDiaryChanges,
  renderDiaryChangeGroups,
} from "./diary-changes.js";
import { getCurrentResultPeriod, getResultColumns } from "./result-periods.js";
import {
  completeAcademicWeeks,
  findWeekForDate,
  getInstructionWeekRange,
  isInstructionDate,
  shortAcademicYear,
  termLabel,
} from "./academic-navigation.js";
import { renderStudentSchedule } from "./student-schedule.js";
import {
  requestExtensionLessonMaterials,
  requestExtensionMaterial,
} from "./extension-import.js";
import {
  ATTENDANCE_STATUS,
  resolveLessonProgress,
  resolveStudentAttendance,
} from "./teacher-journal-model.js";

function createStudentDashboardController({
  root,
  diary,
  translate,
  onLogout,
  onThemeToggle,
  journalStore,
  now = () => new Date(),
  onSectionChange = () => {},
  coverageNotice = "",
  changeTracker = null,
  readOnlyDevice = false,
  extensionMaterialsAvailable = true,
  subjectHelpStorage = null,
  subjectHelpRevision = 0,
  subjectHelpIncludeSeen = true,
}) {
  diary.weeks = completeAcademicWeeks(diary.weeks, diary.school.academicYear);
  const year = diary.school.academicYear;
  const elements = {
    themeToggle: root.getElementById("themeToggle"),
    logoutButton: root.getElementById("logoutBtn"),
    heroEyebrow: root.getElementById("heroEyebrow"),
    heroTitle: root.getElementById("heroTitle"),
    heroDescription: root.getElementById("heroDescription"),
    studentFullName: root.getElementById("studentFullName"),
    studentClassButton: root.getElementById("studentClassBtn"),
    teacherName: root.getElementById("teacherName"),
    accountEmail: root.getElementById("accountEmail"),
    accountPhone: root.getElementById("accountPhone"),
    accountDisclosure: root.getElementById("accountDisclosure"),
    profileDisclosure: root.getElementById("studentProfileDisclosure"),
    yearLabel: root.getElementById("studentYearLabel"),
    weekRangeTitle: root.getElementById("weekRangeTitle"),
    termSelect: root.getElementById("studentTermSelect"),
    previousWeekButton: root.getElementById("prevWeekBtn"),
    nextWeekButton: root.getElementById("nextWeekBtn"),
    dayTabs: root.getElementById("dayTabs"),
    diaryPanel: root.getElementById("diaryPanel"),
    diaryTitle: root.getElementById("diaryTitle"),
    diaryTableWrap: root.getElementById("diaryTableWrap"),
    journalMain: root.querySelector(".journal-main"),
    selectedDayNote: root.getElementById("selectedDayNote"),
  };
  const mobileLayout = root.defaultView?.matchMedia?.(
    "(max-width: 560px), (max-height: 560px) and (orientation: landscape) and (max-width: 950px)",
  );
  const compactProfileLayout = root.defaultView?.matchMedia?.(
    "(max-width: 760px), (max-height: 560px) and (orientation: landscape) and (max-width: 950px)",
  );
  const {
    formatIsoDateLong,
    formatIsoWeekday,
    formatWeekRange,
    getDayKeyByIsoDate,
    getIsoDateForDay,
    getSchoolDateIso,
    isIsoDateInRange,
  } = createDateTools({
    dayOrder: DAY_ORDER,
    months: TEXT.months,
    weekdays: TEXT.weekdays,
    weekdaysShort: TEXT.weekdaysShort,
    locale: diary.school?.locale,
    timeZone: diary.school?.timezone,
  });
  const initialDate = getSchoolDateIso(now());
  const terms = diary.school?.academicYear?.terms || [];
  let selectedTermId = findInitialTermId(terms, initialDate);
  let termWeekIndexes = getWeekIndexesForTerm(
    diary.weeks,
    terms.find((term) => term.id === selectedTermId),
  );
  let selectedWeekIndex = findInitialWeekIndexForTerm(
    diary.weeks,
    termWeekIndexes,
    initialDate,
  );
  if (selectedWeekIndex < 0) {
    selectedWeekIndex = findInitialWeekIndex(diary.weeks, initialDate);
  }
  const actualWeek = findWeekForDate(diary.weeks, initialDate, year);
  const actualTerm = terms.find(
    (term) => term.startsOn <= initialDate && initialDate <= term.endsOn,
  );
  if (actualWeek >= 0) {
    selectedWeekIndex = actualWeek;
    if (actualTerm) {
      selectedTermId = actualTerm.id;
      termWeekIndexes = getWeekIndexesForTerm(diary.weeks, actualTerm);
    } else termWeekIndexes = [actualWeek];
  }
  let selectedDayKey = findInitialDayKey(
    diary.weeks[selectedWeekIndex],
    initialDate,
    getDayKeyByIsoDate(initialDate),
  );
  let currentUser = null;
  let selectedSection = "diary";
  let scheduleTab = "bells";
  let selectedSubjectId = "";
  let selectedSubjectPeriod = null;
  let selectedSubjectTermId = "";
  let selectedSubjectTab = "calculation";
  let subjectGuideStep = null;
  const subjectHelp = subjectHelpStorage && createSubjectHelp(root, subjectHelpStorage, subjectHelpRevision, subjectHelpIncludeSeen);
  let pausedSubjectGuide = null;
  const returnToSubjectGuide = root.getElementById("returnToSubjectGuide");
  let selectedGoalPlan = null;
  const subjectCalculations = new Map();
  let subjectDetailOpener = null;
  const extensionMaterialsByLesson = new Map();
  const requestedMaterialLessons = new Set();
  const achievementPanel = root.getElementById("studentAchievements");
  const subjectPanel = root.getElementById("studentSubjectPanel");
  const changesPanel = root.getElementById("studentChangesPanel");
  const changesButton = root.getElementById("studentChangesButton");
  const changesCount = root.getElementById("studentChangesCount");
  let displayedChanges = { changes: [] };
  let changesStatus = "ready";
  const changeExpandedDays = new Map();
  const diaryButton = root.getElementById("studentDiaryButton");
  const achievementButton = root.getElementById("studentAchievementsButton");
  const schedulePanel = root.getElementById("studentSchedule");
  const scheduleButton = root.getElementById("studentScheduleButton");
  const profileButton = root.getElementById("studentProfileButton");
  const currentWeekButton = root.getElementById("studentCurrentWeek");
  const datePicker = root.getElementById("studentDatePicker");
  const calendarButton = root.getElementById("studentCalendarButton");
  const calendarPopover = root.getElementById("studentCalendarPopover");
  const calendarGrid = root.getElementById("studentCalendarGrid");
  const calendarMonthLabel = root.getElementById("studentCalendarMonth");
  const calendarPrevious = root.getElementById("studentCalendarPrevious");
  const calendarNext = root.getElementById("studentCalendarNext");
  let calendarMonth = `${initialDate.slice(0, 7)}-01`;
  if (datePicker) {
    datePicker.min = terms[0]?.startsOn || year.startsOn;
    datePicker.max = terms.at(-1)?.endsOn || year.endsOn;
  }

  function showSection(section = "diary", announce = true) {
    closeChanges(false);
    if (!["diary", "schedule", "results", "profile"].includes(section)) section = "diary";
    if (section === "profile" && !compactProfileLayout?.matches) section = "diary";
    const previousSection = selectedSection;
    if (previousSection !== section) {
      toggleCalendar(false);
      subjectHelp?.leaveSection();
    }
    if (previousSection !== section && selectedSubjectId)
      closeSubjectDetails(false);
    selectedSection = section;
    const achievements = section === "results";
    const schedule = section === "schedule";
    const profile = section === "profile";
    root.querySelector(".journal-shell")?.classList.toggle("is-profile-section", profile);
    if (elements.profileDisclosure) elements.profileDisclosure.open = profile || !compactProfileLayout?.matches;
    if (!achievementPanel) return;
    achievementPanel.hidden = !achievements;
    if (schedulePanel) schedulePanel.hidden = !schedule;
    elements.diaryPanel.hidden = section !== "diary";
    root.querySelector(".week-switcher").hidden = section !== "diary";
    diaryButton.setAttribute("aria-pressed", String(section === "diary"));
    achievementButton.setAttribute("aria-pressed", String(achievements));
    scheduleButton?.setAttribute("aria-pressed", String(schedule));
    profileButton?.setAttribute("aria-pressed", String(profile));
    diaryButton?.parentElement.style.setProperty(
      "--active-section",
      String(["diary", "schedule", "results", "profile"].indexOf(section)),
    );
    if (section !== "diary") {
      elements.journalMain?.classList.remove("is-empty-day", "is-quiet-empty");
      if (achievements) renderAchievements();
      else if (schedule) renderSchedule();
    } else renderDiary();
    if (previousSection !== section) animateSection(section);
    if (announce && previousSection !== section && compactProfileLayout?.matches) {
      (profile ? root.querySelector(".student-sidebar") : elements.journalMain)?.scrollIntoView?.({ behavior: root.defaultView?.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
    }
    if (announce) onSectionChange(section);
  }

  let sectionAnimations = [];
  function animateSection(section) {
    sectionAnimations.forEach((animation) => animation.cancel());
    sectionAnimations = [];
    if (
      root.defaultView?.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const panels =
      section === "diary"
        ? [root.querySelector(".week-switcher"), elements.diaryPanel]
        : [section === "profile" ? root.querySelector(".student-sidebar") : section === "schedule" ? schedulePanel : achievementPanel];
    const frames = selectedSubjectId || compactProfileLayout?.matches
      ? [{ opacity: 0 }, { opacity: 1 }]
      : [{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "translateY(0)" }];
    panels.forEach((panel) => {
      const animation = panel?.animate?.(
        frames,
        { duration: 230, easing: "cubic-bezier(.2,.7,.2,1)" },
      );
      if (animation) {
        animation.finished?.catch(() => {});
        sectionAnimations.push(animation);
      }
    });
  }

  function getSubjectResults() {
    const studentId = currentUser?.id || currentUser?.userId;
    return getStudentSubjects(diary, studentId).map((assignment) =>
      getSubjectResult(diary, journalStore, assignment, studentId),
    );
  }

  function renderAchievements() {
    const studentId = currentUser?.id || currentUser?.userId;
    const results = getSubjectResults();
    const behavior = Object.fromEntries(
      getResultColumns(year).map((column) => [
        column.id,
        journalStore.getTermGrade(column.id, "behavior", studentId)?.value ||
          "",
      ]),
    );
    achievementPanel.innerHTML = renderAchievementTable(
      results,
      year,
      behavior,
    );
    showSubjectHint();
    if (selectedSubjectId) renderSubjectPanel(false, results);
  }

  function renderSubjectPanel(focus = false, results = getSubjectResults()) {
    const previousDrawer = subjectPanel.querySelector(".subject-detail-drawer");
    const detailWasOpen = Boolean(previousDrawer);
    const scrollTop = previousDrawer?.scrollTop || 0;
    const selectedResult = results.find(
      (result) => result.assignment.id === selectedSubjectId,
    );
    selectedSubjectPeriod = selectedResult
      ? getCurrentResultPeriod(
          selectedResult,
          year,
          selectedSubjectTermId ||
            findInitialTermId(terms, getSchoolDateIso(now())),
          getSchoolDateIso(now()),
        )
      : null;
    if (selectedResult && selectedSubjectPeriod) {
      if (focus && subjectGuideStep == null && subjectHelp?.openGuide(selectedSection)) subjectGuideStep = 0;
      selectedSubjectTermId ||= findInitialTermId(
        terms,
        getSchoolDateIso(now()),
      );
      const choices = terms
        .map((term) => {
          const choice = getCurrentResultPeriod(
            selectedResult,
            year,
            term.id,
            getSchoolDateIso(now()),
          );
          return {
            id: term.id,
            title: choice?.title,
            columnId: choice?.column.id,
          };
        })
        .filter(
          (choice, index, all) =>
            choice.title &&
            all.findIndex((item) => item.columnId === choice.columnId) ===
              index,
        );
      const selectedChoice = choices.find(
        (choice) => choice.columnId === selectedSubjectPeriod.column.id,
      );
      const state = getSubjectCalculation();
      const periodTerms = terms.filter((term) =>
        selectedSubjectPeriod.column.termIds.includes(term.id),
      );
      const today = getSchoolDateIso(now());
      const periodStatus =
        periodTerms[0]?.startsOn > today
          ? "Период ещё не начался"
          : periodTerms.at(-1)?.endsOn < today
            ? "Период завершён"
            : "Период ещё не завершён";
      selectedGoalPlan = calculateGradeOptions(
        selectedSubjectPeriod.grades,
        state.target,
        selectedSubjectPeriod.remainingLessons.length,
        state.mode,
      );
      subjectPanel.innerHTML = renderSubjectDetails(
        selectedResult,
        selectedSubjectPeriod,
        {
          formatIsoDateLong,
        },
        {
          ...state,
          animate: !detailWasOpen,
          tab: selectedSubjectTab,
          guideStep: subjectGuideStep,
          periodChoices: choices,
          termId: selectedChoice?.id,
          coverageNotice,
          periodStatus,
          goalHtml: renderGradeOptions(selectedGoalPlan),
          trialHtml: renderTrialGrades(state.trial),
          projectionHtml: renderProjection(
            projectGrades(selectedSubjectPeriod.grades, state.trial),
            selectedSubjectPeriod.remainingLessons.length,
          ),
        },
      );
      if (detailWasOpen) subjectPanel.querySelector(".subject-detail-drawer").scrollTop = scrollTop;
      root.body?.classList.add("subject-detail-open");
      if (focus) subjectPanel.querySelector(subjectGuideStep == null
        ? "[data-subject-detail-heading]"
        : "#subjectHelpGuideTitle")?.focus({ preventScroll: true });
    } else closeSubjectDetails(false);
  }

  function openSubjectDetails(subjectId, opener) {
    closeChanges(false);
    toggleCalendar(false);
    subjectDetailOpener = opener;
    selectedSubjectId = subjectId;
    const resume = pausedSubjectGuide?.subjectId === subjectId ? pausedSubjectGuide : null;
    if (resume) {
      pausedSubjectGuide = null;
      if (returnToSubjectGuide) returnToSubjectGuide.hidden = true;
    }
    selectedSubjectTermId = resume?.termId || "";
    selectedSubjectTab = resume?.tab || "calculation";
    subjectGuideStep = resume?.step ?? null;
    renderSubjectPanel(true);
  }

  function getSubjectCalculation() {
    const key = `${selectedSubjectId}:${selectedSubjectPeriod?.column?.id}`;
    if (!subjectCalculations.has(key))
      subjectCalculations.set(key, { target: 9, mode: "rounded", trial: [] });
    return subjectCalculations.get(key);
  }

  function refreshSubjectCalculation() {
    if (!selectedSubjectPeriod) return;
    const state = getSubjectCalculation();
    const input = subjectPanel.querySelector("[data-grade-goal]");
    if (!input) return;
    state.target = input.value;
    state.mode = "rounded";
    selectedGoalPlan = calculateGradeOptions(
      selectedSubjectPeriod.grades,
      state.target,
      selectedSubjectPeriod.remainingLessons.length,
      state.mode,
    );
    subjectPanel.querySelector("[data-grade-goal-result]").innerHTML =
      renderGradeOptions(selectedGoalPlan);
  }

  function refreshTrial() {
    const state = getSubjectCalculation();
    subjectPanel.querySelector("[data-trial-grades]").innerHTML =
      renderTrialGrades(state.trial);
    subjectPanel.querySelector("[data-trial-result]").innerHTML =
      renderProjection(
        projectGrades(selectedSubjectPeriod.grades, state.trial),
        selectedSubjectPeriod.remainingLessons.length,
      );
    subjectPanel.querySelector("[data-trial-add]").disabled =
      state.trial.length >= 100;
  }

  function closeSubjectDetails(restoreFocus = true) {
    const opener = subjectDetailOpener;
    const subjectId = selectedSubjectId;
    selectedSubjectId = "";
    selectedSubjectPeriod = null;
    selectedSubjectTermId = "";
    selectedSubjectTab = "calculation";
    subjectGuideStep = null;
    subjectDetailOpener = null;
    subjectPanel.innerHTML = "";
    if (changesPanel?.hidden !== false) root.body?.classList.remove("subject-detail-open");
    if (restoreFocus) {
      const fallback = opener?.dataset.diarySubject
        ? [...elements.diaryTableWrap.querySelectorAll("[data-diary-subject]")].find((button) => button.dataset.diarySubject === opener.dataset.diarySubject)
        : [...achievementPanel.querySelectorAll("[data-achievement-subject]")].find((button) => button.dataset.achievementSubject === subjectId);
      (opener?.isConnected && !opener.hidden ? opener : fallback || elements.diaryTitle)?.focus({ preventScroll: true });
      showSubjectHint();
    }
  }

  function handleAchievementClick(event) {
    if (event.target.closest(".subject-chart-point")) { handleChartTooltip(event); return; }
    const tooltip = subjectPanel.querySelector(".subject-chart-tooltip");
    if (tooltip) tooltip.hidden = true;
    const subject = event.target.closest("[data-achievement-subject]");
    if (subject) {
      openSubjectDetails(subject.dataset.achievementSubject, subject);
      return;
    }
    if (event.target.closest("[data-subject-guide-next]")) {
      subjectGuideStep += 1;
      selectedSubjectTab = subjectGuideStep === 2 ? "statistics" : "calculation";
      renderSubjectPanel();
      subjectPanel.querySelector("#subjectHelpGuideTitle")?.focus();
      return;
    }
    if (event.target.closest("[data-subject-guide-dismiss]")) {
      subjectGuideStep = null;
      subjectPanel.querySelector(".subject-help-guide")?.remove();
      subjectPanel.querySelector("[data-subject-detail-heading]")?.focus({ preventScroll: true });
      return;
    }
    const tab = event.target.closest("[data-subject-tab]");
    if (tab) {
      const tooltip = subjectPanel.querySelector(".subject-chart-tooltip");
      if (tooltip) tooltip.hidden = true;
      selectedSubjectTab = tab.dataset.subjectTab;
      subjectPanel
        .querySelectorAll("[data-subject-tab]")
        .forEach((button) => {
          const active = button.dataset.subjectTab === selectedSubjectTab;
          button.setAttribute("aria-selected", String(active));
          button.tabIndex = active ? 0 : -1;
        });
      subjectPanel.querySelector("#subjectStatisticsPanel").hidden =
        selectedSubjectTab !== "statistics";
      subjectPanel.querySelector("#subjectCalculationPanel").hidden =
        selectedSubjectTab !== "calculation";
      return;
    }
    const more = event.target.closest("[data-goal-more]");
    if (more) {
      const expanded = more.getAttribute("aria-expanded") !== "true";
      more.setAttribute("aria-expanded", String(expanded));
      more.querySelector("span").textContent = expanded
        ? "Скрыть варианты"
        : "Показать больше";
      const list = subjectPanel.querySelector("#gradeOptionsMore");
      list.classList.toggle("is-expanded", expanded);
      list.setAttribute("aria-hidden", String(!expanded));
      list.toggleAttribute("inert", !expanded);
      return;
    }
    const date = event.target.closest("[data-subject-date]");
    if (date) {
      if (subjectGuideStep != null) {
        pausedSubjectGuide = { subjectId: selectedSubjectId, step: subjectGuideStep, termId: selectedSubjectTermId, tab: selectedSubjectTab };
        if (returnToSubjectGuide) returnToSubjectGuide.hidden = false;
      }
      closeSubjectDetails(false);
      goToDate(date.dataset.subjectDate);
      elements.diaryTitle?.focus();
      return;
    }
    if (selectedSubjectPeriod) {
      const state = getSubjectCalculation();
      const option = event.target.closest("[data-trial-option]");
      const remove = event.target.closest("[data-trial-remove]");
      if (option)
        state.trial = [
          ...(selectedGoalPlan?.options[Number(option.dataset.trialOption)]
            ?.grades || []),
        ];
      else if (remove)
        state.trial.splice(Number(remove.dataset.trialRemove), 1);
      else if (event.target.closest("[data-trial-add]")) {
        if (state.trial.length < 100)
          state.trial.push(
            Number(subjectPanel.querySelector("[data-trial-grade]").value),
          );
      } else if (event.target.closest("[data-trial-clear]")) state.trial = [];
      else if (event.target.closest("[data-achievement-back]")) {
        closeSubjectDetails();
        return;
      } else return;
      refreshTrial();
      if (option) revealTrial();
    }
    if (event.target.closest("[data-achievement-back]")) closeSubjectDetails();
  }

  let trialHighlightTimer;
  function revealTrial() {
    const sandbox = subjectPanel.querySelector(".grade-sandbox");
    const drawer = subjectPanel.querySelector(".subject-detail-drawer");
    if (!sandbox || !drawer) return;
    const reduced = root.defaultView?.matchMedia?.(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    drawer.scrollTo?.({
      top: Math.max(0, sandbox.offsetTop - 24),
      behavior: reduced ? "instant" : "smooth",
    });
    sandbox.querySelector("h3")?.setAttribute("tabindex", "-1");
    sandbox.querySelector("h3")?.focus({ preventScroll: true });
    root.defaultView?.clearTimeout(trialHighlightTimer);
    sandbox.classList.add("is-trial-highlight");
    trialHighlightTimer = root.defaultView?.setTimeout(
      () => sandbox.classList.remove("is-trial-highlight"),
      1300,
    );
  }

  function handleChartTooltip(event) {
    const point = event.target.closest?.(".subject-chart-point");
    if (!point) return;
    const chart = point.closest(".subject-chart");
    const tooltip = chart.querySelector(".subject-chart-tooltip");
    if (["pointerout", "focusout"].includes(event.type)) {
      if (event.pointerType !== "touch" && !point.contains(event.relatedTarget)) tooltip.hidden = true;
      return;
    }
    tooltip.querySelector("[data-tooltip-date]").textContent =
      point.dataset.chartDate;
    tooltip.querySelector("[data-tooltip-grades]").textContent =
      `Отметки: ${point.dataset.chartGrades}`;
    tooltip.querySelector("[data-tooltip-average]").textContent =
      `Средний: ${point.dataset.chartAverage}`;
    tooltip.hidden = false;
    const area = chart.getBoundingClientRect();
    const bounds = point.getBoundingClientRect();
    const tip = tooltip.getBoundingClientRect();
    tooltip.style.left = `${Math.max(0, Math.min(area.width - tip.width, bounds.left + bounds.width / 2 - area.left - tip.width / 2))}px`;
    const above = bounds.top - area.top - tip.height - 10;
    tooltip.style.top = `${above >= 0 ? above : bounds.bottom - area.top + 10}px`;
  }

  function handleAchievementSubmit(event) {
    const form = event.target.closest("[data-grade-goal-form]");
    if (!form || !selectedSubjectPeriod) return;
    event.preventDefault();
    refreshSubjectCalculation();
  }

  function handleAchievementKeydown(event) {
    if (event.target.closest?.(".subject-chart-point") && ["Enter", " "].includes(event.key)) { event.preventDefault(); handleChartTooltip(event); return; }
    if (changesPanel && !changesPanel.hidden) {
      if (event.key === "Escape") {
        const input = changesPanel.querySelector("[data-changes-search-input]");
        if (input?.value) {
          event.preventDefault();
          input.value = "";
          refreshChangeSearch();
        } else closeChanges();
      }
      if (event.key === "Tab") {
        const items = [
          ...changesPanel.querySelectorAll(
            ".diary-changes-drawer button, .diary-changes-drawer input",
          ),
        ].filter((item) => !item.closest("[hidden], [inert]"));
        const first = items[0],
          last = items.at(-1);
        if (
          event.shiftKey &&
          (root.activeElement === first ||
            root.activeElement?.id === "diaryChangesTitle")
        ) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && root.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
      return;
    }
    if (event.key === "Escape" && selectedSubjectId) closeSubjectDetails();
    if (!selectedSubjectId) return;
    const tab = event.target.closest?.("[data-subject-tab]");
    if (tab && ["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      const name =
        event.key === "Home"
          ? "calculation"
          : event.key === "End"
            ? "statistics"
            : tab.dataset.subjectTab === "statistics"
              ? "calculation"
              : "statistics";
      const next = subjectPanel.querySelector(
        `[data-subject-tab="${name}"]`,
      );
      next.click();
      next.focus();
    }
    if (event.key === "Tab") {
      const drawer = subjectPanel.querySelector(".subject-detail-drawer");
      const focusable = [
        ...drawer.querySelectorAll(
          'button:not(:disabled), select, input, [tabindex="0"]',
        ),
      ].filter((element) => !element.closest("[hidden]"));
      const first = focusable[0];
      const last = focusable.at(-1);
      if (
        event.shiftKey &&
        (root.activeElement === first ||
          root.activeElement?.matches("[data-subject-detail-heading]"))
      ) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && root.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    }
  }

  function updateChangesCount() {
    const count =
      changeTracker?.getState().changes.filter((change) => !change.read)
        .length || 0;
    if (changesCount) {
      changesCount.textContent = count > 9 ? "9+" : String(count);
      changesCount.setAttribute("aria-label", `Новых изменений: ${count}`);
      changesCount.hidden = !count;
    }
  }

  function closeChanges(restoreFocus = true) {
    if (!changesPanel || changesPanel.hidden) return;
    changesPanel.hidden = true;
    changesPanel.innerHTML = "";
    displayedChanges = { changes: [] };
    changeExpandedDays.clear();
    root.body?.classList.remove("subject-detail-open");
    if (restoreFocus) changesButton?.focus();
  }

  function showChanges() {
    if (!changesPanel) return;
    if (selectedSubjectId) closeSubjectDetails(false);
    displayedChanges = changeTracker?.getState() || { changes: [] };
    changeExpandedDays.clear();
    changesPanel.innerHTML = renderDiaryChanges(
      displayedChanges,
      formatIsoDateLong,
      changeGroupOptions(),
    );
    changesPanel.hidden = false;
    root.body?.classList.add("subject-detail-open");
    changesPanel.querySelector("#diaryChangesTitle")?.focus();
    changeTracker?.markRead();
    updateChangesCount();
  }

  function changeGroupOptions() {
    return {
      status: changesStatus,
      today: getSchoolDateIso(now()),
      timeZone: diary.school.timezone || "Europe/Minsk",
      expandedDays: changeExpandedDays,
      query:
        changesPanel.querySelector("[data-changes-search-input]")?.value || "",
    };
  }

  function updateChangeSearchAppearance() {
    const input = changesPanel.querySelector("[data-changes-search-input]");
    if (!input) return;
    const field = input.closest(".diary-changes-search");
    const active = Boolean(input.value) || field.contains(root.activeElement);
    field.classList.toggle("is-active", active);
    field.querySelector("[data-changes-search-clear]").hidden = !input.value;
  }

  function refreshChangeSearch() {
    const results = changesPanel.querySelector("[data-changes-results]");
    if (!results) return;
    results.innerHTML = renderDiaryChangeGroups(
      displayedChanges,
      formatIsoDateLong,
      changeGroupOptions(),
    );
    updateChangeSearchAppearance();
  }

  function refreshChanges(status = "ready") {
    changesStatus = status;
    if (changesPanel && !changesPanel.hidden) {
      displayedChanges = changeTracker?.getState() || { changes: [] };
      refreshChangeSearch();
      changeTracker?.markRead();
    }
    updateChangesCount();
  }

  function renderSchedule() {
    if (schedulePanel && currentUser)
      schedulePanel.innerHTML = renderStudentSchedule(
        diary,
        currentUser,
        scheduleTab,
        { formatIsoDateLong },
      );
  }

  function goToDate(date) {
    const index = findWeekForDate(diary.weeks, date, year);
    if (index < 0) {
      const week = diary.weeks[selectedWeekIndex];
      if (datePicker && week) {
        datePicker.value = getIsoDateForDay(week.start, selectedDayKey);
      }
      return;
    }
    const selectedTerm = terms.find(
      (term) => term.startsOn <= date && date <= term.endsOn,
    );
    if (selectedTerm) {
      selectedTermId = selectedTerm.id;
      termWeekIndexes = getWeekIndexesForTerm(diary.weeks, selectedTerm);
    }
    selectedWeekIndex = index;
    selectedDayKey = getDayKeyByIsoDate(date);
    calendarMonth = `${date.slice(0, 7)}-01`;
    renderTermSelect();
    showSection("diary");
  }

  function toggleCalendar(force) {
    if (!calendarPopover || !calendarButton) return;
    const shouldOpen = force ?? calendarPopover.hidden;
    calendarPopover.hidden = !shouldOpen;
    calendarButton.setAttribute("aria-expanded", String(shouldOpen));
    if (shouldOpen) {
      calendarMonth = `${(datePicker?.value || initialDate).slice(0, 7)}-01`;
      renderCalendar();
      calendarPopover.querySelector("button:not(:disabled)")?.focus();
    }
  }

  function moveCalendarMonth(offset) {
    const [yearNumber, monthNumber] = calendarMonth.split("-").map(Number);
    const shifted = new Date(Date.UTC(yearNumber, monthNumber - 1 + offset, 1));
    calendarMonth = `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, "0")}-01`;
    renderCalendar();
  }

  function renderCalendar() {
    if (!calendarGrid || !calendarMonthLabel) return;
    const [yearNumber, monthNumber] = calendarMonth.split("-").map(Number);
    const monthStart = new Date(Date.UTC(yearNumber, monthNumber - 1, 1));
    const daysInMonth = new Date(
      Date.UTC(yearNumber, monthNumber, 0),
    ).getUTCDate();
    const leading = (monthStart.getUTCDay() + 6) % 7;
    calendarMonthLabel.textContent = monthStart.toLocaleDateString("ru-RU", {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    });
    const cells = Array.from(
      { length: leading },
      () => '<span class="student-calendar-blank" aria-hidden="true"></span>',
    );
    for (let day = 1; day <= daysInMonth; day += 1) {
      const date = `${yearNumber}-${String(monthNumber).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      const available = isInstructionDate(year, date);
      const selected = datePicker?.value === date;
      const label = new Date(`${date}T00:00:00Z`).toLocaleDateString("ru-RU", {
        day: "numeric",
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      });
      cells.push(
        `<button type="button" data-calendar-date="${date}" aria-label="${label}"${selected ? ' class="is-selected" aria-current="date"' : ""}${available ? "" : " disabled"}>${day}</button>`,
      );
    }
    calendarGrid.innerHTML = cells.join("");
    const minimumMonth = (datePicker?.min || year.startsOn).slice(0, 7);
    const maximumMonth = (datePicker?.max || year.endsOn).slice(0, 7);
    if (calendarPrevious)
      calendarPrevious.disabled = calendarMonth.slice(0, 7) <= minimumMonth;
    if (calendarNext)
      calendarNext.disabled = calendarMonth.slice(0, 7) >= maximumMonth;
  }

  function bind() {
    changesButton?.addEventListener("click", showChanges);
    changesPanel?.addEventListener("click", (event) => {
      if (event.target.closest("[data-changes-close]")) {
        closeChanges();
        return;
      }
      const day = event.target.closest("[data-change-day]");
      if (day) {
        const expanded = day.getAttribute("aria-expanded") !== "true";
        changeExpandedDays.set(day.dataset.changeDay, expanded);
        day.setAttribute("aria-expanded", String(expanded));
        const body = day
          .closest(".diary-change-day")
          .querySelector(".diary-change-day-body");
        body.classList.toggle("is-expanded", expanded);
        body.setAttribute("aria-hidden", String(!expanded));
        body.toggleAttribute("inert", !expanded);
        return;
      }
      const input = changesPanel.querySelector("[data-changes-search-input]");
      if (event.target.closest("[data-changes-search-clear]")) {
        input.value = "";
        refreshChangeSearch();
        input.focus();
        return;
      }
      if (event.target.closest(".diary-changes-search")) {
        input?.focus();
        return;
      }
      const date = event.target.closest("[data-change-date]");
      if (date) {
        closeChanges(false);
        goToDate(date.dataset.changeDate);
      }
    });
    changesPanel?.addEventListener("input", (event) => {
      if (event.target.matches("[data-changes-search-input]"))
        refreshChangeSearch();
    });
    for (const event of ["focusin", "focusout"])
      changesPanel?.addEventListener(event, updateChangeSearchAppearance);
    diaryButton?.addEventListener("click", () => showSection("diary"));
    achievementButton?.addEventListener("click", () => showSection("results"));
    scheduleButton?.addEventListener("click", () => showSection("schedule"));
    profileButton?.addEventListener("click", () => showSection("profile"));
    root.getElementById("studentProfileLogout")?.addEventListener("click", onLogout);
    datePicker?.addEventListener("change", () => goToDate(datePicker.value));
    calendarButton?.addEventListener("click", () => toggleCalendar());
    calendarPrevious?.addEventListener("click", () => moveCalendarMonth(-1));
    calendarNext?.addEventListener("click", () => moveCalendarMonth(1));
    calendarGrid?.addEventListener("click", (event) => {
      const target = event.target.closest("[data-calendar-date]");
      if (!target || target.disabled) return;
      if (datePicker) datePicker.value = target.dataset.calendarDate;
      goToDate(target.dataset.calendarDate);
      toggleCalendar(false);
    });
    currentWeekButton?.addEventListener("click", () =>
      goToDate(getSchoolDateIso(now())),
    );
    schedulePanel?.addEventListener("click", (event) => {
      const button = event.target.closest("[data-schedule-tab]");
      if (!button) return;
      scheduleTab = button.dataset.scheduleTab;
      renderSchedule();
      schedulePanel
        .querySelector(`[data-schedule-tab="${scheduleTab}"]`)
        ?.focus();
    });
    achievementPanel?.addEventListener("click", handleAchievementClick);
    returnToSubjectGuide?.addEventListener("click", () => {
      if (pausedSubjectGuide) openSubjectDetails(pausedSubjectGuide.subjectId, returnToSubjectGuide);
    });
    subjectPanel?.addEventListener("click", handleAchievementClick);
    subjectPanel?.addEventListener("submit", handleAchievementSubmit);
    for (const event of ["pointerover", "pointerout", "focusin", "focusout"])
      subjectPanel?.addEventListener(event, handleChartTooltip);
    subjectPanel?.addEventListener("input", (event) => {
      if (event.target.matches("[data-grade-goal]"))
        refreshSubjectCalculation();
    });
    subjectPanel?.addEventListener("change", (event) => {
      if (event.target.matches("[data-subject-period]")) {
        selectedSubjectTermId = event.target.value;
        renderSubjectPanel();
        subjectPanel.querySelector("[data-subject-period]")?.focus({ preventScroll: true });
      }
    });
    root.addEventListener("keydown", handleAchievementKeydown);
    elements.themeToggle.addEventListener("click", onThemeToggle);
    elements.logoutButton.addEventListener("click", onLogout);
    elements.previousWeekButton.addEventListener("click", () => moveWeek(-1));
    elements.nextWeekButton.addEventListener("click", () => moveWeek(1));
    elements.termSelect?.addEventListener("change", selectTerm);
    elements.diaryTableWrap.addEventListener("click", (event) => {
      const materialDownload = event.target.closest("[data-es-material]");
      if (materialDownload) {
        void downloadESchoolsMaterial(materialDownload);
        return;
      }
      const materialButton = event.target.closest("[data-material-toggle]");
      if (materialButton) {
        const popover = materialButton.parentElement?.querySelector(
          ".lesson-material-popover",
        );
        const shouldOpen = Boolean(popover?.hidden);
        elements.diaryTableWrap
          .querySelectorAll(".lesson-material-popover:not([hidden])")
          .forEach((item) => {
            item.hidden = true;
          });
        if (popover) popover.hidden = !shouldOpen;
        if (popover && shouldOpen)
          positionMaterialPopover(materialButton, popover);
        materialButton.setAttribute("aria-expanded", String(shouldOpen));
        return;
      }
      const button = event.target.closest("[data-diary-subject]");
      if (!button || !currentUser) return;
      const studentId = currentUser.id || currentUser.userId;
      const assignment = getStudentSubjects(diary, studentId).find(
        (item) =>
          (item.subjectId === button.dataset.diarySubject ||
            item.variants?.some(
              (variant) => variant.subjectId === button.dataset.diarySubject,
            )) &&
          (!button.dataset.diaryGroup ||
            !item.groupId ||
            item.groupId === button.dataset.diaryGroup),
      );
      if (!assignment) return;
      openSubjectDetails(assignment.id, button);
    });
    elements.dayTabs.addEventListener("click", (event) => {
      const button = event.target.closest(".day-tab");
      if (!button) return;
      selectDay(button.dataset.day, true);
    });
    elements.dayTabs.addEventListener("keydown", handleDayTabKeydown);
    root.addEventListener("click", handleDocumentClick);
    root.addEventListener("keydown", handleOverlayKeydown);
    mobileLayout?.addEventListener?.("change", syncAccountDisclosure);
    compactProfileLayout?.addEventListener?.("change", syncProfileDisclosure);
  }

  async function downloadESchoolsMaterial(button) {
    if (button.disabled) return;
    if (!extensionMaterialsAvailable) {
      const label = button.querySelector("span");
      const original = label?.textContent;
      if (label) label.textContent = "Для скачивания этого файла открой e-schools.by.";
      root.defaultView?.setTimeout(() => { if (label?.isConnected) label.textContent = original; }, 5000);
      return;
    }
    if (readOnlyDevice) {
      const label = button.querySelector("span");
      const original = label?.textContent;
      if (label) label.textContent = "Этот файл пока можно скачать на компьютере с расширением.";
      root.defaultView?.setTimeout(() => { if (label?.isConnected) label.textContent = original; }, 5000);
      return;
    }
    let material;
    try {
      material = JSON.parse(decodeURIComponent(button.dataset.esMaterial));
    } catch {
      return;
    }
    const originalLabel =
      button.querySelector("span")?.textContent || "Материал";
    button.disabled = true;
    button.classList.add("is-loading");
    const result = await requestExtensionMaterial(root.defaultView, material);
    button.disabled = false;
    button.classList.remove("is-loading");
    if (result?.ok) return;
    const label = button.querySelector("span");
    if (label) label.textContent = result?.error || "Не удалось скачать файл";
    root.defaultView?.setTimeout(() => {
      if (label) label.textContent = originalLabel;
    }, 4_000);
  }

  function show(user, section = "diary", announce = true) {
    currentUser = user;
    syncAccountDisclosure();
    syncProfileDisclosure();
    renderStudent(user);
    renderHero(user);
    renderTermSelect();
    showSection(section, announce);
    updateChangesCount();
  }

  function updateUser(user) {
    currentUser = user;
    renderStudent(user);
    renderHero(user);
  }

  function destroy() {
    subjectHelp?.leaveSection();
    pausedSubjectGuide = null;
    if (returnToSubjectGuide) returnToSubjectGuide.hidden = true;
    root.defaultView?.clearTimeout(trialHighlightTimer);
    closeChanges(false);
    sectionAnimations.forEach((animation) => animation.cancel());
    sectionAnimations = [];
    selectedSubjectId = "";
    selectedSubjectPeriod = null;
    subjectGuideStep = null;
    subjectDetailOpener = null;
    subjectPanel.innerHTML = "";
    root.body?.classList.remove("subject-detail-open");
    root.removeEventListener("keydown", handleAchievementKeydown);
    root.removeEventListener("click", handleDocumentClick);
    root.removeEventListener("keydown", handleOverlayKeydown);
    currentUser = null;
  }

  function handleDocumentClick(event) {
    if (
      !calendarPopover?.hidden &&
      !event.target.closest(".student-calendar-control")
    )
      toggleCalendar(false);
    elements.diaryTableWrap
      .querySelectorAll(".lesson-material-popover:not([hidden])")
      .forEach((popover) => {
        if (!event.target.closest(".lesson-material-control"))
          popover.hidden = true;
      });
  }

  function handleOverlayKeydown(event) {
    if (event.key !== "Escape") return;
    toggleCalendar(false);
    elements.diaryTableWrap
      .querySelectorAll(".lesson-material-popover:not([hidden])")
      .forEach((popover) => {
        popover.hidden = true;
      });
  }

  function positionMaterialPopover(button, popover) {
    const bounds = button.getBoundingClientRect();
    const viewportWidth = root.documentElement?.clientWidth || 1024;
    const viewportHeight = root.documentElement?.clientHeight || 768;
    const width = Math.min(320, viewportWidth - 28);
    const left = Math.max(
      14,
      Math.min(bounds.right - width, viewportWidth - width - 14),
    );
    const preferredTop = bounds.bottom + 7;
    const estimatedHeight = Math.min(
      260,
      72 + popover.querySelectorAll("a").length * 52,
    );
    const top =
      preferredTop + estimatedHeight <= viewportHeight - 14
        ? preferredTop
        : Math.max(14, bounds.top - estimatedHeight - 7);
    popover.style.left = `${left}px`;
    popover.style.top = `${top}px`;
  }

  function renderStudent(user) {
    const fullName = `${user.lastName} ${user.firstName}`.trim();
    const teacherText = user.classroom
      ? `${user.teacher}, ${translate("room")} ${user.classroom}`
      : user.teacher;

    elements.studentFullName.textContent = fullName;
    elements.studentClassButton.textContent = `${user.className} ${translate("class").toLowerCase()}`;
    elements.teacherName.textContent = teacherText || "не указан";
    elements.accountEmail.textContent = user.email || translate("notSet");
    elements.accountPhone.textContent = user.phone || translate("notSet");
  }

  function syncAccountDisclosure(event = mobileLayout) {
    if (!elements.accountDisclosure) return;
    elements.accountDisclosure.open = shouldExpandAccountDetails(
      Boolean(event?.matches),
    );
  }

  function syncProfileDisclosure(event = compactProfileLayout) {
    if (!event?.matches && selectedSection === "profile") showSection("diary");
    if (elements.profileDisclosure) {
      elements.profileDisclosure.open = selectedSection === "profile" || !event?.matches;
    }
  }

  function renderHero(user) {
    const today = getSchoolDateIso(now());
    const dateText = formatIsoDateLong(today);
    const dayText = formatIsoWeekday(today).toLowerCase();
    const todayLessons = getLessonsForDate(today);
    const isSummerBreak = (diary.school?.academicYear?.breaks || []).some(
      (item) =>
        item.type === "summer" &&
        isIsoDateInRange(today, item.startsOn, item.endsOn),
    );

    elements.heroEyebrow.textContent = `${translate("todayPrefix")}, ${user.firstName}!`;
    elements.heroTitle.textContent = `${dateText}, ${dayText}`;
    elements.heroDescription.textContent = translate(
      getHeroDescriptionKey(today, isSummerBreak, todayLessons.length > 0),
    );
  }

  function renderDiary() {
    if (selectedSection !== "diary") return;
    const week = diary.weeks[selectedWeekIndex];
    if (!week) {
      elements.journalMain?.classList.add("is-empty-day");
      elements.journalMain?.classList.remove("is-quiet-empty");
      elements.diaryTableWrap.classList.remove("is-quiet-empty");
      elements.weekRangeTitle.textContent = translate("noData");
      elements.dayTabs.innerHTML = "";
      elements.diaryTitle.textContent = translate("diary");
      elements.selectedDayNote.textContent = translate("scheduleMissing");
      elements.diaryTableWrap.innerHTML = `<div class="empty-state">${translate("noWeeks")}</div>`;
      subjectHelp?.showHint("diary", null);
      return;
    }

    elements.weekRangeTitle.textContent = formatWeekRange(
      getInstructionWeekRange(week, year),
    );
    if (currentWeekButton) {
      const today = getSchoolDateIso(now());
      const currentIndex = findWeekForDate(diary.weeks, today, year);
      currentWeekButton.hidden =
        currentIndex < 0 || currentIndex === selectedWeekIndex;
    }
    const position = termWeekIndexes.indexOf(selectedWeekIndex);
    elements.previousWeekButton.disabled = position <= 0;
    elements.nextWeekButton.disabled =
      position < 0 || position >= termWeekIndexes.length - 1;
    renderDayTabs(week);

    const lessons = getStudentLessons(week.days[selectedDayKey] || []);
    const dayState = resolveDayState(week, selectedDayKey, lessons);
    elements.journalMain?.classList.toggle("is-empty-day", !lessons.length);
    const dayDate = getIsoDateForDay(week.start, selectedDayKey);
    if (datePicker) {
      datePicker.value = dayDate;
      calendarMonth = `${dayDate.slice(0, 7)}-01`;
    }
    if (!calendarPopover?.hidden) renderCalendar();
    const absenceCount = root.getElementById("studentAbsenceCount");
    const absenceSummary = absenceCount?.parentElement;
    const dayFooter = root.getElementById("studentDayFooter");
    const hideAbsences = lessons.length === 0;
    if (absenceSummary) absenceSummary.hidden = hideAbsences;
    dayFooter?.classList.toggle("is-messages-only", hideAbsences);
    if (absenceCount)
      absenceCount.textContent = String(
        lessons.filter((lesson) => lesson.attendance === "absent").length,
      );
    const messages = root.getElementById("studentClassMessages");
    if (messages) {
      const items = (diary.school.messages || []).filter(
        (item) =>
          item.date === dayDate &&
          (!item.classId || item.classId === currentUser?.classId),
      );
      messages.innerHTML = items.length
        ? items.map((item) => `<p>${escapeHtml(item.text)}</p>`).join("")
        : "—";
    }
    elements.diaryTitle.textContent = `${capitalize(formatIsoWeekday(dayDate))}, ${Number(dayDate.slice(-2))}`;
    const dayPresentation = getDayPresentation(dayState, lessons, translate);
    elements.selectedDayNote.textContent = dayPresentation.note;
    elements.diaryTableWrap.classList.toggle("is-quiet-empty", !lessons.length);
    elements.journalMain?.classList.toggle("is-quiet-empty", !lessons.length);

    if (!lessons.length) {
      elements.diaryTableWrap.innerHTML = "";
      subjectHelp?.showHint("diary", null);
      return;
    }

    elements.diaryTableWrap.innerHTML = renderDiaryTable(lessons, translate);
    showSubjectHint();
    void hydrateVisibleLessonMaterials(lessons);
  }

  async function hydrateVisibleLessonMaterials(lessons) {
    if (!extensionMaterialsAvailable) return;
    const lessonIds = lessons
      .map((lesson) => String(lesson?.id || "").trim())
      .filter(
        (lessonId) => lessonId && !requestedMaterialLessons.has(lessonId),
      );
    if (!lessonIds.length) return;
    lessonIds.forEach((lessonId) => requestedMaterialLessons.add(lessonId));
    const received = await requestExtensionLessonMaterials(
      root.defaultView,
      lessons.filter((lesson) =>
        lessonIds.includes(String(lesson?.id || "").trim()),
      ),
    );
    let changed = false;
    lessonIds.forEach((lessonId) => {
      const materials = Array.isArray(received?.[lessonId])
        ? received[lessonId]
        : [];
      if (!materials.length) return;
      extensionMaterialsByLesson.set(lessonId, materials);
      changed = true;
    });
    if (changed && selectedSection === "diary") renderDiary();
  }

  function renderDayTabs(week) {
    const todayIso = getSchoolDateIso(now());
    elements.dayTabs.innerHTML = DAY_ORDER.map((dayKey) => {
      const date = getIsoDateForDay(week.start, dayKey);
      const isSelected = dayKey === selectedDayKey;
      const isToday = date === todayIso;
      const unavailable = !isInstructionDate(year, date);
      return `
        <button class="day-tab ${isSelected ? "active" : ""} ${isToday ? "real-today" : ""}" id="dayTab-${dayKey}" type="button" role="tab" data-day="${dayKey}" aria-selected="${isSelected}" aria-controls="diaryPanel" tabindex="${isSelected ? "0" : "-1"}"${isToday ? ' aria-current="date"' : ""}${unavailable ? " disabled" : ""}>
          <span>${formatIsoWeekday(date, "short")}</span>
          <small>${Number(date.slice(-2))}</small>
        </button>
      `;
    }).join("");
    elements.diaryPanel.setAttribute(
      "aria-labelledby",
      `dayTab-${selectedDayKey}`,
    );
    root.defaultView?.requestAnimationFrame?.(() => {
      const active = elements.dayTabs.querySelector('[aria-selected="true"]');
      if (!active) return;
      const bounds = elements.dayTabs.getBoundingClientRect();
      const tabBounds = active.getBoundingClientRect();
      if (tabBounds.right > bounds.right) {
        elements.dayTabs.scrollLeft += tabBounds.right - bounds.right;
      } else if (tabBounds.left < bounds.left) {
        elements.dayTabs.scrollLeft -= bounds.left - tabBounds.left;
      }
    });
  }

  function selectDay(dayKey, shouldFocus = false) {
    selectedDayKey = dayKey;
    renderDiary();
    if (shouldFocus) {
      elements.dayTabs.querySelector(`[data-day="${dayKey}"]`)?.focus();
    }
  }

  function handleDayTabKeydown(event) {
    const button = event.target.closest(".day-tab");
    if (!button) return;
    const buttons = [
      ...elements.dayTabs.querySelectorAll(".day-tab:not(:disabled)"),
    ];
    const currentIndex = buttons.indexOf(button);
    const nextIndex = getDayTabTargetIndex(
      currentIndex,
      event.key,
      buttons.length,
    );
    if (nextIndex === null) return;

    event.preventDefault();
    selectDay(buttons[nextIndex].dataset.day, true);
  }

  function selectWeek(index) {
    if (!termWeekIndexes.includes(index)) return;
    const today = getSchoolDateIso(now());
    const week = diary.weeks[index];
    const term = terms.find((item) => item.id === selectedTermId);
    const firstInstructionDay = DAY_ORDER.map((dayKey) =>
      getIsoDateForDay(week.start, dayKey),
    ).find(
      (date) =>
        (!term || (term.startsOn <= date && date <= term.endsOn)) &&
        isInstructionDate(year, date),
    );
    const targetDate =
      week.start <= today && today <= week.end && isInstructionDate(year, today)
        ? today
        : firstInstructionDay;
    if (targetDate) goToDate(targetDate);
  }

  function moveWeek(direction) {
    const position = termWeekIndexes.indexOf(selectedWeekIndex);
    const nextIndex = termWeekIndexes[position + direction];
    if (nextIndex === undefined) return;
    selectWeek(nextIndex);
  }

  function renderTermSelect() {
    if (elements.yearLabel) {
      elements.yearLabel.textContent = shortAcademicYear(year.title);
    }
    if (!elements.termSelect) return;
    elements.termSelect.innerHTML = terms
      .map(
        (term, index) =>
          `<option value="${term.id}" ${term.id === selectedTermId ? "selected" : ""}>${termLabel(term, index)}</option>`,
      )
      .join("");
    elements.termSelect.disabled = terms.length < 2;
  }

  function selectTerm(event) {
    const term = terms.find((item) => item.id === event.target.value);
    if (!term) return;

    selectedTermId = term.id;
    termWeekIndexes = getWeekIndexesForTerm(diary.weeks, term);
    const today = getSchoolDateIso(now());
    const targetDate =
      term.startsOn <= today && today <= term.endsOn ? today : term.startsOn;
    const targetWeekIndex = findWeekForDate(diary.weeks, targetDate, year);
    if (targetWeekIndex < 0) {
      selectedWeekIndex = -1;
      renderDiary();
      return;
    }

    selectedWeekIndex = targetWeekIndex;
    selectedDayKey = findInitialDayKey(
      diary.weeks[targetWeekIndex],
      targetDate,
      getDayKeyByIsoDate(targetDate),
    );
    renderDiary();
  }

  function getLessonsForDate(iso) {
    const week = diary.weeks.find(
      (item) => item.start <= iso && iso <= item.end,
    );
    return week
      ? getStudentLessons(week.days[getDayKeyByIsoDate(iso)] || [])
      : [];
  }

  function getStudentLessons(lessons) {
    const studentId = currentUser?.id || currentUser?.userId;
    if (!studentId) return lessons;
    return lessons.map((lesson) => {
      const extensionMaterials =
        extensionMaterialsByLesson.get(lesson.id) || [];
      const lessonWithMaterials = extensionMaterials.length
        ? {
            ...lesson,
            materials: mergeMaterialLists(lesson.materials, extensionMaterials),
          }
        : lesson;
      const merged = journalStore.mergeLessonForStudent(
        lessonWithMaterials,
        studentId,
      );
      const lessonWork = journalStore.getLessonWork(lesson.id);
      const lessonProgress = resolveLessonProgress({
        lesson,
        entries: journalStore.getLessonEntries(lesson.id),
        lessonWork,
        instant: now(),
        timeZone: diary.school?.timezone,
      });
      const attendance = resolveStudentAttendance(
        merged.journalEntry,
        lessonProgress,
      );
      return {
        ...merged,
        attendance: attendance === ATTENDANCE_STATUS.unmarked ? "" : attendance,
      };
    });
  }

  function updateDiary(next) {
    const previousDate = diary.weeks[selectedWeekIndex] ? getIsoDateForDay(diary.weeks[selectedWeekIndex].start, selectedDayKey) : initialDate;
    terms.splice(0, terms.length, ...next.school.academicYear.terms);
    Object.assign(year, next.school.academicYear, { terms });
    next.school.academicYear = year;
    next.weeks = completeAcademicWeeks(next.weeks, year);
    Object.assign(diary, next);
    if (!terms.some((term) => term.id === selectedTermId)) selectedTermId = findInitialTermId(terms, previousDate);
    termWeekIndexes = getWeekIndexesForTerm(diary.weeks, terms.find((term) => term.id === selectedTermId));
    const index = findWeekForDate(diary.weeks, previousDate, year);
    selectedWeekIndex = index >= 0 ? index : findInitialWeekIndexForTerm(diary.weeks, termWeekIndexes, getSchoolDateIso(now()));
    const user = diary.school.users.find((item) => item.role === "student");
    if (user) updateUser(user);
    renderTermSelect();
    if (selectedSection === "results") renderAchievements();
    else if (selectedSection === "schedule") renderSchedule();
    else if (selectedSection === "diary") renderDiary();
    if (selectedSubjectId && selectedSection !== "results") renderSubjectPanel();
    refreshChanges();
  }

  function showSubjectHint() {
    if (!subjectHelp || selectedSubjectId || pausedSubjectGuide || !currentUser) return;
    if (selectedSection === "diary")
      subjectHelp.showHint("diary", elements.diaryTableWrap.querySelector('[data-diary-subject]:not([data-diary-subject=""])'));
    if (selectedSection === "results")
      subjectHelp.showHint("results", achievementPanel.querySelector("[data-achievement-subject]"));
  }

  function publishSubjectHelp(revision, includeSeen = true) {
    if (subjectHelp?.startRevision(revision, includeSeen)) showSubjectHint();
  }

  return { bind, destroy, show, showSection, updateUser, updateDiary, refreshChanges, publishSubjectHelp };
}

function mergeMaterialLists(...collections) {
  const result = new Map();
  collections
    .flat()
    .filter(Boolean)
    .forEach((material) => {
      const url =
        typeof material === "object"
          ? String(material.url || "")
          : String(material);
      const title =
        typeof material === "object" ? String(material.title || "") : "";
      const key = `${url}|${title}`;
      if (url && !result.has(key)) result.set(key, material);
    });
  return [...result.values()];
}

function findInitialWeekIndex(weeks, todayIso) {
  const index = weeks.findIndex(
    (week) => week.start <= todayIso && todayIso <= week.end,
  );
  return index >= 0 ? index : 0;
}

function findInitialTermId(terms, todayIso) {
  const current = terms.find(
    (term) => term.startsOn <= todayIso && todayIso <= term.endsOn,
  );
  if (current) return current.id;

  const latestPastTerm = [...terms]
    .filter((term) => term.endsOn < todayIso)
    .sort((first, second) => first.endsOn.localeCompare(second.endsOn))
    .at(-1);
  return latestPastTerm?.id || terms[0]?.id || "";
}

function getWeekIndexesForTerm(weeks, term) {
  if (!term) return weeks.map((_, index) => index);
  return weeks.reduce((indexes, week, index) => {
    const belongsToTerm =
      week.termId === term.id ||
      (!week.termId && week.start <= term.endsOn && term.startsOn <= week.end);
    if (belongsToTerm) indexes.push(index);
    return indexes;
  }, []);
}

function findInitialWeekIndexForTerm(weeks, indexes, todayIso) {
  if (!indexes.length) return -1;
  const current = indexes.find(
    (index) => weeks[index].start <= todayIso && todayIso <= weeks[index].end,
  );
  if (current !== undefined) return current;

  const past = indexes.filter((index) => weeks[index].end < todayIso);
  return past.at(-1) ?? indexes[0];
}

function findInitialDayKey(week, todayIso, todayDayKey) {
  if (!week) return "monday";
  return week.start <= todayIso && todayIso <= week.end
    ? todayDayKey
    : "monday";
}

function resolveDayState(week, dayKey, lessons = []) {
  const configuredState = week?.dayStates?.[dayKey];
  if (configuredState?.type === "holiday") return configuredState;
  if (lessons.length) return { type: "lessons" };
  if (configuredState) return configuredState;
  if (dayKey === "saturday" || dayKey === "sunday") {
    return { type: "weekend" };
  }
  return { type: "missing" };
}

function getDayPresentation(state, lessons, translate) {
  if (!lessons.length) return { note: "В этот день уроков нет." };
  if (state.type === "lessons") {
    return {
      note: `${lessons.length} ${getLessonWord(lessons.length)} ${translate("lessonsScheduled")}`,
    };
  }
  if (state.type === "holiday") {
    return {
      label: "Праздник",
      title: state.title || "Уроков нет",
      description: state.description || translate("holiday"),
      note: translate("holiday"),
    };
  }
  if (state.type === "weekend") {
    return {
      note: "В этот день уроков нет.",
    };
  }
  if (state.type === "empty") {
    return {
      label: "Свободный день",
      title: "Уроков нет",
      description: "Если расписание изменится, занятия появятся здесь.",
      note: translate("weekdayEmpty"),
    };
  }
  return {
    label: "Нет данных",
    title: "Расписание не добавлено",
    description: "Проверьте этот день позже.",
    note: translate("missingDay"),
  };
}

function getDayTabTargetIndex(currentIndex, key, total) {
  if (total < 1 || currentIndex < 0) return null;
  if (key === "Home") return 0;
  if (key === "End") return total - 1;
  if (key === "ArrowRight") return (currentIndex + 1) % total;
  if (key === "ArrowLeft") return (currentIndex - 1 + total) % total;
  return null;
}

function shouldExpandAccountDetails(isCompactLayout) {
  return !isCompactLayout;
}

function getHeroDescriptionKey(todayIso, isSummerBreak, hasLessons) {
  if (todayIso?.slice(5) === "09-01") return "firstSeptember";
  if (isSummerBreak) return "summerBreak";
  return hasLessons ? "schoolDay" : "dayOff";
}

export {
  createStudentDashboardController,
  findInitialDayKey,
  findInitialTermId,
  findInitialWeekIndex,
  findInitialWeekIndexForTerm,
  getWeekIndexesForTerm,
  getDayPresentation,
  getDayTabTargetIndex,
  getHeroDescriptionKey,
  resolveDayState,
  shouldExpandAccountDetails,
};
