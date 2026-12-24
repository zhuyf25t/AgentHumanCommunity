import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { BRAND, routeTitle } from '@/pages/functions/navigation/pageTitle'

it('首屏静态标题就是品牌名，之后每一页都以它结尾', () => {
  expect(readFileSync('index.html', 'utf8')).toContain('<title>' + BRAND + '</title>')
  for (const path of ['/', '/home', '/people', '/me/card', '/me/agent', '/login', '/register', '/welcome', '/privacy', '/terms'])
    expect(routeTitle(path)).toMatch(new RegExp('^(?!找不到).+ · ' + BRAND + '$'))
})

it('地址大小写和末尾斜杠不影响标题，不认识的地址说明找不到', () => {
  expect(routeTitle('/Login/')).toBe(routeTitle('/login'))
  expect(routeTitle('//')).toBe(routeTitle('/'))
  expect(routeTitle('/nowhere')).toBe('找不到这个页面 · ' + BRAND)
  expect(routeTitle('/constructor')).toBe(routeTitle('/nowhere'))
})
