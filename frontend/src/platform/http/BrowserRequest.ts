import type { z } from 'zod/v3'
import { routes, type Validator } from './operations'
import { type PilotLeaseId } from '../../apis/realtime/objects/PilotLeaseId'

type Routes = typeof routes
type Operation = keyof Routes
type Decoded<V> = V extends Validator ? z.output<V> : void
export type SuccessFor<K extends Operation> = Decoded<Routes[K]['output']>

// 每个操作只允许自身的业务参数和授权字段。调用方不能另传方法、地址、状态码或校验器。
export type BrowserRequest = {
  [K in Operation]: { readonly operation: K }
    & (Routes[K]['input'] extends null
        ? { readonly input?: never }
        : { readonly input: Decoded<Routes[K]['input']> })
    & (Routes[K]['pilot'] extends true
        ? { readonly lease: PilotLeaseId }
        : { readonly lease?: never })
}[Operation]

export function routeFor(operation: Operation) {
  if (typeof operation !== 'string' || !Object.hasOwn(routes, operation)) {
    throw new TypeError('未知操作')
  }
  return routes[operation]
}

// 筛选条件在发请求时捕获，避免等待期间的页面操作改变响应的验收条件。
export function responseFor(request: BrowserRequest): Validator | null {
  switch (request.operation) {
    case 'Register': {
      const { email, handle } = routes.Register.input.parse(request.input)
      return routes.Register.output.refine(actor => actor.via === 'Human' &&
        actor.account.email === email && actor.account.handle === handle)
    }
    case 'Login': {
      const { email } = routes.Login.input.parse(request.input)
      return routes.Login.output.refine(actor => actor.via === 'Human' && actor.account.email === email)
    }
    case 'GetMe':
      return routes.GetMe.output.refine(actor => actor.via === 'Human')
    case 'GetHistory': {
      const { conversation, before, limit = 20 } = request.input
      return routes.GetHistory.output.refine(rows => rows.length <= limit && rows.every((row, index) => {
        const upper = index === 0 ? before : rows[index - 1]?.seq
        return row.conversation === conversation && (upper === undefined || row.seq < upper)
      }))
    }
    case 'GetCard': {
      const { accountId } = request.input
      return routes.GetCard.output.refine(card => card.accountId === accountId)
    }
    case 'BrowseDirectory': {
      const { after } = request.input
      return routes.BrowseDirectory.output.refine(page =>
        after === undefined || page.cards.every(card => card.handle > after))
    }
    case 'PutCard': {
      const face = JSON.stringify(routes.PutCard.input.parse(request.input).after)
      return routes.PutCard.output.refine(card => JSON.stringify(card.face) === face)
    }
    case 'ChangeSkin': {
      const { skinId } = request.input
      return routes.ChangeSkin.output.refine(card => card.face.skinId === skinId)
    }
    case 'Send': {
      const { conversation, body } = request.input
      return routes.Send.output.refine(row => row.conversation === conversation && row.body === body &&
        row.author.kind === 'Player' && row.author.via === 'Human')
    }
    case 'ClearHistory': {
      const { conversation } = request.input
      return routes.ClearHistory.output.refine(result => result.conversation === conversation)
    }
    case 'Acquaint':
    case 'Promote': {
      const { operation, input: { to } } = request
      return routes[operation].output.refine(invite => invite.to === to && invite.subject.kind === operation)
    }
    case 'InviteGroup': {
      const { group, to } = request.input
      return routes.InviteGroup.output.refine(invite => invite.to === to &&
        invite.subject.kind === 'ToGroup' && invite.subject.group === group)
    }
    case 'InviteCircle': {
      const { circle, to } = request.input
      return routes.InviteCircle.output.refine(invite => invite.to === to &&
        invite.subject.kind === 'ToCircle' && invite.subject.circle === circle)
    }
    case 'SaveAsGroup': {
      const { name } = request.input
      return routes.SaveAsGroup.output.refine(group => group.name === name)
    }
    case 'RespondGroup': {
      const { group } = request.input
      return routes.RespondGroup.output.refine(result => result.id === group)
    }
    case 'CreateCircle': {
      const { name } = request.input
      return routes.CreateCircle.output.refine(circle => circle.name === name)
    }
    case 'JoinCircle':
    case 'RespondCircle': {
      const { circle } = request.input
      return routes[request.operation].output.refine(result => result.id === circle)
    }
    case 'RenameCircle': {
      const { circle, name } = request.input
      return routes.RenameCircle.output.refine(result => result.id === circle && result.name === name)
    }
    case 'SetOpenness': {
      const { circle, openness } = request.input
      return routes.SetOpenness.output.refine(result => result.id === circle &&
        result.phase.kind === 'Settled' && result.phase.openness === openness)
    }
    case 'PutSettings': {
      const settings = JSON.stringify(routes.PutSettings.input.parse(request.input))
      return routes.PutSettings.output.refine(result => JSON.stringify(result.settings) === settings)
    }
    case 'ProposeCard': {
      const { note, patch } = routes.ProposeCard.input.parse(request.input)
      const expectedPatch = JSON.stringify(patch)
      return routes.ProposeCard.output.refine(result => result.note === note &&
        JSON.stringify(result.patch) === expectedPatch)
    }
    case 'SetVisibility': {
      const { invisible } = request.input
      return routes.SetVisibility.output.refine(result => result.invisible === invisible)
    }
    case 'SayGlobal': {
      const { text } = request.input
      return routes.SayGlobal.output.refine(line => line.text === text)
    }
    case 'EnterWorld':
      return routes.EnterWorld.output.refine(gate => gate.presence.scene !== undefined)
    case 'LeaveWorld':
      return routes.LeaveWorld.output.refine(gate => gate.presence.scene === undefined)
    case 'SetDelegation': {
      const { choice } = request.input
      return routes.SetDelegation.output.refine(({ presence }) => choice === 'Take20'
        ? presence.manualUntil !== undefined && presence.delegation === 'Agent'
        : presence.delegation === choice && presence.manualUntil === undefined)
    }
    case 'Repel': {
      const { target } = request.input
      return routes.Repel.output.refine(result =>
        (result.kind === 'InScene' ? result.avatar.accountId : result.target) === target)
    }
    case 'GetGlobalChat': {
      const { epoch, after } = request.input
      return routes.GetGlobalChat.output.refine(page =>
        page.epoch !== epoch || after === undefined || page.lines.every(line => line.seq > after))
    }
    default:
      return routeFor(request.operation).output
  }
}
