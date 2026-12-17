import type { ComponentPropsWithoutRef } from 'react'

export const pixelPanelClass = 'min-w-0 rounded-xl border border-line bg-panel text-text shadow-[0_6px_24px_rgb(0_0_0/0.35)]'

export function PixelPanel({ className = '', ...rest }: ComponentPropsWithoutRef<'div'>) {
  return <div {...rest} className={pixelPanelClass + ' ' + className} />
}
