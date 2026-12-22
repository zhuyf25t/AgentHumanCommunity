import type { Timestamp } from '../../../apis/system/objects/Timestamp'
import type { Failure } from '../../../platform/http/Failure'
import { describeFailure } from '../../../platform/http/describeFailure'

export function codePoints(value: string): number {
  return Array.from(value).length
}

export function remainingLabel(until: Timestamp, nowMs: number): string {
  const seconds = Math.max(0, Math.ceil((Date.parse(until) - nowMs) / 1000))
  const minutes = Math.floor(seconds / 60)
  const hours = Math.floor(minutes / 60)
  if (seconds < 60) return seconds + ' 秒'
  if (hours < 1) return minutes + ' 分 ' + String(seconds % 60).padStart(2, '0') + ' 秒'
  // 一小时以上不必读秒。
  if (hours < 24) return hours + ' 小时 ' + minutes % 60 + ' 分'
  return Math.floor(hours / 24) + ' 天 ' + hours % 24 + ' 小时'
}

export function socialErrorText(failure: Failure, nowMs: number): string {
  if (failure.kind === 'transport') {
    if (failure.reason === 'request') return '请检查输入后再试'
    return '暂时无法确认结果，请刷新查看或稍后重试'
  }
  const error = failure.error
  switch (error.kind) {
    case 'Cooldown': return '社交冷却中，' + remainingLabel(error.until, nowMs) + '后恢复'
    case 'NotEnoughMp': return 'MP 不足（需要 ' + error.required + '，当前 ' + error.current + '）'
    case 'OutOfRange': return '距离太远，请靠近到 ' + error.maxDistance + ' 格内'
    case 'Conflict':
      switch (error.reason) {
        case 'staleWorld': return '位置已变化，请稍后再试'
        case 'notInWorld': return '对方或你不在世界中'
        case 'alreadyFriends': return '你们已经是好友'
        case 'notTemporaryFriend': return '只有临时好友可以升级'
        case 'pendingAcquaint':
        case 'invitationPending': return '已发出邀请，等待对方回应'
        case 'notEligible': return '双方的聊天次数还未达到升级条件'
        case 'friendLimit': return '好友人数已达上限'
        case 'circleDissolved': return '圈已消散'
        case 'notSettled': return '圈稳定后才可以设置开放'
        case 'circleClosed': return '这个圈不开放加入'
        case 'alreadyMember': return '你已加入'
        case 'votePending': return '已有表决在进行'
        case 'voteExpired': return '表决已结束'
        case 'groupDissolved': return '群已解散'
        case 'groupVoting': return '群还在表决中'
        case 'groupFull': return '群人数已达上限'
        default: return describeFailure(failure)
      }
    case 'Forbidden':
      switch (error.reason) {
        case 'humanOnly': return '这一步只能由你本人操作'
        case 'notCreator': return '只有画圈的人可以这样做'
        case 'notMember': return '你不是成员'
        case 'blocked': return '存在屏蔽关系，无法继续'
        case 'conversation': return '当前没有此会话的权限'
        case 'notFriends': return '你们还不是好友'
        case 'permanentFriend': return '仅限永久好友'
        case 'groupOwner': return '仅群主可执行此操作'
        case 'delegatedToAgent': return '请先恢复本人控制'
        default: return describeFailure(failure)
      }
    case 'Invalid':
      if (error.field === 'opening') return '开场白无效，请输入不超过 200 个字的文字'
      return describeFailure(failure)
    case 'NotFound':
      if (error.what === 'invitation') return '邀请已过期或已处理'
      if (error.what === 'circle') return '圈不存在'
      return describeFailure(failure)
    default: return describeFailure(failure)
  }
}
