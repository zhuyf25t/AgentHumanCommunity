import type { Model } from './schemaGraph'
import type { SchemaNode } from './SchemaNode'
import { ensure, literalTag, object } from './readSchema'

// JSON Schema 能描述单个字段的取值，下面补充跨字段关系、规范化与特有的名义类型。
export const nominalRecords = new Set([
  'ReadRequest', 'ClearRequest', 'CircleRenameRequest', 'SaveAsGroupRequest',
  'MoveToRequest', 'TeleportRequest', 'Tile'
])

const canonical = new Set([
  'CardAbout', 'CardBio', 'College', 'DisplayName', 'InterestTag', 'ChannelName',
  'CardProposal.note', 'MessageBody'
])

export const trimJvm = String.raw`s.replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, '')`
export const normalizeGlobalDraft = String.raw`export function normalizeGlobalDraft(raw: string): string {
  if (/[\u0000\ud800-\udfff]/u.test(raw)) return ''
  return raw.replace(/[\r\n\t]/g, ' ')
    .replace(/[\u0000-\u001f\u007f-\u009f\u202d\u202e]/g, '')
    .replace(/^ +| +$/g, '')
}`

export function normalizeString(key: string, schema: string): string {
  if (canonical.has(key)) schema += String.raw`.refine(s => !/^[\x00-\x20]|[\x00-\x20]$/.test(s))`
  switch (key) {
    case 'GlobalText': return schema + '.refine(s => normalizeGlobalDraft(s) === s)'
    case 'ZoneCount.name': return schema + String.raw`.refine(s => /[^\x00-\x20]/.test(s))`
    case 'MessageBody':
      return schema + String.raw`.refine(s => !/[\x00-\x09\x0b-\x1f\x7f-\x9f\u200b-\u200f\u2060-\u2064\ufeff]/u.test(s))`
    case 'ReportRequest.reason':
    case 'CardProposalRequest.note':
    case 'DirectorySearchTerm':
      return schema + `.transform(s => ${trimJvm})`
    case 'Email':
      return schema + `.transform(s => ${trimJvm}.toLowerCase())` +
        String.raw`.refine(s => /^[^@]+@[^@.]+(\.[^@.]+)+$/.test(s) &&
    !/[\x09-\x0d\x1c-\x20\u1680\u2000-\u2006\u2008-\u200a\u2028\u2029\u205f\u3000]/u.test(s))`
    default: return schema
  }
}

export function refineField(owner: string, field: string, schema: string): string {
  const key = owner + '.' + field
  switch (key) {
    case 'AgentGate.blockers':
    case 'CommandError.blockers':
      return schema + ".refine(xs => xs.length !== 2 || xs[0] === 'AgentOffline' && xs[1] === 'HumanControl')"
    case 'OwnerAsk.options':
      return schema + `.refine(xs => new Set(xs.map(s => ${trimJvm})).size === xs.length)`
    case 'FieldChangeListInterestTag.before':
    case 'FieldChangeListInterestTag.after':
    case 'CardFace.tags': return schema + '.refine(xs => new Set(xs).size === xs.length)'
    case 'GetGlobalChat.after': return schema + '.pipe(z.union([z.literal(0), GlobalSeqSchema]))'
    case 'GlobalLine.seq': return 'GlobalSeqSchema'
    case 'ReportRequest.seq': return schema + '.pipe(GlobalSeqSchema)'
    case 'Message.seq': return schema + ".brand<'PostedMessageSeq'>()"
    case 'Account.email': return String.raw`z.string().refine(s => s === s.toLowerCase() && !/^[\x00-\x20]|[\x00-\x20]$/.test(s)).pipe(${schema})`
    case 'RepelResult.avatar': return schema + `.refine((a): a is typeof a & {
      readonly controller: Extract<typeof a.controller, { kind: 'Agent' }>
    } => a.controller.kind === 'Agent' && a.controller.hp > 0)`
    default: return schema
  }
}

