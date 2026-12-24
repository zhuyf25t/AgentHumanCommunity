import { type ReleaseId } from '@/objects/system/ReleaseId'
import { type SceneId } from '@/objects/world/SceneId'

export type SceneArt = Readonly<{
  scene: SceneId
  release: ReleaseId
  ground: HTMLImageElement
  foreground: HTMLImageElement
  inspect: ReadonlyMap<number, string>
}>
