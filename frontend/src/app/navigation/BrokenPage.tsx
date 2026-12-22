import { pixelButtonClass, PixelButton } from '../../components/ui/PixelButton'
import { PageNotice } from './PageNotice'

// 页面代码没能下载或运行出错时的兜底。站点刚更新过，旧页面再取旧文件就会走到这里，刷新即可。
export function BrokenPage() {
  return <PageNotice alert title="这一页没能打开" detail="可能是网络断了一下，也可能是刚刚更新过。刷新一次通常就好。">
    <PixelButton tone="primary" className="min-h-10! px-5!" onClick={() => window.location.reload()}>刷新</PixelButton>
    <a className={pixelButtonClass + ' min-h-10! px-4!'} href="/">返回世界</a>
  </PageNotice>
}
