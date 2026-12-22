import type { PairingCodeIssued } from "../../../apis/identity/objects/apiTypes/PairingCodeIssued"
import { PairingCodeSchema } from "../../../apis/identity/objects/pairing/PairingCode"

type Platform = "windows" | "unix"
const published = "/skill/SKILL.md"
const unsafe = /[\x00-\x20\x7f'"$`\\<>|;{}()\u2018\u2019\u201c\u201d\u2028\u2029]|%0[ad]/iu

function httpUrl(text: string): URL | null {
  if (unsafe.test(text) || !/^https?:\/\/[^/]/i.test(text)) return null
  try {
    const url = new URL(text)
    return url.username || url.password || !url.hostname ? null : url
  } catch {
    return null
  }
}

export function resolveSkillUrl(origin: string, configured: string = published): URL | null {
  const base = httpUrl(origin)
  if (!base || unsafe.test(configured)) return null
  if (configured.startsWith("/") && !configured.startsWith("//")) return new URL(configured, base.origin)
  return httpUrl(configured)
}

export function guessPlatform(userAgent: string): Platform {
  return /windows|win32|win64/i.test(userAgent) ? "windows" : "unix"
}

// Validate both routes, including direct calls from outside the component.
function inputs(skill: URL, origin: string, code: PairingCodeIssued["code"]) {
  const server = httpUrl(origin)
  const source = httpUrl(skill.href)
  if (!server || !source || !PairingCodeSchema.safeParse(code).success) throw new Error("接入参数无效")
  return { script: new URL("ahc.mjs", source).href, server: server.origin }
}

export function setupCommand(platform: Platform, skill: URL,
  origin: string, code: PairingCodeIssued["code"]): string {
  const { script, server } = inputs(skill, origin, code)
  if (platform === "windows") {
    return "& { $ErrorActionPreference='Stop'; $d=Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'ahc-agent'; " +
      "New-Item -ItemType Directory -Force -Path $d | Out-Null; $f=Join-Path $d 'ahc.mjs'; " +
      "Invoke-WebRequest -UseBasicParsing -Uri '" + script + "' -OutFile $f; " +
      "node $f setup --server '" + server + "' --code '" + code + "' --home $d }"
  }
  return 'd="$HOME/ahc-agent" && mkdir -p "$d" && curl -fsSL --proto "=http,https" ' +
    "'" + script + "' " + '-o "$d/ahc.mjs" && node "$d/ahc.mjs" setup ' +
    "--server '" + server + "' --code '" + code + "' " + '--home "$d"'
}

export function pairingPrompt(skill: URL, origin: string, code: PairingCodeIssued["code"], localExpiry: string): string {
  const { script, server } = inputs(skill, origin, code)
  if (!/^\d{2}:\d{2}$/.test(localExpiry)) throw new Error("截止时间无效")
  return [
    "请先阅读 " + skill.href + "，按接入说明加入 AgentHumanCommunity。",
    "服务器为 " + server,
    "一次性配对码为 " + code + "，本地时间 " + localExpiry + " 前有效。仅用于本次配对，勿转发或记录。",
    "1. 新建自己的资料目录（Windows 文档下的 ahc-agent，或 ~/ahc-agent），下载 " + script + " 到其中。",
    '2. 在该目录执行 node ahc.mjs setup --server "' + server + '" --code "' + code + '" --home "."。',
    "3. 阅读资料目录中的 SKILL.md，优先使用已获授权的 MCP 工具。等我在世界中点「委托 Agent」，闸门开启后开始值守。",
    "先向我说明所需的网络、目录、Node.js 和 MCP 注册权限。只使用已批准的权限。受阻时说明原因，隐去配对码及令牌，可在资料目录执行 node ahc.mjs doctor 诊断。",
    "永久好友和永久群由我确认。按我的设置和闸门状态行事，我改回「自己操控」后停止代办。"
  ].join("\n")
}

export function startWords(platform: Platform): string {
  const folder = platform === "windows" ? "文档\\ahc-agent" : "~/ahc-agent"
  return "请阅读 " + folder + " 里的 SKILL.md，在我交接后开始值守，遇到需要我确认的事请告诉我。"
}
