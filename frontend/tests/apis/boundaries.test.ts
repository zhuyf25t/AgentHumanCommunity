import { afterEach, expect, it, vi } from 'vitest'
import { decodeFrame } from '../../src/apis/realtime/openWorldSocket'
import { decodeCommandFailure } from '../../src/platform/http/decodeJson'
import { parseStrictJson } from '../../src/platform/http/parseStrictJson'
import { sendRequest } from '../../src/platform/http/sendRequest'
import type { BrowserRequest } from '../../src/platform/http/BrowserRequest'
import { CreateCircleAPI } from '../../src/apis/social/circles/CreateCircleAPI'
import { LoginRequestSchema } from '../../src/apis/identity/objects/apiTypes/LoginRequest'
import { PromoteRequestSchema } from '../../src/apis/social/objects/apiTypes/friends/PromoteRequest'
import { CircleInviteRequestSchema } from '../../src/apis/social/objects/apiTypes/circles/CircleInviteRequest'
import { CircleCreateRequestSchema } from '../../src/apis/social/objects/apiTypes/circles/CircleCreateRequest'
import { SendRequestSchema } from '../../src/apis/chat/objects/apiTypes/SendRequest'
import { RepelRequestSchema } from '../../src/apis/world/objects/apiTypes/control/RepelRequest'
import { PilotLeaseIdSchema } from '../../src/apis/realtime/objects/PilotLeaseId'
import { fixtures } from './samples'

afterEach(() => vi.unstubAllGlobals())

it('不同层和兄弟对象可复用字段名；同层按转义还原后的键查重', () => {
  const valid = String.raw`{"a":[{"a":"{\"a\":99}"},{"a":"\\"}],"b":"🙂"}`
  expect(parseStrictJson(valid)).toEqual(JSON.parse(valid))
  for (const text of [
    '{"a":1,"a":1}', '{"a":{"b":2,"\\u0062":1}}', '[{"x":2,"y":1,"x":0}]',
    '{"\\ud83d\\ude42":1,"🙂" :2}', '{"z":0,"\\u007a"  : 2}',
    '{"x":null,"n":{"x":0},"x":[]}', '{"__proto__":1,"__proto__":2}',
    '"\\ud800"', '"\\udfff"', '"\\u0000"', '["未结束]', '1 1'
  ]) expect(() => parseStrictJson(text)).toThrow()
  expect(decodeFrame('{"kind":"RoleChanged","role":"Pilot","ro\\u006ce":"Monitor"}')).toBeNull()
  expect(decodeCommandFailure(401,'application/json','{"kind":"Invalid","kind":"Unauthenticated"}'))
    .toMatchObject({ kind:'transport', reason:'response' })
})

it('等价十进制数可解码，拒绝上溢、下溢和舍入成其他十进制值的数字', () => {
  for (const raw of ['7.0','70e-1','0.07E+2','7.00e0','7000e-3']) {
    expect(decodeCommandFailure(429,'application/json','{"kind":"RateLimited","retryAfterMs":'+raw+'}'))
      .toEqual({ kind:'command', error:{ kind:'RateLimited', retryAfterMs:7 } })
  }
  expect(parseStrictJson('[0,-0.0,0.1250,1.2e-4,5e-324,9007199254740991]'))
    .toEqual([0,-0,0.125,0.00012,5e-324,Number.MAX_SAFE_INTEGER])
  for (const raw of ['9007199254740992','-9007199254740992','9007199254740991.1',
    '1.00000000000000001','0.10000000000000001','-1e-999','1e400','1e-324','1.1e-323']) {
    expect(() => parseStrictJson('{"x":[0,'+raw+']}')).toThrow()
    expect(decodeCommandFailure(429,'application/json','{"kind":"RateLimited","retryAfterMs":'+raw+'}'))
      .toMatchObject({ kind:'transport', reason:'response' })
  }
})

it('成功响应必须符合本次账号、消息、操作意图和目标', async () => {
  const { a, b, c, key, account, login, message, conversation, revision, inv } = fixtures
  const request = SendRequestSchema.parse({ conversation, key, body: message.body })
  const promote = PromoteRequestSchema.parse({ to:b })
  const invite = CircleInviteRequestSchema.parse({ circle:c, to:b, key })
  const lease = PilotLeaseIdSchema.parse(c)
  const repel = RepelRequestSchema.parse({ expected:revision, target:b })
  const credentials = LoginRequestSchema.parse(login)
  const mismatches: [BrowserRequest, unknown][] = [
    [{operation:'Login',input:credentials},{account,via:'Agent'}],
    [{operation:'Login',input:credentials},{account:{...account,email:'another@example.test'},via:'Human'}],
    [{operation:'Send',input:request},{...message,body:'另一条消息'}],
    [{operation:'Send',input:request},{...message,author:{kind:'System'}}],
    [{operation:'Send',input:request},{...message,author:{...message.author,via:'Agent'}}],
    [{operation:'Promote',input:promote},inv],
    [{operation:'Promote',input:promote},{...inv,to:c,subject:{kind:'Promote'}}],
    [{operation:'InviteCircle',input:invite},{...inv,subject:{kind:'ToCircle',circle:b}}],
    [{operation:'Repel',input:repel,lease},{kind:'ReturnedToAtlas',target:a}],
    [{operation:'SetVisibility',input:{invisible:true}},{invisible:false}]
  ]
  vi.stubGlobal('location',new URL('https://example.test'))
  for (const [input,payload] of mismatches) {
    vi.stubGlobal('fetch', async () => Response.json(payload))
    expect(await sendRequest(input)).toMatchObject({
      kind:'failed',failure:{kind:'transport',reason:'response'}
    })
  }
  vi.stubGlobal('fetch', async () => new Response('{"invisible":false,"invisible":true}',{
    headers:{'content-type':'application/json'}
  }))
  expect(await sendRequest({operation:'SetVisibility',input:{invisible:true}}))
    .toMatchObject({kind:'failed',failure:{reason:'response'}})
})

it('提交后改动表单，不会改变已发请求的验收条件', async () => {
  vi.stubGlobal('location',new URL('https://example.test'))
  const input = CircleCreateRequestSchema.parse({key:fixtures.key,name:fixtures.circle.name})
  vi.stubGlobal('fetch', async () => Response.json(fixtures.circle))
  const response = new CreateCircleAPI(input).send()
  input.name = CircleCreateRequestSchema.parse({key:fixtures.key,name:'新名字'}).name
  expect(await response).toMatchObject({ kind:'succeeded',result:fixtures.circle })
})
