import { useEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router'

type Layer = {
  /** 写进浏览历史的名字，同一页里各不相同。 */
  name: string
  /** 正盖住下面那一层。 */
  covering: boolean
  /** 读当前值，不读渲染时的值：挂载时刚被收起的不再记历史。 */
  isOpen: () => boolean
  close: () => void
}

function layerOf(state: unknown): unknown {
  return typeof state === 'object' && state !== null && 'overlay' in state ? state.overlay : null
}

/**
 * 窄屏上盖满屏幕的一层，手机的「返回」应当先收起它，而不是离开这一页。
 * 盖住时在浏览历史里多记一条同地址的位置，收起时再退掉，页面始终没有卸载。
 */
export function useBackCloses(layer: Layer): void {
  const { name, covering } = layer
  const { pathname, state } = useLocation()
  const navigate = useNavigate()
  const marked = layerOf(state) === name
  const latest = useRef(layer)
  const last = useRef({ covering: false, marked })
  useEffect(() => { latest.current = layer })
  useEffect(() => {
    if (covering && !latest.current.isOpen()) return
    const before = last.current
    last.current = { covering, marked }
    if (covering && !marked) {
      if (before.covering && before.marked) latest.current.close()
      else if (!before.covering) void navigate(pathname, { state: { overlay: name } })
    } else if (!covering && marked && before.covering) void navigate(-1)
  }, [covering, marked, name, navigate, pathname])
}
