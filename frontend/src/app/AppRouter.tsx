import { Fragment, lazy, Suspense, useLayoutEffect } from 'react'
import { createBrowserRouter, Link, Outlet, RouterProvider, useLocation, type RouteObject } from 'react-router'
import { PixelButton, pixelPrimaryClass } from '../components/ui/PixelButton'
import { pixelPanelClass } from '../components/ui/PixelPanel'
import { CardDialogHost } from '../features/profile/components/CardDialog'
import { closeCard } from '../features/profile/stores/cardDialogStore'
import AuthPage from '../pages/AuthPage'
import InfoPage from '../pages/InfoPage'
import { describeFailure } from '../platform/http/describeFailure'
import { getSessionVersion, retrySession, useSession } from './session/sessionStore'
import { useLoadSession } from './session/useLoadSession'
import { routeTitle } from './navigation/pageTitle'

const WorldPage = lazy(() => import('../pages/WorldPage'))
const HomePage = lazy(() => import('../pages/HomePage'))
const DirectoryPage = lazy(() => import('../pages/DirectoryPage'))
const CardPage = lazy(() => import('../pages/CardPage'))
const AgentPage = lazy(() => import('../pages/AgentPage'))

function Loading() {
  return <p role="status" className="grid h-full place-content-center text-sm text-muted">
    <span className="flex items-center gap-2"><i aria-hidden="true" className="size-2 bg-edge/60 motion-safe:animate-pulse" />正在加载…</span>
  </p>
}

// 标题跟着地址走，等待登录状态、加载分包和出错时也已经是对的。
function TitledPages() {
  const { pathname } = useLocation()
  useLayoutEffect(() => { document.title = routeTitle(pathname) }, [pathname])
  return <Outlet />
}

function SessionPages() {
  useLoadSession()
  const session = useSession()
  const location = useLocation()
  const world = location.pathname === '/'
  useLayoutEffect(() => () => closeCard(), [location.key])
  if (session.kind === 'loading') return <Loading />
  if (session.kind === 'failed') return (
    <main role="alert" className="grid min-h-full place-content-center px-4">
      <div className={pixelPanelClass + ' grid max-w-sm justify-items-center gap-3 bg-panel-solid! p-6 text-center'}>
        <h1 className="text-lg font-bold">暂时无法确认登录状态</h1>
        <p className="text-sm text-muted">{describeFailure(session.failure)}</p>
        <PixelButton tone="primary" onClick={retrySession}>重试</PixelButton>
      </div>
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
  { path: '*', element: <main className="grid min-h-full place-content-center px-4">
    <div className={pixelPanelClass + ' grid max-w-sm justify-items-center gap-3 bg-panel-solid! px-8 py-6 text-center'}>
      <span aria-hidden="true" className="font-hud text-3xl text-edge/40">404</span>
      <h1 className="text-xl font-bold">找不到这个页面</h1>
      <p className="text-sm text-muted">地址可能写错了，或者这一页已经搬走。</p>
      <Link className={pixelPrimaryClass} to="/">返回世界</Link>
    </div>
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

const router = createBrowserRouter([{ element: <TitledPages />, children: routes }])
if (import.meta.hot) import.meta.hot.dispose(() => router.dispose())

export function AppRouter() {
  return <Suspense fallback={<Loading />}><RouterProvider router={router} /></Suspense>
}
