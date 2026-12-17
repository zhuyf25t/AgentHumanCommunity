import * as React from 'react'

type CopyState = "idle" | "writing" | "copied" | "manual"

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

export function useCopyText() {
  const [state, setState] = React.useState<CopyState>("idle")
  const version = React.useRef(0)
  const writing = React.useRef(false)
  const timer = React.useRef<number | undefined>(undefined)
  React.useEffect(() => () => {
    version.current += 1
    window.clearTimeout(timer.current)
    writing.current = false
  }, [])
  async function copy(text: string) {
    if (writing.current) return
    writing.current = true
    const id = ++version.current
    window.clearTimeout(timer.current)
    setState("writing")
    const ok = await copyText(text)
    if (id !== version.current) return
    writing.current = false
    setState(ok ? "copied" : "manual")
    if (ok) timer.current = window.setTimeout(() => {
      if (id === version.current) setState("idle")
    }, 2000)
  }
  return { state, copy }
}

