import { afterEach, expect, it, vi } from 'vitest'
import { ReleaseIdSchema } from '../../src/apis/system/objects/ReleaseId'
import { CommandErrorSchema } from '../../src/apis/system/objects/CommandError'
import { MpSchema } from '../../src/apis/world/objects/avatars/Mp'
import { WorldInfoSchema } from '../../src/apis/world/objects/apiTypes/campus/WorldInfo'
import type { Outcome } from '../../src/platform/http/Outcome'
import type { Failure } from '../../src/platform/http/Failure'
import { invalidResponse } from '../../src/platform/http/decodeJson'
import { readAssets, refreshAssets, registerAssetScenes } from '../../src/platform/art/resources'
import { beginWorldInfo, getWorldInfoSnap, retryWorldInfo, setWorldInfo } from '../../src/features/world/stores/worldStore'
import { clearMp, getMpLedgerSnap, reconcileMpFailure, recordSpend, refundSpend, resetMp } from '../../src/features/world/stores/mpStore'
import { fixtures } from './samples'

vi.mock('../../src/platform/art/resources',()=>({
  readAssets:vi.fn(()=>null), refreshAssets:vi.fn(), registerAssetScenes:vi.fn()
}))

afterEach(() => {
  clearMp()
  vi.useRealTimers()
})

it('发布切换期间拒绝旧回调，保留最近完整场景并允许下一轮重试', () => {
  const first = WorldInfoSchema.parse(fixtures.info)
  const second = { ...first, release: ReleaseIdSchema.parse('rel-'+'2'.repeat(64)) }
  const third = { ...first, release: ReleaseIdSchema.parse('rel-'+'3'.repeat(64)) }
  const bad = { kind:'failed',failure:invalidResponse() } satisfies Outcome<never>
  const fail = beginWorldInfo()
  expect(fail).toBeTypeOf('function')
  expect(beginWorldInfo()).toBeNull()
  fail?.(bad)
  retryWorldInfo()
  const delayed = beginWorldInfo(first.release)
  const newest = beginWorldInfo(second.release)
  expect(newest).toBeTypeOf('function')
  expect(beginWorldInfo(second.release)).toBeNull()
  newest?.({kind:'succeeded',result:second})
  const current = getWorldInfoSnap()
  expect(current).toEqual(second)
  delayed?.({kind:'succeeded',result:first})
  delayed?.(bad)
  expect(getWorldInfoSnap()).toBe(current)
  expect(registerAssetScenes).toHaveBeenCalledTimes(1)
  expect(beginWorldInfo(second.release)).toBeNull()
  beginWorldInfo(third.release)?.(bad)
  expect(getWorldInfoSnap()).toBe(current)
  vi.mocked(readAssets).mockReturnValue({release:third.release})
  vi.mocked(refreshAssets).mockResolvedValue({release:third.release})
  for (let i=0;i<2;i++) {
    const mismatch = beginWorldInfo(third.release)
    expect(mismatch).toBeTypeOf('function')
    mismatch?.({kind:'succeeded',result:first})
    expect(getWorldInfoSnap()).toBe(current)
  }
  expect(refreshAssets).toHaveBeenCalledTimes(1)
  const pending = beginWorldInfo(third.release)
  setWorldInfo(third)
  pending?.(bad)
  expect(getWorldInfoSnap()).toEqual(third)
  expect(registerAssetScenes).toHaveBeenLastCalledWith(third)
  const accepted = getWorldInfoSnap()
  setWorldInfo({...third,maps:[...third.maps,...third.maps]})
  expect(getWorldInfoSnap()).toBe(accepted)
  expect(Object.isFrozen(accepted?.rules)).toBe(true)
})

it('MP 统计按起始时间去重、撤销与校正，迟到结果不能覆盖新状态', () => {
  vi.useFakeTimers()
  vi.setSystemTime(1000)
  const cost = MpSchema.parse(15)
  const zero = MpSchema.parse(0)
  const error = CommandErrorSchema.parse({ kind:'NotEnoughMp',current:3,required:15 })
  const failure = { kind:'command',error } satisfies Failure
  recordSpend(cost,1000)
  reconcileMpFailure(failure,1000)
  expect(getMpLedgerSnap()).toBeNull()
  resetMp(zero)
  expect(getMpLedgerSnap()?.base).toBe(0)
  recordSpend(cost,1000)
  recordSpend(zero,1001)
  expect(getMpLedgerSnap()?.spends).toEqual([])
  recordSpend(cost,1001)
  recordSpend(cost,1001)
  recordSpend(cost,1002)
  refundSpend(cost,1001)
  refundSpend(cost,1001)
  expect(getMpLedgerSnap()?.spends).toEqual([{sentAtMs:1002,cost}])
  vi.setSystemTime(1010)
  resetMp(MpSchema.parse(85))
  const accepted = getMpLedgerSnap()
  recordSpend(cost,1008)
  refundSpend(cost,1002)
  reconcileMpFailure(failure,1009)
  expect(getMpLedgerSnap()).toBe(accepted)
  expect(getMpLedgerSnap()).toEqual({base:85,asOfMs:1010,spends:[]})
  vi.setSystemTime(1030)
  reconcileMpFailure(failure,1020)
  expect(getMpLedgerSnap()?.base).toBe(3)
})
