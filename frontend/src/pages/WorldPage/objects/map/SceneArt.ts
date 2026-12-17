import { type ReleaseId } from '../../../../apis/system/objects/ReleaseId'
import { type SceneId } from '../../../../apis/world/objects/campus/SceneId'

export type SceneArt = Readonly<{
  scene: SceneId
  release: ReleaseId
  ground: HTMLImageElement
  foreground: HTMLImageElement
  inspect: ReadonlyMap<number, string>
}>
