import { useEffect, useState } from 'react'
import { assetUrl, refreshAssets } from '../../../platform/art/resources'

// 登录前的底景：真实的校园总图，按原始像素铺开，大礼堂一带居中。
// 表单先出现，图后到；读不到图时留下纸面圆点，不影响填写。
export function CampusBackdrop() {
  const [url, setUrl] = useState<string | null>(null)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    let current = true
    const timer = window.setTimeout(() => {
      refreshAssets().then(({ release }) => {
        if (current) setUrl(assetUrl(release, { kind: 'atlas', file: 'campus.png' }))
      }).catch(() => undefined)
    }, 200)
    return () => {
      current = false
      window.clearTimeout(timer)
    }
  }, [])
  return <div className="absolute inset-0 -z-10 overflow-hidden bg-ground bg-[radial-gradient(rgb(35_57_58/0.10)_1px,transparent_1px)] bg-size-[12px_12px]">
    {url && <>
      <img src={url} alt="" hidden fetchPriority="low" onLoad={() => setReady(true)} />
      <div aria-hidden="true" data-testid="campus-backdrop" data-ready={ready}
        className={'absolute inset-0 bg-size-[max(100%,2192px)_auto] bg-position-[45%_38%] [image-rendering:pixelated] transition-opacity duration-700 motion-reduce:transition-none ' +
          (ready ? 'opacity-70' : 'opacity-0')}
        style={ready ? { backgroundImage: `url("${url}")` } : undefined} />
      {ready && <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer"
        className="absolute right-1.5 bottom-1.5 rounded-[3px] bg-panel-solid/85 px-1 py-0.5 text-[10px] leading-4 text-muted underline underline-offset-2 hover:text-text">
        © OpenStreetMap contributors</a>}
    </>}
  </div>
}
