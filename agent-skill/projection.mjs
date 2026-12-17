import { strict as assert } from 'node:assert'
/** @import { SchemaObject } from 'ajv' */
/** @import { Content, ExportDocument, Operation, PathItem } from './objects/ExportDocument.js' */
/** @import { Manifest, Tool } from './objects/Manifest.js' */
/** @typedef {Record<string,SchemaObject>} Definitions */

/** Audit the only calls this client version knows how to send.
 * @type {Record<Tool['name'],[Tool['method'],string|null,string]>}
 */
const allowed = {
  'agent.act': ['POST', 'ActRequest', 'AgentView'],
  'agent.gate': ['GET', null, 'AgentGate'],
  'agent.history': ['GET', 'query', 'Line[]'],
  'agent.look': ['GET', null, 'AgentView'],
  'agent.proposal': ['POST', 'CardProposalRequest', 'CardProposal'],
  'agent.settings': ['GET', null, 'StoredAgentSettings'],
  'agent.wait': ['GET', 'query', 'AgentDigest'],
  'identity.me': ['GET', null, 'Actor'],
  'profile.card.skin': ['PUT', 'ChangeSkinRequest', 'PlayerCard'],
  'profile.skins': ['GET', null, 'Skin[]'],
  'world.atlas': ['GET', null, 'AtlasSnapshot'],
  'world.enter': ['POST', 'EnterWorldRequest', 'AgentGate'],
  'world.info': ['GET', null, 'WorldInfo'],
  'world.leave': ['POST', 'LeaveWorldRequest', 'AgentGate'],
  'world.portal': ['POST', 'UsePortalRequest', 'SelfStatus']
}
const paused = new Set(['agent.gate','agent.settings','agent.proposal','identity.me','profile.skins','world.info'])
/** @param {unknown} a @param {unknown} b @param {string} field */
const compare = (a, b, field) => assert.deepEqual(a, b, '契约不一致 ' + field)
/** @param {string} name */
const ref = name => ({ $ref: '#/$defs/' + name })
/** @param {Definitions} properties @param {string[]} [required] */
const record = (properties, required = Object.keys(properties)) =>
  ({ type: 'object', properties, required, additionalProperties: false })
/** @param {string} value */
const constant = value => ({ type: 'string', const: value })
/** @param {SchemaObject} schema @returns {string|undefined} */
const tag = schema => schema?.properties?.kind?.const ?? schema?.properties?.kind?.enum?.[0]

/** @template T @param {T|null|undefined} value @param {string} [name] @returns {T} */
function required(value,name) {
  assert.ok(value !== undefined && value !== null, '契约未声明 ' + name)
  return value
}

/** @param {SchemaObject} schema @param {(link:string)=>string} resolve @returns {SchemaObject} */
export function rewrite(schema, resolve) {
  if (!schema || typeof schema !== 'object') return schema
  /** @param {SchemaObject} v */
  const child = v => rewrite(v, resolve)
  return Object.fromEntries(Object.entries(schema).map(([k, v]) => {
    if (k === '$ref') return [k, resolve(v)]
    if (k === 'discriminator' && v.mapping) return [k, {
      ...v, mapping: Object.fromEntries(Object.entries(v.mapping).map(([n, r]) => {
        assert.ok(typeof r === 'string')
        return [n, resolve(r)]
      }))
    }]
    if (['properties', 'patternProperties', 'dependentSchemas', '$defs'].includes(k))
      return [k, Object.fromEntries(Object.entries(v).map(([n, s]) => {
        assert.ok(s && typeof s === 'object')
        return [n, child(s)]
      }))]
    if (['oneOf', 'anyOf', 'allOf', 'prefixItems'].includes(k)) return [k, v.map(child)]
    if (['items','contains','not','additionalProperties','if','then','else','propertyNames'].includes(k))
      return [k, child(v)]
    return [k, v]
  }))
}

