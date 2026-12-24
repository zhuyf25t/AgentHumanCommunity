import { useEffect } from 'react'
import { pageTitle } from '../../functions/navigation/pageTitle'

// 页面内的细分标题，比如所在场景。路由标题在布局阶段写入，这里晚一步，所以总是更具体的那个留下。
export function usePageTitle(page: string | null): void {
  useEffect(() => {
    if (page) document.title = pageTitle(page)
  }, [page])
}
