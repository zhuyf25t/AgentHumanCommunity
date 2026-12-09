import { describe, expect, it } from "vitest";
import type { CardFace } from "@/infrastructure/contract";
import { proposalDiff } from "./CardProposals";

const face: CardFace = { displayName: "小周", sprite: "Scholar", bio: "爱看书", tags: ["阅读"] };

describe("card proposals", () => {
  it("C1 lists only the changed fields, empty values shown as （空）", () => {
    const rows = proposalDiff(face, { ...face, tags: ["阅读", "攀岩"], about: "周末去攀岩馆" });
    expect(rows).toEqual([
      { label: "标签", before: "阅读", after: "阅读、攀岩" },
      { label: "自我介绍", before: "（空）", after: "周末去攀岩馆" },
    ]);
  });

  it("C2 an identical card has no rows", () => {
    expect(proposalDiff(face, { ...face })).toEqual([]);
  });
});
