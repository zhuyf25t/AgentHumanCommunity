import type { AccountId } from '../../../../apis/identity/objects/AccountId'
import type { Circle } from '../../../../apis/social/objects/circles/Circle'

/** 眼下没有圈能请对方进来时，说清原因和下一步。 */
export function inviteHint(me: AccountId, target: AccountId, circles: readonly Circle[]): string {
  const mine = circles.filter(circle => circle.phase.kind !== 'Dissolved' && circle.members.includes(me))
  if (!mine.length) return '你还没有圈。和 TA 站近些，再点下方的「画圈」，圈里的人会自动收到邀请。'
  if (mine.every(circle => circle.members.includes(target))) return 'TA 已经和你在同一个圈里了。'
  if (mine.some(circle => circle.phase.kind === 'Proposed')) return '圈里还只有你一个人。等有人加入，才能再邀请别人。'
  return 'TA 已经收到邀请，或者圈是封闭的，只有圈主能请人。'
}
