import { useEffect, useState } from 'react'

// 所有余时都从绝对期限重新计算。后台不按秒倒计时。
export function useNow(enabled: boolean, step = 1000): number {
  const [, setTick] = useState(0)
  useEffect(() => {
    if (!enabled) return
    const tick = () => { if (!document.hidden) setTick(Date.now()) }
    const timer = window.setInterval(tick, step)
    document.addEventListener('visibilitychange', tick)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [enabled, step])
  return Date.now()
}
