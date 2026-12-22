import type { AccountId } from '../../../../apis/identity/objects/AccountId'
import type { Circle } from '../../../../apis/social/objects/circles/Circle'
import { phaseLabel } from '../../../../features/social/functions/circlePhase'
import type { circleBanner } from './circleBanner'

/** 横幅上的一句话：这个圈到了哪一步，眼下能做什么。 */
export function circleStanding(me: AccountId, kind: NonNullable<ReturnType<typeof circleBanner>>['kind'], { phase, creator }: Circle, nowMs: number): string {
  const inside = kind === 'member'
  if (phase.kind !== 'Settled') return (inside ? '你在圈里 · ' : '附近的圈 · ') + phaseLabel(phase, nowMs) +
    (!inside ? ' · 凭邀请加入' : phase.kind === 'Forming' ? ' · 点人邀请' : '')
  if (phase.openness === 'Open') return inside ? '成圈了 · 开放，走进来就能加入' : '附近的圈 · 开放，加入就能聊'
  return !inside ? '附近的圈 · 封闭，要圈主邀请' : creator === me ? '成圈了 · 封闭，只有你能请人' : '成圈了 · 封闭，由圈主请人'
}
