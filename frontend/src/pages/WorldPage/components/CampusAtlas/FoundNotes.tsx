import { SceneIdSchema } from '@/apis/world/objects/campus/SceneId'
import { Dialog } from '@/components/ui/Dialog'
import { PixelButton } from '@/components/ui/PixelButton'
import { sceneName } from '@/features/world/functions/sceneName'

// 没收录中文名的场景不写标题，不把代号露给人看。
function placeOf(id: string): string | null {
  const scene = SceneIdSchema.safeParse(id)
  if (!scene.success) return null
  const name = sceneName(scene.data)
  return name === id ? null : name
}

// 在这一片散步时读到过的文字，按地方收在一起。没看过的不列，也不告诉人在哪儿。
export function FoundNotes({ name, found, left, close }: {
  name: string
  found: readonly { readonly scene: string; readonly texts: readonly string[] }[]
  left: number
  close: () => void
}): React.JSX.Element {
  return <Dialog title={name + ' · 看过的文字'} onDismiss={close}>
    <div data-testid="found-notes" className="text-text">
      {/* 关闭放在最前面：打开时焦点落在它上，长列表不会一下滚到底。 */}
      <div className="sticky -top-5 -mx-5 flex items-center justify-between gap-3 border-b-2 border-dotted border-line bg-panel-solid px-5 py-2">
        <p className="text-xs leading-5 text-muted">{left ? `还有 ${left} 处没遇见，慢慢走。` : '这一片的都在这儿了。'}</p>
        <PixelButton className="shrink-0 pointer-coarse:min-h-10" onClick={close}>关闭</PixelButton>
      </div>
      {found.map(({ scene, texts }) => {
        const place = placeOf(scene)
        return <section key={scene} className="mt-4 grid gap-2">
          {place && <h3 className="text-xs font-bold text-human">{place}</h3>}
          {texts.map(text => <p key={text} className="border-l-2 border-edge/20 pl-3 font-prose text-[15px] leading-7 [overflow-wrap:anywhere]">{text}</p>)}
        </section>
      })}
    </div>
  </Dialog>
}
