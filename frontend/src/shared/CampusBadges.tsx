// 名片上的校园身份展示：称号徽章 + 「学院 · 年级」，用于名片预览、用户列表和世界里的名片气泡。
import type { CardFace } from "@/infrastructure/contract";
import { campusLine, campusTitleLabels, campusTitleMarks } from "./campus";

type Face = Pick<CardFace, "title" | "college" | "grade">;

export function TitleBadge({ face }: { face: Face }) {
  if (!face.title) return null;
  return (
    <span data-testid="campus-title"
      className="inline-flex w-fit shrink-0 items-center gap-1 rounded-full border border-mp-new/35 bg-mp-new/10 px-2 text-[11px] leading-5 text-text">
      <span aria-hidden="true">{campusTitleMarks[face.title]}</span>{campusTitleLabels[face.title]}
    </span>
  );
}

export function CampusLine({ face, className = "" }: { face: Face; className?: string }) {
  const line = campusLine(face);
  if (!line) return null;
  return <p data-testid="campus-line" className={`m-0 truncate text-xs text-muted ${className}`}>🎓 {line}</p>;
}

/** 长介绍：默认收起，点开再看，避免名片太长。 */
export function AboutBlock({ about, open = false }: { about: string | undefined; open?: boolean }) {
  if (!about) return null;
  return (
    <details data-testid="campus-about" open={open} className="group rounded-[10px] bg-raise/60 px-2.5 py-1.5 text-[13px]">
      <summary className="cursor-pointer select-none text-xs text-muted marker:text-muted">关于 TA 的更多介绍</summary>
      <p className="m-0 mt-1.5 whitespace-pre-wrap leading-relaxed [overflow-wrap:anywhere]">{about}</p>
    </details>
  );
}
