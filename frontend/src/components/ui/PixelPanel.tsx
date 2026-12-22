import type { ComponentProps } from 'react'

// 纸面面板：墨青硬边与短投影，不用玻璃和发光。
export const pixelPanelClass = 'min-w-0 rounded-panel border-2 border-edge bg-panel text-text shadow-pixel'

export function PixelPanel({ className = '', ...rest }: ComponentProps<'div'>) {
  return <div {...rest} className={pixelPanelClass + ' ' + className} />
}
