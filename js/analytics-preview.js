import { normalizeDiaryData } from "./diary-model.js";
import { DAY_ORDER } from "./app-config.js";
import { getStudentSubjects } from "./achievement-model.js";
import { addIsoDays, createDateTools } from "./date-tools.js";

const PREVIEW_DATE = "2026-10-05";
const { getSchoolDateIso } = createDateTools({ timeZone: "Europe/Minsk" });

const homeworkExamples = {
  "Англ. яз.": ["AB, ex. 2a, 2b, p. 34", "Ex. 5, p. 42; повторить слова", "AB, ex. 4, p. 38"],
  "Бел. яз.": ["§ 13, пр. 94", "Пр. 105, паўтарыць правіла", "Пр. 112, падкрэсліць дзейнік"],
  "Бел. лит.": ["С. 74–77, пыт. 2 і 4", "Прачытаць апавяданне", "Падрыхтаваць вусны пераказ"],
  "Рус. яз.": ["Упр. 84, выделить грамматическую основу", "§ 16, упр. 96", "Подготовиться к словарному диктанту"],
  "Рус. лит.": ["С. 56–60, прочитать", "Подготовить пересказ главы", "Выписать две цитаты о герое"],
  "Информ.": ["§ 8, задание 3", "Составить алгоритм в тетради", "§ 10, подготовиться к практической работе"],
  "География": ["Отметить реки на контурной карте", "§ 18, вопросы 1–3", "С. 86–89, повторить термины"],
  "Физика": ["§ 14, задачи 46 и 48", "Записать формулы в тетрадь", "§ 17, решить задачу 61"],
  "Химия": ["§ 12, упр. 3 и 5", "Записать формулы веществ", "§ 15, составить таблицу"],
  "Биология": ["§ 19, заполнить таблицу", "С. 65–68, ответить на вопросы", "Нарисовать схему по § 21"],
  "Ист. Бел.": ["§ 9, вопросы 2 и 4", "Выписать даты из § 11", "Дополнить конспект"],
  "Всемир. ист.": ["§ 12, составить план", "Найти на карте страны из § 14", "Повторить даты, с. 78"],
  "Искусство": ["Сделать эскиз плаката", "Подобрать иллюстрацию к теме"],
  "Труд. обуч.": ["Сделать эскиз изделия", "Повторить правила безопасности"],
};

function createAnalyticsPreviewData(rawDiary, rawSchool, { publicDemo = false, now = new Date() } = {}) {
  const diary = structuredClone(rawDiary);
  const school = structuredClone(rawSchool);
  const student = school.users.find((user) => user.role === "student");
  const className = publicDemo ? "8 «Б»" : "11 «А»";
  Object.assign(student, {
    firstName: "Анна",
    lastName: "Иванова",
    displayName: "Иванова Анна",
    className,
  });
  const classItem = school.classes.find((item) => item.id === student.classId);
  if (classItem) classItem.title = className;
  school.subjects.push({
    id: "russian_literature",
    title: "Русская литература",
    aliases: ["Рус. лит."],
    assessmentPeriod: "half-year",
  });
  for (const item of school.teacherAssignments) {
    if (
      ["russian_literature", "belarusian_literature"].includes(item.subjectId)
    )
      item.assessmentPeriod = "half-year";
  }
  const today = publicDemo ? getSchoolDateIso(now) : PREVIEW_DATE;
  if (publicDemo) {
    school.subjects.push(
      { id: "belarus_history", title: "История Беларуси", aliases: ["Ист. Бел."], assessmentPeriod: "half-year" },
      { id: "world_history", title: "Всемирная история", aliases: ["Всемир. ист."], assessmentPeriod: "half-year" },
    );
    const futureHomeworkLimit = addIsoDays(today, 4);
    for (const [weekIndex, week] of diary.weeks.entries()) {
      for (const [day, lessons] of Object.entries(week.days)) {
        const date = addIsoDays(week.start, DAY_ORDER.indexOf(day));
        for (const lesson of lessons) {
          const variation = weekIndex + lesson.number + DAY_ORDER.indexOf(day);
          const examples = homeworkExamples[lesson.subject];
          const assigned = date <= today
            ? variation % 7 !== 0
            : date <= futureHomeworkLimit && variation % 4 === 1;
          lesson.homework = "";
          if (assigned && lesson.subject === "Матем.") {
            const exercise = 120 + weekIndex * 12 + DAY_ORDER.indexOf(day) * 2;
            lesson.homework = `№ ${exercise}, ${exercise + 2}${variation % 3 === 0 ? ", повторить правило" : ""}`;
          } else if (assigned && examples) {
            lesson.homework = examples[variation % examples.length];
          }
        }
      }
    }
  }
  const model = normalizeDiaryData(diary, DAY_ORDER, school);
  const counts = new Map();
  const journalEntries = model.lessons
    .filter(
      (lesson) => lesson.date >= "2026-09-01" && lesson.date <= today,
    )
    .map((lesson) => {
      const index = counts.get(lesson.subjectId) || 0;
      counts.set(lesson.subjectId, index + 1);
      const seed = [...lesson.subject].reduce((sum, char) => sum + char.charCodeAt(0), 0);
      const graded = publicDemo
        ? lesson.subject !== "Кл. час" &&
          ((index + seed) % 4 < 2 || (lesson.date === today && lesson.number % 2 === 1))
        : index % 3 === 0;
      const marks = [
        [6, 8, 7, 9, 8, 5, 8, 7, 7],
        [7, 9, 8, 10, 8, 6, 9, 7, 8],
        [8, 10, 9, 10, 9, 7, 9, 8, 9],
      ][seed % 3];
      const mark = marks[(index + seed) % marks.length];
      return {
        lessonId: lesson.id,
        studentId: student.id,
        grades: graded
          ? lesson.subject === "Искусство"
            ? ["зачёт"]
            : publicDemo
              ? (index + seed) % 11 === 0
                ? [String(mark), String(marks[(index + seed + 3) % marks.length])]
                : [String(mark)]
              : index === 3
              ? ["8", "9"]
              : [String([7, 8, 6, 9, 10][Math.floor(index / 3) % 5])]
          : [],
        homework: lesson.homework || "",
      };
    });
  const finalGrades = publicDemo ? createFirstQuarterFinals(model, student.id, journalEntries, today) : undefined;
  return {
    diary,
    school,
    journalEntries,
    finalGrades,
    importedAt: "2026-10-05T12:00:00Z",
    hasSyncedData: true,
  };
}

