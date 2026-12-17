import type { ComponentPropsWithoutRef } from 'react'

type Props = ComponentPropsWithoutRef<'button'> & { pending?: boolean }

export const pixelButtonClass = 'inline-flex min-h-8 cursor-pointer items-center justify-center gap-1.5 rounded-control border border-line bg-raise px-3 py-1 text-[13px] leading-[1.2] text-text hover:border-white/25 hover:bg-raise-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mp-new enabled:active:translate-y-px disabled:cursor-not-allowed disabled:opacity-45'

export function PixelButton({ type = 'button', pending = false, disabled, className = '', ...rest }: Props) {
  return <button {...rest} type={type} disabled={disabled || pending}
    aria-busy={pending || rest['aria-busy']} className={pixelButtonClass + ' ' + className} />
}
