import { Fragment, lazy, Suspense, useLayoutEffect } from 'react'
import { createBrowserRouter, Link, Outlet, RouterProvider, useLocation, type RouteObject } from 'react-router'
import { PixelButton } from '../components/ui/PixelButton'
import { CardDialogHost } from '../features/profile/components/CardDialog'
import { closeCard } from '../features/profile/stores/cardDialogStore'
import AuthPage from '../pages/AuthPage'
import InfoPage from '../pages/InfoPage'
import { describeFailure } from '../platform/http/describeFailure'
import { getSessionVersion, retrySession, useSession } from './session/sessionStore'
import { useLoadSession } from './session/useLoadSession'

const WorldPage = lazy(() => import('../pages/WorldPage'))
const HomePage = lazy(() => import('../pages/HomePage'))
const DirectoryPage = lazy(() => import('../pages/DirectoryPage'))
const CardPage = lazy(() => import('../pages/CardPage'))
const AgentPage = lazy(() => import('../pages/AgentPage'))

function Loading() {
  return <p role="status" className="grid h-full place-content-center text-sm text-muted">正在加载…</p>
}

function SessionPages() {
  useLoadSession()
  const session = useSession()
  const location = useLocation()
  const world = location.pathname === '/'
  useLayoutEffect(() => {
    if (world) document.title = '人机共栖社区'
    return () => closeCard()
  }, [location.key, world])
  if (session.kind === 'loading') return <Loading />
  if (session.kind === 'failed') return (
    <main role="alert" className="grid min-h-full place-content-center justify-items-center gap-4 px-4">
      <h1 className="text-lg font-bold">暂时无法确认登录状态</h1>
      <p className="text-sm text-muted">{describeFailure(session.failure)}</p>
      <PixelButton onClick={retrySession}>重试</PixelButton>
    </main>
  )
  const showCard = session.kind === 'signedIn' && (world || /^\/home\/?$/i.test(location.pathname))
  return <Fragment key={getSessionVersion()}>
    <Outlet />
    {showCard && <CardDialogHost />}
  </Fragment>
}

const routes: RouteObject[] = [
  { element: <SessionPages />, children: [
    { path: '/', element: <WorldPage /> },
    { path: '/home', element: <HomePage /> },
    { path: '/people', element: <DirectoryPage /> },
    { path: '/me/card', element: <CardPage /> },
    { path: '/me/agent', element: <AgentPage /> }
  ] },
  { path: '/login', element: <AuthPage mode="login" /> },
  { path: '/register', element: <AuthPage mode="register" /> },
  { path: '/welcome', element: <InfoPage kind="welcome" /> },
  { path: '/privacy', element: <InfoPage kind="privacy" /> },
  { path: '/terms', element: <InfoPage kind="terms" /> },
  { path: '*', element: <main className="grid min-h-full place-content-center gap-4 text-center">
    <h1 className="text-xl font-bold">找不到这个页面</h1>
    <Link className="text-human underline underline-offset-4" to="/">返回世界</Link>
  </main> }
]

if (import.meta.env.DEV) {
  const DevWorldPage = lazy(() => import('../dev/DevWorldPage'))
  const GalleryPage = lazy(() => import('../dev/GalleryPage'))
  routes.push(
    { path: '/dev/world', element: <DevWorldPage /> },
    { path: '/dev/ui', element: <GalleryPage /> }
  )
}

const router = createBrowserRouter(routes)
if (import.meta.hot) import.meta.hot.dispose(() => router.dispose())

export function AppRouter() {
  return <Suspense fallback={<Loading />}><RouterProvider router={router} /></Suspense>
}
