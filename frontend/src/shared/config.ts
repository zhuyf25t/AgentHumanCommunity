// Skill 的地址（README §16 M4；M5.1 局域网见工单 062）。
// 构建时可用 VITE_AHC_SKILL_URL 覆盖；以 "/" 开头的相对地址按浏览者当前访问的地址解析——
// 局域网包设为 "/skill/SKILL.md"，朋友看到的就是 http://192.168.x.x:8765/skill/SKILL.md。
const configured: string = import.meta.env.VITE_AHC_SKILL_URL
  ?? "https://raw.githubusercontent.com/zhuyf25t/AgentHumanCommunity/main/agent-skill/SKILL.md";

export function resolveSkillUrl(origin: string, value: string = configured): string {
  return value.startsWith("/") ? new URL(value, origin).toString() : value;
}
