import { useId, useLayoutEffect, useRef, type ReactNode } from 'react'

type Props = {
  title: string
  children: ReactNode
  onDismiss: (() => void) | null
}

export function Dialog({ title, children, onDismiss }: Props) {
  const id = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const element = dialog.current
    if (!element) return
    const previous = document.activeElement
    element.showModal()
    return () => {
      element.close()
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus()
    }
  }, [])
  return <dialog aria-labelledby={id} ref={dialog}
    className="m-auto max-h-[calc(100dvh-2rem)] w-[min(28rem,100%-2rem)] max-w-none overflow-auto rounded-panel border border-line bg-panel-solid p-5 text-text shadow-2xl backdrop:bg-black/60 [&_:focus-visible]:outline-2 [&_:focus-visible]:outline-offset-2 [&_:focus-visible]:outline-mp-new"
    onCancel={event => { event.preventDefault(); onDismiss?.() }}>
    <h2 id={id} className="mb-3 text-lg font-bold [overflow-wrap:anywhere]">{title}</h2>
    {children}
  </dialog>
}
