import { useEffect, useState } from 'react'

// 只有倒计时、邀请或限时内容可见时才重绘。
export function useSocialClock(ticking: boolean): number {
  const [, redraw] = useState(0)
  useEffect(() => {
    if (!ticking) return
    const timer = window.setInterval(() => redraw(n => n + 1), 1000)
    return () => window.clearInterval(timer)
  }, [ticking])
  return Date.now()
}