function createFirstQuarterFinals(model, studentId, journalEntries, today) {
  const [term] = model.school.academicYear.terms;
  const entries = [];
  if (term.endsOn < today) {
    const gradesByLesson = new Map(journalEntries.map((entry) => [entry.lessonId, entry.grades]));
    for (const assignment of getStudentSubjects(model, studentId)) {
      if (assignment.assessmentPeriod === "half-year") continue;
      const grades = model.lessons
        .filter((lesson) => lesson.subjectId === assignment.subjectId &&
          lesson.date >= term.startsOn && lesson.date <= term.endsOn)
        .flatMap((lesson) => gradesByLesson.get(lesson.id) || []);
      if (!grades.length) continue;
      const value = grades.every((grade) => grade === "зачёт")
        ? "зачёт"
        : String(Math.round(grades.reduce((sum, grade) => sum + Number(grade), 0) / grades.length));
      entries.push({ studentId, assignmentId: assignment.id, termId: term.id, value });
    }
  }
  return { loaded: true, studentId, entries, periodIds: [term.id], assignmentIds: entries.map((entry) => entry.assignmentId) };
}

function createPreviewChangeBaseline(data, { publicDemo = false } = {}) {
  const baseline = structuredClone(data);
  baseline.importedAt = "2026-10-04T12:00:00Z";
  const marked = [...baseline.journalEntries]
    .reverse()
    .find((entry) => entry.grades.length && entry.grades[0] !== "зачёт");
  if (marked) marked.grades = ["6"];
  if (publicDemo) {
    const entry = [...baseline.journalEntries].reverse().find((item) => item.homework);
    if (entry) entry.homework = "Повторить материал урока";
    return baseline;
  }
  const homework = baseline.diary.weeks.find(
    (week) => week.start <= "2026-10-05" && "2026-10-05" <= week.end,
  )?.days.monday?.[0];
  if (homework) homework.homework = "Прочитать параграф";
  const entry =
    homework &&
    baseline.journalEntries.find(
      (item) =>
        item.lessonId ===
        `${baseline.diary.weeks.find((week) => week.start <= "2026-10-05" && "2026-10-05" <= week.end).id}_monday_${homework.number}`,
    );
  if (entry) entry.homework = "Прочитать параграф";
  return baseline;
}

export { createAnalyticsPreviewData, createPreviewChangeBaseline };
