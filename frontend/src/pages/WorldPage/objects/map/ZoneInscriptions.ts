// 一个片区的查看点文字：场景代号 → 地图原文 → 玩家读到的文字。
export type ZoneInscriptions = Readonly<Record<string, Readonly<Record<string, string>>>>
