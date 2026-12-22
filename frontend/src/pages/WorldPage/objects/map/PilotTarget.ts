import type { Pos } from './Pos'

// 逻辑目标只在输入或世界状态变化时更新。实际绘制位置由画布按帧采样。
export type PilotTarget = Readonly<{
  center: Pos
  motion: 'walk' | 'hold' | 'correct' | 'snap'
}>
