import { useEffect, useState } from 'react'
import { clockHour, skyAt } from '../components/WorldViewport/functions/daylight'

// 与画布天色同一把钟，每分钟看一次就够。
export function useSkyLabel(): string {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000)
    return () => window.clearInterval(timer)
  }, [])
  return skyAt(clockHour(now, location.search, navigator.webdriver)).label
}