/** @param {SchemaObject} schema */
export const localize = schema => rewrite(schema, r => {
  assert.match(r, /^#\/components\/schemas\/[^/]+$/)
  return r.replace('#/components/schemas/', '#/$defs/')
})

/** @param {Array<SchemaObject|null|undefined>} roots @param {Definitions} defs @returns {Definitions} */
export function closure(roots, defs) {
  /** @type {Set<string>} */
  const seen = new Set()
  /** @param {string} link */
  function visit(link) {
    assert.match(link, /^#\/\$defs\/[^/]+$/)
    const id = link.slice('#/$defs/'.length)
    const definition = required(defs[id],id)
    assert.ok(Object.hasOwn(defs, id) && Object.keys(definition).length, '未定义 ' + link)
    if (!seen.has(id)) {
      seen.add(id)
      rewrite(definition, visit)
    }
    return link
  }
  roots.forEach(s => { if (s) rewrite(s, visit) })
  return Object.fromEntries([...seen].sort().map(k => [k, required(defs[k],k)]))
}

/** @param {PathItem} item @param {string} method @returns {Operation} */
function operation(item,method) {
  if (method === 'GET') return required(item.get,method)
  if (method === 'PUT') return required(item.put,method)
  if (method === 'POST') return required(item.post,method)
  throw new Error('未登记的请求方法')
}

/** @param {ExportDocument} api @param {Manifest} manifest */
export function checkOperations(api, manifest) {
  /** @param {Content} value */
  const schema = value => localize(value.content['application/json'].schema)
  const roots = []
  compare(manifest.format, 'ahc-tools/1', 'format')
  compare(manifest.tools.map(t => t.name), Object.keys(allowed), 'tools')
  const defs = Object.fromEntries(Object.entries(api.components.schemas).map(([n, s]) => [n, localize(s)]))
  /** @type {Record<string,number>} */
  const statuses = required(defs.CommandError,'CommandError')['x-http-status']
  const registered = Object.entries(api.paths).flatMap(([path,item]) =>
    Object.entries(item).filter(([,op]) => !Array.isArray(op) && op.tags?.includes('agent-tool'))
      .map(([method]) => method.toUpperCase() + ' ' + path))
  compare(registered.sort(),manifest.tools.map(t => t.method + ' ' + t.path).sort(),'agent-tool')
  for (const entry of manifest.tools) {
    const { name, path, method, input, output } = entry
    const [verb, body, result] = allowed[name]
    compare(path, '/api/v1/' + name.replaceAll('.', '/'), name)
    compare(method, verb, name)
    compare(entry.auth, name === 'world.info' ? 'none' : 'bearer', name)
    compare(entry.csrf, verb !== 'GET', name)
    compare(entry.gated, !paused.has(name), name)
    const item = required(api.paths[path],path)
    const op = operation(item,verb)
    assert.ok(op.tags.includes('agent-tool'), name)
    compare(entry.summary, op.summary, name)
    compare(entry.description, op.description, name)
    const params = [...(item.parameters ?? []), ...(op.parameters ?? [])]
    compare(op.security?.some(r => Object.hasOwn(r,'agentBearer')) ?? false,
      entry.auth === 'bearer',name + '.security')
    const csrf = params.filter(p => p.in === 'header' && p.name === 'X-AHC-CSRF')
    compare(csrf.length,entry.csrf ? 1 : 0,name + '.csrf')
    if (entry.csrf) {
      compare(csrf[0]?.required,true,name + '.csrf.required')
      compare(csrf[0]?.schema.const,'1',name + '.csrf.value')
    }
    if (entry.auth === 'none') assert.ok(!op.security?.length,name + '.security')
    const query = params.filter(p => p.in === 'query')
    assert.ok(!params.some(p => p.in === 'path' || p.in === 'cookie'), name)
    const fields = Object.fromEntries(query.map(p => [p.name, localize(p.schema)]))
    const must = query.filter(p => p.required).map(p => p.name).sort()
    const expectedInput = {
      path: null, query: query.length ? record(fields, must) : null,
      body: op.requestBody ? schema(op.requestBody) : null
    }
    compare(input, query.length || expectedInput.body ? expectedInput : null, name + '.input')
    compare(input?.body?.$ref ?? (query.length ? 'query' : null),
      body && body !== 'query' ? ref(body).$ref : body, name + '.body')
    const success = op.responses['200']
    compare(output, success ? schema(success) : null, name + '.output')
    compare(output?.type === 'array' ? output.items.$ref : output?.$ref, ref(result.replace('[]', '')).$ref, name)
    if (result.endsWith('[]')) compare(output?.type, 'array', name)
    const errors = new Map()
    for (const [kind, status] of Object.entries(statuses)) {
      if ((status === 401 && entry.auth === 'none') || (status === 423 && !entry.gated)) continue
      if (!op.responses.default && !op.responses[status]) continue
      if (!errors.has(status)) errors.set(status, [])
      errors.get(status).push(kind)
    }
    compare(entry.errors, [...errors].sort(([a],[b]) => a-b).map(([status, kinds]) => ({
      status, kinds: kinds.sort()
    })), name + '.errors')
    roots.push(input?.query, input?.body, output)
    for (const [code, response] of Object.entries(op.responses)) {
      if (!code.startsWith('2')) roots.push(schema(response))
    }
  }
  compare(closure(roots, defs), manifest.$defs, '$defs')
  assert.ok(!manifest.$defs.ArtIndex && !manifest.$defs.PilotLeaseId)
  const card = operation(required(api.paths['/api/v1/profile/self-card']),'GET')
  compare(schema(required(card.responses['200'])).$ref, ref('PlayerCard').$ref, 'self.card')
  return defs
}

/** @param {Manifest} manifest */
export function project(manifest) {
  const defs = manifest.$defs
  /** @param {SchemaObject|null|undefined} source @returns {SchemaObject} */
  const deref = source => {
    const s = required(source)
    return s.$ref ? required(defs[s.$ref.split('/').at(-1)],s.$ref) : s
  }
  const http = Object.fromEntries(manifest.tools.map(t => [t.name, t.input?.query ?? t.input?.body]))
  /** @param {SchemaObject|null|undefined} s @param {string[]} names @param {string[]} [optional] @returns {SchemaObject} */
  const fields = (s, names, optional = []) => {
    const object = deref(s)
    compare(object.additionalProperties, false, names.join('.'))
    compare(Object.keys(object.properties).sort(), [...names, ...optional].sort(), names.join('.'))
    compare([...(object.required ?? [])].sort(), [...names].sort(), names.join('.'))
    return object.properties
  }
  /** @param {SchemaObject} schema @param {string} expected */
  const link = (schema, expected) => compare(schema.$ref, ref(expected).$ref, expected)
  /** @param {string} id @param {Record<string,string[]>} keys @returns {Definitions} */
  const variants = (id, keys) => {
    /** @type {SchemaObject[]} */
    const values = required(defs[id],id).oneOf.map(deref)
    compare(values.map(tag).sort(), Object.keys(keys).sort(), id)
    return Object.fromEntries(values.map(v => {
      const name = required(tag(v),id)
      const members = required(keys[name],name)
      const must = members.filter(k => !k.endsWith('?'))
      const optional = members.filter(k => k.endsWith('?')).map(k => k.slice(0,-1))
      const props = fields(v, ['kind', ...must], optional)
      compare(props.kind.const ?? props.kind.enum, props.kind.const ? name : [name], id)
      return [name, props]
    }))
  }

  const act = variants('AgentAction', {
    Say: ['to','text','key'], Greet: ['to','key','opening?'], Answer: ['to','accept'],
    Promote: ['to'], DrawCircle: ['name','key'], Join: ['circle'], Leave: ['circle'],
    Body: ['mode','expected'], Read: ['conversation'], Ask: ['question','options'],
    InviteTo: ['to','circle'], Block: ['to','reason']
  })
  const modes = variants('BodyMode', {
    Idle: [], Wander: [], SeekCrowd: [], Follow: ['handle'], Stay: ['circle'], GoTo: ['target']
  })
  assert.ok(modes.GoTo && modes.Stay)
  assert.ok(act.Body && act.Answer && act.Say && act.Greet && act.DrawCircle && act.Read &&
    act.InviteTo && act.Join && act.Leave && act.Ask && act.Block)
  assert.ok(defs.AgentView && defs.MeBrief && defs.Blocker && defs.CardFace && defs.MessageBody)
  const tile = fields(defs.Tile, ['x', 'y'])
  for (const coord of Object.values(tile))
    compare([coord.type, coord.minimum, coord.maximum], ['integer', -2147483648, 2147483647], 'Tile')
  link(modes.GoTo.target, 'Tile')
  link(modes.Stay.circle, 'CircleId')
  link(act.Body.expected, 'WorldRevision')
  link(act.Body.mode, 'BodyMode')
  link(act.Answer.to, 'InviteTarget')
  link(act.Say.to, 'RoomTarget')
  link(act.Say.text, 'MessageBody')
  link(act.Greet.opening, 'MessageBody')
  for (const action of [act.Say,act.Greet,act.DrawCircle]) link(action.key,'IdempotencyKey')
  for (const action of [act.InviteTo,act.Join,act.Leave]) link(action.circle,'CircleId')
  link(act.Read.conversation, 'ConversationId')
  link(defs.AgentView.properties.me,'MeBrief')
  link(defs.MeBrief.properties.scene,'SceneId')
  link(defs.MeBrief.properties.revision,'WorldRevision')
  link(defs.MeBrief.properties.tile,'Tile')
  link(defs.AgentView.properties.portals.items,'PortalBrief')
  const door = fields(defs.PortalBrief,['entrance','destination'])
  link(door.entrance,'Tile')
  link(door.destination,'SceneId')
  /** @type {SchemaObject[]} */
  const errors = deref(defs.CommandError).oneOf.map(deref)
  const pausedError = errors.find(b => tag(b) === 'Paused')
  const reasons = fields(pausedError,['kind','blockers']).blockers
  compare(reasons.minItems,1,'Paused.blockers')
  link(reasons.items,'Blocker')
  compare(reasons.maxItems,defs.Blocker.enum.length,'Paused.blockers')
  link(fields(defs.ActRequest, ['action']).action, 'AgentAction')
  const portal = fields(http['world.portal'], ['expected','entrance'])
  link(portal.entrance, 'Tile')
  link(portal.expected, 'WorldRevision')
  link(fields(http['world.leave'], ['expected']).expected, 'WorldRevision')
  const enter = fields(http['world.enter'], ['zoneId','expected'])
  link(enter.expected, 'WorldRevision')
  link(enter.zoneId, 'ZoneId')
  fields(defs.ZoneCount, ['zoneId','name','online','capacity','isOpen'])
  fields(http['profile.card.skin'], ['expected','skinId'])
  const history = fields(http['agent.history'], ['conversation'], ['before','limit'])
  link(history.conversation, 'ConversationId')
  const wait = fields(http['agent.wait'], [], ['epoch','after','timeout'])
  for (const n of [deref(history.before),deref(wait.after)])
    compare([n.type,n.minimum,n.maximum],['integer',0,Number.MAX_SAFE_INTEGER],'cursor')
  const proposal = fields(http['agent.proposal'], ['patch','note'])
  const patch = fields(proposal.patch, [], ['displayName','bio','tags','about'])
  const changes = Object.fromEntries(Object.entries(patch).map(([name, change]) => {
    const pair = name === 'about' ? fields(change, [], ['before','after']) : fields(change, ['before','after'])
    compare(pair.before, pair.after, 'CardPatch.' + name)
    return [name, pair.after]
  }))
  for (const text of [proposal.note,act.Ask.question,act.Ask.options.items,act.Block.reason,defs.MessageBody]) {
    assert.ok(text.type === 'string' && text.minLength === 1 && Number.isSafeInteger(text.maxLength),
      '缺少文本上下界')
  }
  assert.ok(act.Ask.options.minItems > 0 && act.Ask.options.maxItems >= act.Ask.options.minItems)
  assert.ok(changes.tags.maxItems > 0 && changes.tags.maxItems === defs.CardFace.properties.tags.maxItems)
  link(changes.about, 'CardAbout')
  link(changes.tags.items, 'InterestTag')
  link(changes.bio, 'CardBio')
  link(changes.displayName, 'DisplayName')
  /** @type {SchemaObject[]} */
  const targets = deref(defs.InviteTarget).oneOf.map(deref)
  compare(targets.map(t => tag(t) ?? t.type).sort(), ['ToCircle','ToGroup','string'], 'InviteTarget')
  const ModelInviteTarget = { oneOf: targets.filter(t => tag(t) !== 'ToGroup') }
  const ModelAction = { oneOf: Object.entries(act).filter(([id]) => id !== 'Promote').map(([id, props]) => {
    const { key, ...publicFields } = props
    if (id === 'Answer') publicFields.to = ref('ModelInviteTarget')
    return record(publicFields, Object.keys(publicFields).filter(k => k !== 'opening'))
  }) }
  const then_wait = { type: 'boolean', description: '省略时动作成功后继续等待，false 立即返回回执。' }
  /** @param {Definitions} properties @param {string[]} [must] */
  const follow = (properties, must = Object.keys(properties)) => record({ ...properties, then_wait }, must)
  const revision = act.Body.expected
  const BodyInput = { type: 'object', oneOf: Object.entries(modes).map(([id, props]) => {
    const params = Object.fromEntries(Object.entries(props).filter(([k]) => k !== 'kind'))
    return follow({ mode: constant(id === 'SeekCrowd' ? 'crowd' : id.toLowerCase()), ...params, expected:revision })
  }) }
  const aboutHelp = '省略 about 保留长介绍，填写正文替换，明确清空才传空串。禁止 null 和原值。'
  const greetHelp = '无开场白时省略 opening，填写时禁止空串或 null。'
  const ProposalInput = {
    ...record({
      why: proposal.note, name: changes.displayName, bio: changes.bio,
      tags: { type: 'string', description: '以逗号分隔的兴趣标签，留空可清除。' },
      about: { oneOf: [changes.about, constant('')], description: aboutHelp }
    }, ['why']),
    minProperties: 2
  }
  const WaitInput = record({ timeout: { ...wait.timeout, maximum: Math.min(wait.timeout.maximum ?? 25,25) } }, [])
  /** @type {Partial<Record<Tool['name'],SchemaObject>>} */
  const custom = { 'agent.proposal':ref('ProposalInput'), 'agent.act':record({ action:ref('ModelAction') }),
    'agent.wait':ref('WaitInput') }
  const DoInput = { type: 'object', oneOf: manifest.tools.map(t => {
    const input = custom[t.name] ?? http[t.name]
    const info = t.name === 'agent.act' ? greetHelp : t.name === 'agent.proposal' ? aboutHelp : ''
    const properties = { tool: constant(t.name), ...(input ? { input } : {}) }
    return { ...record(properties, t.name === 'agent.wait' ? ['tool'] : Object.keys(properties)),
      description: t.description + info }
  }) }
  const conversation = history.conversation
  /** @type {Record<string,[SchemaObject,string]>} */
  const model = {
    ahc_wait: [WaitInput, '等待下一批事件，timeout 默认 25 秒。'],
    ahc_look: [record({}), '只读取最新视图和版本，不标记已读。'],
    ahc_say: [follow({ to: act.Say.to, text: act.Say.text }), '给 @账号名 或完整会话编号发言。'],
    ahc_greet: [follow({ handle: act.Greet.to, opening: act.Greet.opening }, ['handle']), '向玩家搭话。' + greetHelp],
    ahc_answer: [follow({ to: ref('ModelInviteTarget'), accept: act.Answer.accept }), '回应临时邀请，永久关系交给主人。'],
    ahc_invite: [follow({ handle: act.InviteTo.to, circle: act.InviteTo.circle }), '邀请对方加入指定的圈。'],
    ahc_ask: [follow({ question: act.Ask.question, options: act.Ask.options }), '给主人提交问题和选项。'],
    ahc_body: [BodyInput, '按本次 me.revision 行动。goto 目标为本场景的一格。'],
    ahc_use_portal: [deref(http['world.portal']), '明确调用一次过门。填本次版本和相邻入口，冲突后先重新观察。'],
    ahc_read: [record({ conversation }), '将会话标为已读。'],
    ahc_history: [record({ conversation, limit: history.limit }, ['conversation']), '读取历史，不标已读。默认 20 行。'],
    ahc_memo: [record({ conversation, text: { type: 'string', maxLength: 1500 } }, ['conversation']), '读取本地摘要。给 text 替换摘要。'],
    ahc_gate: [follow({ timeout: { type: 'integer',minimum: 0,maximum: 60 } }, []), '检查托管权，默认最多等待 20 秒。'],
    ahc_do: [DoInput, '按 tool 选择已授权的业务输入。' + aboutHelp + greetHelp],
    ahc_profile: [record({}), '查看本人资料及允许披露的范围。'],
    ahc_note: [record({ text: { type: 'string',minLength: 1,maxLength: 500 }, about: ref('Handle'),
      from: conversation, private: { type: 'boolean' } }, ['text']), '记录单行笔记。about 为账号名，永久会话资料标记 private。'],
    ahc_block: [follow({ handle: act.Block.to, reason: act.Block.reason }), '屏蔽骚扰者并说明理由。'],
    ahc_list_skins: [record({}), '查询可用皮肤。'],
    ahc_change_skin: [deref(http['profile.card.skin']), '按本人原皮肤和目标皮肤换装。'],
    ahc_propose: [ProposalInput, '填写 why 和至少一项名片改动，等待主人审批。' + aboutHelp]
  }
  const projected = { ModelInviteTarget, ModelAction, BodyInput, ProposalInput, WaitInput, DoInput }
  const all = { ...defs, ...projected }
  const tools = Object.entries(model).map(([name,[schema,description]]) =>
    ({ name, description, inputSchema: { ...schema, $defs: closure([schema], all) } }))
  compare(tools.length, 20, 'tools/list')
  return { tools, projected, model: Object.fromEntries(Object.entries(model).map(([n,[s]]) => [n,s])) }
}
