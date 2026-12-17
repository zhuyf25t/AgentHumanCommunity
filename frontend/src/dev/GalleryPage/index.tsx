import { useEffect, useState } from 'react'
import type { SkinId } from '../../apis/profile/objects/skins/SkinId'
import { Dialog } from '../../components/ui/Dialog'
import { PixelButton } from '../../components/ui/PixelButton'
import { PixelIcon, type PixelIconName } from '../../components/ui/PixelIcon'
import { PixelPanel } from '../../components/ui/PixelPanel'
import { ProgressBar } from '../../components/ui/ProgressBar'
import { campusIdentities } from '../../features/profile/campus'
import { AboutBlock, CampusLine } from '../../features/profile/components/CampusBadges'
import { SpriteFace } from '../../features/profile/components/SpriteFace'
import type { SpriteAtlas } from '../../platform/art/objects/SpriteAtlas'
import { readAssets, refreshAssets, setPreviewAssets } from '../../platform/art/resources'
import { loadSpriteAtlas, readSpriteAtlas, subscribeSpriteAtlas } from '../../platform/art/spriteAtlas'

type Preview = { kind: 'loading' } | { kind: 'failed' } | { kind: 'ready'; atlas: SpriteAtlas }
const icons: readonly PixelIconName[] = [
  'mail', 'contacts', 'bell', 'agent', 'card', 'people', 'invite',
  'world', 'home', 'chat', 'circle', 'wave', 'map', 'back'
]

function Gallery({ atlas }: { atlas: SpriteAtlas }) {
  const series = new Map<string, SkinId[]>()
  for (const [id, { series: name }] of atlas.rows) {
    const members = series.get(name) ?? []
    members.push(id)
    series.set(name, members)
  }
  return <>
    <p className="text-sm text-muted [overflow-wrap:anywhere]">图集版本 {atlas.release} · 共 {atlas.rows.size} 款</p>
    {Array.from(series, ([name, ids]) =>
      <section key={name} className="grid min-w-0 gap-3">
        <h2 className="font-bold text-human">{name}</h2>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(148px,100%),1fr))] gap-3">
          {ids.map(id => {
            const skin = atlas.rows.get(id)
            if (!skin) return null
            return <PixelPanel key={id} className="grid justify-items-center gap-2 p-3 text-center text-sm [overflow-wrap:anywhere]">
              <SpriteFace skinId={id} className="size-16 rounded-control" />
              <div className="flex min-w-0 items-center gap-1.5"><SpriteFace skinId={id} className="size-5 rounded" />{skin.name}</div>
              <small className="text-muted">第 {skin.row + 1} 行 · {id}</small>
            </PixelPanel>
          })}
        </div>
      </section>)}
  </>
}

export default function GalleryPage() {
  const [preview, setPreview] = useState<Preview>({ kind: 'loading' })
  const [dialog, setDialog] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let disposed = false
    let unsubscribe: (() => void) | undefined
    document.title = '美术预览 · 人机共栖'
    setPreview({ kind: 'loading' })
    queueMicrotask(async () => {
      if (disposed) return
      setPreviewAssets(true)
      try {
        const pending = refreshAssets()
        // Keep the same atlas snapshot available to both the row labels and SpriteFace.
        unsubscribe = subscribeSpriteAtlas(() => {
          const atlas = readSpriteAtlas()
          if (!disposed && atlas && readAssets()?.release === atlas.release) {
            setPreview({ kind: 'ready', atlas })
          }
        })
        const { release } = await pending
        if (disposed) return
        const atlas = await loadSpriteAtlas(release)
        if (!disposed && readAssets()?.release === atlas.release) {
          setPreview({ kind: 'ready', atlas })
        }
      } catch {
        if (!disposed) setPreview({ kind: 'failed' })
      }
    })
    return () => {
      disposed = true
      unsubscribe?.()
      setPreviewAssets(false)
    }
  }, [attempt])

  return <main className="mx-auto grid max-w-5xl grid-cols-[minmax(0,1fr)] gap-6 px-4 py-8">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-xl font-bold">美术预览 · 校园角色</h1>
      <PixelButton disabled={preview.kind === 'loading'} onClick={() => setAttempt(n => n + 1)}>
        {preview.kind === 'failed' ? '重试' : '刷新图集'}
      </PixelButton>
    </header>
    {preview.kind === 'loading' && <p role="status">正在读取角色图集…</p>}
    {preview.kind === 'failed' && <p role="alert" className="text-danger">角色资源读取失败，请检查本地资源后重试。</p>}
    {preview.kind === 'ready' && <Gallery atlas={preview.atlas} />}
    <PixelPanel className="grid gap-3 p-4">
      <h2 className="font-bold">校园身份</h2>
      {campusIdentities.map(campusIdentity => <CampusLine key={campusIdentity}
        face={{ college: '星海学院 · 天体物理与空间观测联合实验室', campusIdentity }} />)}
      <CampusLine face={{}} />
      <AboutBlock about={'喜欢在操场边寻找星座。\n每周五晚上，我会带上望远镜，邀请同学一起看月亮。'} open />
      <AboutBlock />
    </PixelPanel>
    <PixelPanel className="grid gap-4 p-4">
      <h2 className="font-bold">操作与状态</h2>
      <div className="flex flex-wrap gap-4 text-human">{icons.map(name => <PixelIcon key={name} name={name} />)}</div>
      <div className="flex flex-wrap gap-2">
        <PixelButton onClick={() => setDialog(true)}>打开对话框</PixelButton>
        <PixelButton pending>提交中…</PixelButton>
        <PixelButton disabled>暂不可用</PixelButton>
      </div>
      <ProgressBar label="HP" value={7} max={10} />
      <ProgressBar label="MP" value={30} max={100} />
      <ProgressBar label="进度" value={0} max={0} />
    </PixelPanel>
    {dialog && <Dialog title="键盘操作预览" onDismiss={() => setDialog(false)}>
      <p className="mb-4 text-sm text-muted">按 Esc 关闭，焦点会回到打开按钮。</p>
      <PixelButton onClick={() => setDialog(false)}>关闭</PixelButton>
    </Dialog>}
  </main>
}
