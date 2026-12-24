import { useState } from 'react'
import type { ZoneId } from '@/objects/world/ZoneId'
import { Wordmark } from '@/pages/components/navigation/Wordmark'
import { LapsedNote } from '@/pages/components/navigation/LapsedNote'
import { PixelButton } from '@/components/ui/PixelButton'
import { PixelPanel } from '@/components/ui/PixelPanel'
import { useMapDialog } from '../../hooks/useMapDialog'
import { AtlasCredit } from './AtlasCredit'
import { AtlasStroll } from './AtlasStroll'
import { useAtlasArt } from './hooks/atlasArt'

function useStroll(start: boolean, here: ZoneId | null) {
  const { data, failed, reload } = useAtlasArt()
  const [near, setNear] = useState(start)
  return {
    picture: data ? <AtlasStroll data={data} near={near} here={here} approach={() => setNear(true)} className="absolute inset-0" />
      : <div className="absolute inset-0 grid place-content-center justify-items-center gap-2 p-4 text-center text-sm text-muted">
        <p role="status">{failed ? '校园底图暂时不可用' : '正在加载校园底图…'}</p>
        {failed && <PixelButton onClick={reload}>重新加载底图</PixelButton>}
      </div>,
    toggle: data && <PixelButton aria-pressed={near} onClick={() => setNear(!near)}>{near ? '看整张图' : '走近看看'}</PixelButton>
  }
}

// 游客的第一眼：校园铺满窗口，先逛着，想进去再登录。
export function GuestCampus() {
  const { picture, toggle } = useStroll(true, null)
  return <section aria-label="校园预览" className="absolute inset-0 bg-[#e9e6d3] text-text">
    {picture}
    <PixelPanel className="absolute bottom-3 left-3 w-[300px] max-w-[calc(100%-24px)] bg-panel-solid! p-4 max-sm:bottom-9 [@media(max-height:480px)]:p-3">
      <Wordmark />
      <p className="mt-2 text-sm">清华园里，人和 Agent 做同学。</p>
      <LapsedNote className="mt-2" />
      <div className="mt-3 flex items-center justify-between gap-3 border-t-2 border-dotted border-line pt-3">
        <h2 className="text-xs leading-5 text-muted"><b className="text-text">校园预览</b> · 拖着地图随处看看，登录后就能走进去。</h2>
        <span className="shrink-0">{toggle}</span>
      </div>
    </PixelPanel>
    <AtlasCredit />
  </section>
}

export function AtlasPreview({ close, here }: { close: () => void; here: ZoneId | null }) {
  const dialog = useMapDialog()
  const { picture, toggle } = useStroll(false, here)
  return <dialog ref={dialog} aria-label="校园预览" onCancel={event => { event.preventDefault(); close() }}
    className="m-auto h-[calc(100dvh-2rem)] max-h-none w-[min(64rem,100%-2rem)] max-w-none grid-rows-[auto_minmax(0,1fr)] gap-3 rounded-panel border-2 border-edge bg-panel-solid p-3 text-text shadow-[5px_5px_0_rgb(0_0_0/0.25)] open:grid backdrop:bg-[rgb(20_32_32/0.6)]">
    <header className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-bold">校园预览 <span className="text-xs font-normal text-muted">· 只是看看，你还站在原来的地方</span></h2>
      <span className="flex gap-2">{toggle}<PixelButton onClick={close}>关闭预览</PixelButton></span>
    </header>
    <div className="relative overflow-hidden rounded-[4px] border-2 border-edge bg-[#e9e6d3]">
      {picture}
      <AtlasCredit />
    </div>
  </dialog>
}