export function refineRecord(owner: string, node: SchemaNode): string {
  if (node.kind !== 'object') return ''
  switch (owner) {
    case 'FieldChangeDisplayName':
    case 'FieldChangeCardBio':
    case 'FieldChangeOptionCardAbout':
      return '.refine(v => v.before !== v.after)'
    case 'FieldChangeListInterestTag':
      return '.refine(v => v.before.length !== v.after.length || v.before.some((t, i) => v.after[i] !== t))'
    case 'CardPatch':
      return '.refine(v => Object.keys(v).length > 0)'
    case 'GameRules':
      return `.refine(v =>
    v.hpMax > 0 && v.mpMax > 0 && v.entryCost > 0 && v.entryCost <= v.mpMax &&
    v.teleportMaxCost >= v.teleportBaseCost && v.connectionTimeoutSec > v.wsPingSec &&
    v.agentTimeoutSec > v.observeMaxWaitSec)`
    case 'AgentGate':
      return `.refine(v =>
    (v.presence.agentLastSeen !== undefined || v.blockers.includes('AgentOffline')) &&
    (v.presence.delegation !== 'Human' || v.blockers.includes('HumanControl')))`
    case 'AtlasSnapshot': return '.refine(v => new Set(v.zones.map(zone => zone.zoneId)).size === v.zones.length)'
    case 'WorldInfo': return '.refine(v => new Set(v.maps.map(m => m.scene)).size === v.maps.length)'
    case 'ZoneCount': return '.refine(v => v.online <= v.capacity)'
    case 'InboxEntry': return '.refine(v => v.last === undefined ? v.unread === 0 : v.last.conversation === v.conversation)'
    case 'GlobalChatPage':
      return `.refine(v => v.lines.every((line, i) =>
    line.epoch === v.epoch && (i === 0 || (v.lines[i - 1]?.seq ?? 0) < line.seq)))`
    case 'OwnerAsk':
      return '.refine(v => Date.parse(v.askedAt) < Date.parse(v.expiresAt))'
    case 'Invitation':
      return `.refine((v): v is typeof v & (
    | { subject: Extract<typeof v.subject, { kind: 'ToCircle' }>; expiresAt?: never }
    | { subject: Exclude<typeof v.subject, { kind: 'ToCircle' }> }
  ) => v.from !== v.to && (v.subject.kind !== 'ToCircle' || v.expiresAt === undefined))`
    case 'Requests':
      return '.refine(v => deliveredInvitations(v.pending) && v.pending.every(i => i.to === v.pending[0]?.to))'
    case 'Relations':
      return `.refine(v => deliveredInvitations([...v.incoming, ...v.outgoing]) &&
    new Set(v.blocked).size === v.blocked.length &&
    new Set(v.friends.map(f => f.other)).size === v.friends.length &&
    v.friends.every(f => (f.tier.kind === 'Temporary') === (f.progress !== undefined)))`
    case 'Circle':
      return '.refine(v => new Set(v.members).size === v.members.length)'
    case 'Group':
      return `.refine(v =>
    new Set(v.members).size === v.members.length &&
    (v.members.length === 0 || v.members.includes(v.owner)) &&
    (v.phase.kind !== 'Voting' || v.members.length > 0 && v.phase.needed <= 50) &&
    (v.phase.kind !== 'Active' || v.members.length >= 3))`
    case 'DirectoryPage': {
      const cards = node.fields.get('cards')
      ensure(cards?.kind === 'array' && cards.maxItems !== undefined, owner, '目录未声明分页上限')
      const limit = cards.maxItems
      return `.refine((v): v is typeof v & (
    | { next?: never }
    | { cards: { readonly length: ${limit} }; next: NonNullable<typeof v.next> }
  ) => v.cards.every((card, i) => i === 0 || (v.cards[i - 1]?.handle ?? '') < card.handle) &&
    new Set(v.cards.map(card => card.accountId)).size === v.cards.length &&
    (v.next === undefined || v.cards.length === ${limit} && v.cards[${limit - 1}]?.handle === v.next))`
    }
    case 'AgentLink':
      if (literalTag(node, 'paired') !== undefined) return ''
      return `.refine((v): v is typeof v & (
    | { paired: false; pairedAt?: never }
    | { paired: true; pairedAt: NonNullable<typeof v.pairedAt> }
  ) => v.paired === (v.pairedAt !== undefined))`
    case 'ServerFrame':
      return literalTag(node, 'kind') === 'Roster' ? `.refine(v =>
    new Set(v.avatars.map(a => a.accountId)).size === v.avatars.length &&
    v.avatars.every(a => a.scene === v.avatars[0]?.scene))` : ''
    case 'WorldEvent':
      return literalTag(node, 'kind') === 'Repelled' ? '.refine(v => v.target !== v.by)' : ''
    default: return ''
  }
}

export function extraExports({name, metadata, node}: Model): string {
  switch (name) {
    case 'CommandError': {
      const statuses = object(metadata['x-http-status'], '#/components/schemas/CommandError/x-http-status')
      ensure(node.kind === 'oneOf' && Object.keys(statuses).length === node.cases.length, name, '错误状态映射不完整')
      for (const branch of node.cases) {
        const tag = literalTag(branch, 'kind')
        ensure(typeof tag === 'string', name, '错误分支缺 kind')
        const code = statuses[tag]
        ensure(typeof code === 'number' && Number.isInteger(code) && code >= 400 && code <= 599, name + '/' + tag, '错误状态码无效')
      }
      const json = JSON.stringify(statuses, Object.keys(statuses).sort(), 2)
      return `export const commandHttpStatus = Object.freeze(${json}) satisfies Record<CommandError['kind'], number>`
    }
    case 'CircleRate':
    case 'GreetRate': {
      ensure(node.kind === 'number' && node.minimum !== undefined && node.maximum !== undefined, name, '频率范围缺失')
      const variable = name === 'CircleRate' ? 'circleRateBounds' : 'greetRateBounds'
      return `export const ${variable} = Object.freeze({ min: ${node.minimum}, max: ${node.maximum} })`
    }
    case 'AgentSettings': {
      const defaults = object(metadata.default, name + '/default')
      ensure(node.kind === 'object' && [...node.required].every(k => Object.hasOwn(defaults, k)), name, '缺少推荐设置')
      return `export const agentSettingsDefaults = AgentSettingsSchema.parse(${JSON.stringify(defaults, Object.keys(defaults).sort(), 2)})`
    }
    case 'Invitation':
      return `export function deliveredInvitations(items: readonly Invitation[]): boolean {
  const seen = new Set<string>()
  for (const item of items) {
    const sub = item.subject
    if ((sub.kind === 'Acquaint' || sub.kind === 'Promote') && !item.expiresAt) return false
    const id = sub.kind === 'ToCircle' ? sub.circle : sub.kind === 'ToGroup' ? sub.group : item.from
    const key = [item.to, sub.kind, id].join('/')
    if (seen.has(key)) return false
    seen.add(key)
  }
  return true
}`
    default: return ''
  }
}
