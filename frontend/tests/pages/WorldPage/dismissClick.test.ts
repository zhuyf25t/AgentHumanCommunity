// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest'
import { swallowDismissClick } from '@/pages/WorldPage/functions/control/swallowDismissClick'

afterEach(() => { document.body.innerHTML = '' })

function tap(target: Element): boolean {
  let reached = false
  target.addEventListener('click', () => { reached = true })
  const click = new MouseEvent('click', { bubbles: true, cancelable: true })
  swallowDismissClick({ target, timeStamp: click.timeStamp })
  target.dispatchEvent(click)
  return reached
}

it('关闭浮层时点在地图上的那一下不会落到地图上', () => {
  const map = document.body.appendChild(document.createElement('div'))
  expect(tap(map)).toBe(false)
  let later = false
  map.addEventListener('click', () => { later = true })
  map.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  expect(later).toBe(true)
})

it('关闭浮层时点在按钮上的那一下照常生效', () => {
  const button = document.body.appendChild(document.createElement('button'))
  expect(tap(button)).toBe(true)
})
