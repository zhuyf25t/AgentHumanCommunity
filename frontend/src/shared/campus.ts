// 名片上的校园身份（D-068）：称号与年级是后端枚举，这里只负责中文展示。
import type { CampusTitle, CardFace, Grade } from "@/infrastructure/contract";

export const campusTitleLabels: Readonly<Record<CampusTitle, string>> = {
  EarlyEight: "早八战士",
  LibraryNail: "图书馆钉子户",
  Foodie: "干饭人",
  LabWorker: "实验室打工人",
  ClubLead: "社团团长",
  NightOwl: "夜猫子",
  Grinder: "卷王",
  Drifter: "摸鱼大师",
  ExamBound: "考研冲刺中",
  Newcomer: "萌新报到",
  CourtRegular: "球场常客",
  WeekendTripper: "特种兵旅行家",
};

/** 称号的小图标（纯文字符号，跟像素风搭）。 */
export const campusTitleMarks: Readonly<Record<CampusTitle, string>> = {
  EarlyEight: "⏰", LibraryNail: "📚", Foodie: "🍜", LabWorker: "🧪", ClubLead: "🚩", NightOwl: "🦉",
  Grinder: "🔥", Drifter: "🐟", ExamBound: "✏️", Newcomer: "🌱", CourtRegular: "🏀", WeekendTripper: "🎒",
};

export const gradeLabels: Readonly<Record<Grade, string>> = {
  Year1: "大一", Year2: "大二", Year3: "大三", Year4: "大四",
  Master: "研究生", Doctor: "博士生", Staff: "教职工", Alumni: "校友",
};

export const CAMPUS_TITLES = Object.keys(campusTitleLabels) as CampusTitle[];
export const GRADES = Object.keys(gradeLabels) as Grade[];

type Campus = Pick<CardFace, "college" | "grade">;

/** 「计算机学院 · 大三」；两项都没填时返回空串。 */
export function campusLine(face: Campus): string {
  return [face.college?.trim(), face.grade ? gradeLabels[face.grade] : undefined].filter(Boolean).join(" · ");
}
