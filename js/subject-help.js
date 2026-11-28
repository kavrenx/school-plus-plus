const STORAGE_KEY = "schoolpp_subject_help_v1";
const REMINDER_MS = 7500;
const SECTIONS = ["diary", "results"];

function createSubjectHelp(root, storage, revision = 0, includeSeen = true) {
  let saved;
  try {
    saved = JSON.parse(storage.getItem(STORAGE_KEY));
  } catch {
    saved = null;
  }
  let handled = saved?.handled === true || SECTIONS.includes(saved?.origin);
  const alreadySeen = new Set(
    handled
      ? SECTIONS.filter((section) => saved?.intro?.[section] === true)
      : [],
  );
  const intro = Object.fromEntries(
    [...alreadySeen].map((section) => [section, true]),
  );
  const dismissed = new Set();
  let origin = SECTIONS.includes(saved?.origin) ? saved.origin : "";
  let reminderSeen = saved?.reminderSeen === true;
  let reminderExpired = reminderSeen;
  let activeHint;
  let timer;
  const windowRef = root.defaultView;
  let activeRevision = Number.isSafeInteger(saved?.revision)
    ? saved.revision
    : 0;
  let suppressedRevision = saved?.suppressedRevision ?? null;

  function save() {
    storage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        revision: activeRevision,
        suppressedRevision,
        handled,
        intro,
        origin,
        reminderSeen,
      }),
    );
  }

  function removeHint() {
    if (!activeHint) return;
    const { anchor, bubble, describedBy } = activeHint;
    if (describedBy) anchor.setAttribute("aria-describedby", describedBy);
    else anchor.removeAttribute("aria-describedby");
    bubble.remove();
    activeHint = null;
  }

  function expireReminder() {
    reminderExpired = true;
    windowRef.clearTimeout(timer);
    removeHint();
  }

  function leaveSection() {
    if (reminderSeen) expireReminder();
    else removeHint();
  }

  function showHint(section, anchor) {
    if (suppressedRevision === activeRevision) return;
    if (activeHint?.anchor === anchor && anchor?.isConnected) return;
    removeHint();
    if (!anchor || !SECTIONS.includes(section) || dismissed.has(section))
      return;
    const reminder = Boolean(origin);
    if (
      reminder
        ? section === origin || reminderExpired
        : alreadySeen.has(section)
    )
      return;

    const bubble = root.createElement("div");
    bubble.className = "subject-help-hint";
    const message = root.createElement("span");
    message.id = `subject-help-${section}`;
    message.className = "subject-help-message";
    message.textContent = reminder
      ? "Здесь тоже можно нажать на название предмета."
      : "Нажми на название предмета, чтобы открыть его карточку.";
    const close = root.createElement("button");
    close.type = "button";
    close.className = "subject-help-close";
    close.setAttribute("aria-label", "Закрыть подсказку о предмете");
    close.textContent = "×";
    close.addEventListener("click", () => {
      dismissed.add(section);
      handled = true;
      intro[section] = true;
      save();
      if (reminder) expireReminder();
      else removeHint();
      anchor.focus({ preventScroll: true });
    });
    bubble.append(message, close);
    const describedBy = anchor.getAttribute("aria-describedby");
    anchor.setAttribute(
      "aria-describedby",
      [describedBy, message.id].filter(Boolean).join(" "),
    );
    (section === "diary" ? anchor.closest("strong") : anchor).after(bubble);
    activeHint = { anchor, bubble, describedBy };

    if (reminder && !reminderSeen) {
      reminderSeen = true;
      save();
      timer = windowRef.setTimeout(expireReminder, REMINDER_MS);
    } else if (!reminder && !intro[section]) {
      intro[section] = true;
    }
  }

  function openGuide(section) {
    if (suppressedRevision === activeRevision) return false;
    if (origin) {
      if (reminderSeen) expireReminder();
      return false;
    }
    origin = section;
    handled = true;
    removeHint();
    save();
    return true;
  }

  function startRevision(next, repeatSeen = true) {
    if (!Number.isSafeInteger(next) || next <= activeRevision) return false;
    activeRevision = next;
    if (handled && !repeatSeen) {
      suppressedRevision = next;
      removeHint();
      save();
      return false;
    }
    suppressedRevision = null;
    removeHint();
    windowRef.clearTimeout(timer);
    alreadySeen.clear();
    dismissed.clear();
    for (const section of SECTIONS) delete intro[section];
    origin = "";
    reminderSeen = reminderExpired = false;
    save();
    return true;
  }

  startRevision(revision, includeSeen);
  return { showHint, openGuide, leaveSection, startRevision };
}

const GUIDE = [
  [
    "Отметки за период",
    "Выбери четверть или полугодие. Нажми на отметку, чтобы открыть день в дневнике.",
  ],
  [
    "Цель и примерка",
    "Введи желаемый балл, чтобы узнать, какие отметки нужны. В примерке можно посмотреть, как свои оценки изменят средний.",
  ],
  [
    "Статистика",
    "График показывает, как менялся средний балл. Нажми на точку, чтобы увидеть отметки за день.",
  ],
];

function renderSubjectGuide(step, passFail) {
  if (step == null) return "";
  const [title, description] = GUIDE[step];
  const last = passFail || step === GUIDE.length - 1;
  return `<section class="subject-help-guide" aria-labelledby="subjectHelpGuideTitle">
    <h3 id="subjectHelpGuideTitle" tabindex="-1">${title}${passFail ? "" : ` <small>${step + 1} / ${GUIDE.length}</small>`}</h3>
    <p>${description}</p>
    <div>${last ? "" : '<button type="button" data-subject-guide-dismiss>Пропустить</button>'}<button type="button" data-subject-guide-${last ? "dismiss" : "next"}>${last ? "Понятно" : "Дальше"}</button></div>
  </section>`;
}

export { createSubjectHelp, renderSubjectGuide };
