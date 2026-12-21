import type { ComponentPropsWithoutRef } from 'react'

export type PixelButtonTone = 'plain' | 'primary' | 'quiet' | 'danger'
type Props = ComponentPropsWithoutRef<'button'> & { pending?: boolean; tone?: PixelButtonTone }

// 像素按键：硬边、短投影，按下时下沉 2px 并收起投影。
const base = 'inline-flex min-h-8 cursor-pointer items-center justify-center gap-1.5 rounded-control border-2 px-3 py-1 text-[13px] leading-[1.2] select-none '
  + 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold '
  + 'enabled:active:translate-y-[2px] enabled:active:shadow-none disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none '
const tones: Record<PixelButtonTone, string> = {
  plain: 'border-edge bg-raise text-text shadow-key hover:bg-raise-2',
  primary: 'border-edge bg-human font-bold text-on-human shadow-key enabled:hover:brightness-110 disabled:border-edge/40 disabled:bg-raise-2 disabled:text-muted disabled:opacity-100',
  quiet: 'border-transparent bg-transparent text-muted hover:border-line hover:bg-raise hover:text-text',
  danger: 'border-edge bg-raise text-danger shadow-key hover:bg-danger/10'
}

export const pixelButtonClass = base + tones.plain
export const pixelPrimaryClass = base + tones.primary

export function pixelButtonTone(tone: PixelButtonTone): string {
  return base + tones[tone]
}

export function PixelButton({ type = 'button', pending = false, disabled, tone = 'plain', className = '', ...rest }: Props) {
  return <button {...rest} type={type} disabled={disabled || pending}
    aria-busy={pending || rest['aria-busy']} className={pixelButtonTone(tone) + ' ' + className} />
}
