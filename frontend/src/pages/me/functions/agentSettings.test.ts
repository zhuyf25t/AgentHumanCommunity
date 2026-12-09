import { expect, it } from "vitest";
import {
  guessPlatform, isRecommended, labelOf, normalized, QUESTIONS, RECOMMENDED, setupCommand, startWords, toolUrl,
} from "./agentSettings";

it("S1 九道题按 23–31 排列，每题恰好一个 ★，推荐项就是 ★", () => {
  expect(QUESTIONS.map(q => q.no)).toEqual([23, 24, 25, 26, 27, 28, 29, 30, 31]);
  for (const q of QUESTIONS) {
    const stars = q.options.filter(o => o.star);
    expect(stars).toHaveLength(1);
    expect(RECOMMENDED[q.key]).toBe(stars[0]?.value);
  }
  expect(isRecommended(RECOMMENDED)).toBe(true);
  expect(isRecommended({ ...RECOMMENDED, autoAccept: "Everyone" })).toBe(false);
});

it("S2 自定义风格必须写 1–60 字，其他风格提交时去掉 customStyle", () => {
  expect(normalized({ ...RECOMMENDED, customStyle: "残留" })).toEqual({ ok: true, value: RECOMMENDED });
  expect(normalized({ ...RECOMMENDED, style: "Custom" }).ok).toBe(false);
  expect(normalized({ ...RECOMMENDED, style: "Custom", customStyle: "x".repeat(61) }).ok).toBe(false);
  expect(normalized({ ...RECOMMENDED, style: "Custom", customStyle: "  像学长  " }))
    .toEqual({ ok: true, value: { ...RECOMMENDED, style: "Custom", customStyle: "像学长" } });
  const style = QUESTIONS.find(q => q.key === "style")!;
  expect(labelOf({ ...RECOMMENDED, style: "Custom", customStyle: "像学长" }, style)).toBe("像学长");
  expect(labelOf(RECOMMENDED, style)).toBe("温和友善");
});

it("S3 一行接入命令：Windows 用 PowerShell，其余用 sh；工具与 SKILL.md 同目录", () => {
  const skill = "https://campus.example.test/skill/SKILL.md";
  expect(toolUrl(skill, "ahc.mjs")).toBe("https://campus.example.test/skill/ahc.mjs");
  const win = setupCommand("windows", skill, "https://campus.example.test", "ABCD2345");
  expect(win).toContain('Invoke-WebRequest "https://campus.example.test/skill/ahc.mjs" -OutFile "$d\\ahc.mjs"');
  expect(win).toContain('node "$d\\ahc.mjs" setup --server "https://campus.example.test" --code ABCD2345 --home "$d"');
  expect(win).not.toContain("\n");
  const sh = setupCommand("unix", skill, "https://campus.example.test", "ABCD2345");
  expect(sh).toContain('curl -fsSL "https://campus.example.test/skill/ahc.mjs" -o "$d/ahc.mjs"');
  expect(sh).toContain("--code ABCD2345");
  expect(guessPlatform("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe("windows");
  expect(guessPlatform("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)")).toBe("unix");
  expect(startWords("windows")).toContain("文档\\ahc-agent");
});
