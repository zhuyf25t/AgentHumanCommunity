const INTERACTIVE = 'button, a, input, textarea, select, label, summary, dialog'

/**
 * 点浮层外面关闭浮层时，这一下只算关闭：若落在地图上，吞掉随后的那次 click，角色不会朝那里寻路。
 * 落在按钮、链接、输入框上的点击照常生效。
 */
export function swallowDismissClick(event: Pick<PointerEvent, 'target' | 'timeStamp'>): void {
  if (!(event.target instanceof Element) || event.target.closest(INTERACTIVE)) return
  const until = event.timeStamp + 800
  function swallow(click: MouseEvent) {
    window.removeEventListener('click', swallow, true)
    if (click.timeStamp > until) return
    click.stopPropagation()
    click.preventDefault()
  }
  window.addEventListener('click', swallow, true)
}
