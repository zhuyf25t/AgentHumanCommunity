import { expect, it } from "vitest";
import { resolveSkillUrl } from "./config";

it("Skill 地址：绝对地址原样使用；以 / 开头的按浏览者当前地址解析（062 局域网）", () => {
  const github = "https://raw.githubusercontent.com/zhuyf25t/AgentHumanCommunity/main/agent-skill/SKILL.md";
  expect(resolveSkillUrl("http://192.168.1.23:8765", github)).toBe(github);
  expect(resolveSkillUrl("http://192.168.1.23:8765", "/skill/SKILL.md")).toBe("http://192.168.1.23:8765/skill/SKILL.md");
  expect(resolveSkillUrl("http://localhost:8765", "/skill/SKILL.md")).toBe("http://localhost:8765/skill/SKILL.md");
});
