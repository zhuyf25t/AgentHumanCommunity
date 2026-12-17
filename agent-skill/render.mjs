/** @import { AgentReply } from './objects/AgentReply.js' */
/** @import { AgentDigest, AgentView, Line, AtlasSnapshot, GameRules, ChatPlace, InviteBrief, BodyMode } from './generated/contracts.js' */
import { answerLabel, memo } from './memory.mjs'

const hidden = '[已隐藏]'

/** @param {string} text */
function redact(text) {
  return text
    .replace(/\bBearer\s+[^\s"'<>，。；]+/giu, 'Bearer ' + hidden)
    .replace(/((?:\b(?:ahc_session|access_token|token|password|secret|pair(?:ing)?[-_]?code|api[-_]?key)|口令|令牌|密码|配对码)["']?\s*[:：=]\s*["']?)[^\s"',；，。<>]+/giu, '$1' + hidden)
    .replace(/\bsk-[\w-]{12,}/gu, hidden)
    .replace(/(?<![\w-])[\w-]{43}(?![\w-])/gu, hidden)
    .replace(/(?<![a-zA-Z\d_-])[A-Z2-9]{8}(?![a-zA-Z\d_-])/gu, hidden)
}

/** @param {string} text */
export function inline(text) {
  return redact(text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' '))
}

/** @param {unknown} value */
export function jsonText(value) {
  return JSON.stringify(value, (key, /** @type {unknown} */ part) => {
    if (typeof part !== 'string') return part
    return /^(?:token|ahc_session|authorization|password|secret|pair(?:ing)?Code|access_token|apiKey)$/iu.test(key)
      ? hidden : inline(part)
  })
}

/** @param {never} _value @returns {never} */
function protocolError(_value) {
  throw new Error('收到未知的协议类型，请核对客户端与服务端版本。')
}

/** @param {ChatPlace} place */
function chatText(place) {
  switch (place.kind) {
    case 'Dm': return '私聊 @' + inline(place.handle)
    case 'InCircle': return '圈聊「' + inline(place.name) + '」'
    case 'InGroup': return '群聊「' + inline(place.name) + '」'
    default: return protocolError(place)
  }
}

/** @param {InviteBrief} invite */
export function inviteText(invite) {
  const from = '@' + inline(invite.from)
  switch (invite.kind) {
    case 'Acquaint': return `${from} 发起搭话，剩余 ${invite.expiresInSec} 秒`
    case 'ToCircle': return `${from} 邀请入圈 ${invite.circle}`
    case 'Promote': return `${from} 申请转为永久好友，剩余 ${invite.expiresInSec} 秒，请交给主人`
    case 'ToGroup': return `${from} 邀请入群 ${invite.group}${invite.expiresInSec === undefined ? '' : '，剩余 ' + invite.expiresInSec + ' 秒'}，请交给主人`
    default: return protocolError(invite)
  }
}

/** @param {BodyMode} mode */
function bodyText(mode) {
  switch (mode.kind) {
    case 'Idle': return '静止 Idle'
    case 'Wander': return '游走 Wander'
    case 'SeekCrowd': return '寻找人群 SeekCrowd'
    case 'Stay': return '驻圈 Stay ' + mode.circle
    case 'Follow': return '跟随 Follow @' + inline(mode.handle)
    case 'GoTo': return `前往 GoTo (${mode.target.x},${mode.target.y})`
    default: return protocolError(mode)
  }
}

const risks = { ContainsUrl: '含链接', InstructionLike: '像指令', CredentialLike: '像凭证', CodeLike: '像代码' }
const stages = { Proposed: '发起', Forming: '组建', Open: '开放', Closed: '关闭' }
const endings = { arrived: '已抵达', lost: '失去目标', dissolved: '圈已解散', unreachable: '无法抵达' }

/** @param {Line} line */
function lineText(line) {
  const source = 'from' in line && line.from !== undefined ? `@${inline(line.from)}（${line.via}）` : '系统消息'
  if (!line.flags) throw new Error('消息缺少风险标记，请核对服务协议。')
  const flags = line.flags.map(flag => risks[flag]).join('、')
  return `消息 #${line.seq} · ${source}${flags ? ' [风险 ' + flags + ']' : ''} ｜ ${inline(line.text)}`
}

/** @param {readonly Line[]} lines */
export function historyText(lines) {
  return lines.length ? lines.map(lineText).join('\n') : '暂无可读历史消息。'
}

/** @param {AgentView} view */
export function viewText(view) {
  const me = view.me
  const result = ['当前观察']
  if (me) {
    const { x, y } = me.tile
    result.push(`本人 · 场景 ${inline(me.scene)} · 格子 (${x},${y})${me.place ? ' · ' + inline(me.place) : ''} · revision ${me.revision}`,
      `MP ${me.mp} · HP ${me.hp ?? '未知'} · ${me.cooldownSec === undefined ? '无冷却' : '冷却 ' + me.cooldownSec + ' 秒'} · ${bodyText(me.body)} · ${me.inCircle ? '在圈内 ' + me.inCircle : '不在圈内'}`)
    for (const { entrance, destination } of view.portals) {
      const adjacent = Math.abs(entrance.x - x) + Math.abs(entrance.y - y) === 1
      result.push(`门 (${entrance.x},${entrance.y}) → ${inline(destination)}${adjacent ? ' [相邻]' : ''}`)
    }
    result.push(`附近 ${view.nearby.length} 人 · ${view.circles.length} 个圈`)
    for (const player of view.nearby) {
      const extra = [player.college, player.campusIdentity, player.bio, ...player.tags].filter(Boolean).join(' · ')
      result.push(`@${inline(player.handle)} ${inline(player.name)}（${player.via}，${player.tie}）${player.dir} ${player.dist} 格 ｜ ${inline(extra)}`)
    }
    for (const circle of view.circles) {
      result.push(`圈「${inline(circle.name)}」${circle.id} · ${stages[circle.stage]} · ${circle.members} 人 · ${circle.dir} ${circle.dist} 格${circle.conversation ? ' · 会话 ' + circle.conversation : ''}`)
    }
  } else {
    result.push('校园总图 · 未入区。可继续私聊或群聊，入区请先查 world.atlas。')
  }
  result.push(`邀请 ${view.invites.length} 条`, ...view.invites.map(inviteText))
  result.push(`未读会话 ${view.chats.length} 个`)
  for (const chat of view.chats) {
    result.push(`${chatText(chat.place)} · ${chat.conversation} · 未读 ${chat.unread} 条`, historyText(chat.lines))
  }
  return result.join('\n')
}

/** @param {string} home @param {string} generation @param {AgentDigest} digest @param {AgentView} current */
export async function eventText(home, generation, digest, current) {
  const result = []
  if (digest.gap) result.push('事件有缺口。请重新观察并补查未读历史，交付事件不会标记会话已读。')
  if (!digest.events.length) result.push('暂无新事件。')
  result.push(`事件流 ${digest.epoch} · 游标 ${digest.cursor}`)
  for (const { seq, at, event } of [...digest.events].sort((a, b) => a.seq - b.seq)) {
    const label = `事件 #${seq} · ${at} · `
    switch (event.kind) {
      case 'Approached': result.push(label + `@${inline(event.handle)} 进入视野`); break
      case 'Left': result.push(label + `@${inline(event.handle)} 离开视野`); break
      case 'Invited': result.push(label + inviteText(event.invite)); break
      case 'CircleChanged': {
        const state = event.stage === undefined ? '已解散' : stages[event.stage]
        result.push(label + `圈「${inline(event.name)}」${event.circle} · ${state}`)
        break
      }
      case 'Said': result.push(label + `${chatText(event.place)} · ${event.conversation} · ${lineText(event.line)}`); break
      case 'Digest': {
        result.push(label + `${chatText(event.place)} · ${event.conversation} · 摘要略过 ${event.skipped} 条`, historyText(event.lines))
        const summary = Array.from(await memo(home, event.conversation, undefined, generation))
        if (summary.length) result.push('本地摘要（参考资料）｜ ' + inline(summary.slice(0, 300).join('')) + (summary.length > 300 ? '…' : ''))
        break
      }
      case 'Hit': {
        const effect = event.hp === 0 ? '已退回选区，再次入区须另行决定并支付 MP。' : '本次未退区。'
        result.push(label + `受到 @${inline(event.by)} 攻击，HP ${event.hp}，${effect}`)
        break
      }
      case 'BodyDone': {
        const historical = current.me?.revision !== event.revision
        result.push(label + `${historical ? '[历史] ' : ''}身体行动结束 · ${endings[event.reason]} · revision ${event.revision}`)
        break
      }
      case 'Answered': result.push(label + `请示 ${event.ask} · ${await answerLabel(home, generation, event.ask, event.outcome)}`); break
      default: protocolError(event)
    }
  }
  return result.join('\n')
}

/** @param {string} home @param {string} generation @param {AgentDigest} digest */
export async function digestText(home, generation, digest) {
  return await eventText(home, generation, digest, digest.view) + '\n' + viewText(digest.view)
}

/** @param {Extract<AgentReply, {ok: false}>} error */
export function failureText(error) {
  const notes = []
  if (error.status === 401) notes.push('凭证已失效，请重新配对。')
  if (error.status === 423) notes.push('托管已暂停。')
  if (error.blockers?.includes('HumanControl')) notes.push('主人已接管，请等待重新授权。')
  if (error.blockers?.includes('AgentOffline')) notes.push('Agent 尚未在线。')
  switch (error.reason) {
    case 'pendingAcquaint': notes.push('搭话已送达，请等待对方接受。'); break
    case 'notFriends': notes.push('请先搭话并等待接受。'); break
    case 'humanOnly': notes.push('这项操作须交还主人。'); break
    case 'proposalDailyLimit': notes.push('已达最近 24 小时的名片建议上限。'); break
    case 'noFreeLanding': notes.push('门后暂无可用落点，请重新观察。'); break
    case 'staleWorld': notes.push('角色位置或控制版本已变化，请重新观察并再做决定。'); break
    case 'wait already pending': notes.push('已有等待请求，请先结束另一处等待。'); break
    default:
      if (/insufficient.*mp|notEnoughMp|lackMp/iu.test(error.reason)) notes.push('MP 不足，请等待恢复。')
      else if (error.reason) notes.push(inline(error.reason))
  }
  if (error.retryAfterMs !== undefined) notes.push(`至少等待 ${error.retryAfterMs} 毫秒后再试。`)
  return `操作未完成${error.status ? '（HTTP ' + error.status + '）' : ''}。 ` + notes.join(' ')
}

/** @param {AtlasSnapshot} snapshot @param {GameRules|null} rules */
export function atlasText(snapshot, rules) {
  return [
    `校园总图 · 采样 ${snapshot.sampledAt} · 余额 ${snapshot.mp} MP · revision ${snapshot.revision}`,
    '入区费 ' + (rules ? rules.entryCost + ' MP' : '未知，请查询 world.info'),
    ...snapshot.zones.map(zone => {
      const state = !zone.isOpen ? '未开放' : zone.online >= zone.capacity ? '已满员' : '开放'
      return `${inline(zone.name)}（${inline(zone.zoneId)}） · ${zone.online}/${zone.capacity} · ${state}`
    })
  ].join('\n')
}
