/** @import { Line } from '../../../agent-skill/generated/contracts.js' */
/** @import { NpcChoice } from '../../NpcChoice.js' */
/** @import { NpcDecision } from '../../NpcDecision.js' */
/** @import { NpcRole } from '../../NpcRole.js' */

/**
 * @param {NpcRole} role
 * @param {readonly NpcChoice[]} offered
 * @param {readonly Line[]} lines Only lines from the offered conversation, excluding self.
 * @returns {NpcDecision}
 */
export function choose(role, offered, lines) {
  const index = offered.findIndex(option => option.tool === 'agent.act')
  const choice = offered[index]
  if (choice?.tool !== 'agent.act') return null
  if (choice.action.kind !== 'Say') return { index }

  const latest = lines.filter(line => 'from' in line && line.flags?.length === 0)
    .sort((a, b) => b.seq - a.seq)[0]
  if (!latest) return null
  if (/(代写|帮我写|帮我做|替我做|替我写|直接给.{0,3}答案)/u.test(latest.text)) {
    return { index, text: '我可以陪你梳理概念，但不能代写作业。你卡在哪一步了？' }
  }
  if (/\bunknown\b/iu.test(latest.text) && /(属性|读取?|访问|name|\.)/iu.test(latest.text)) {
    return { index, text: '先收窄类型。确认它是非空对象，再用 "name" in value 检查属性是否存在，读取后还要检查属性值的类型。' }
  }
  return { index, text: role.reply }
}
