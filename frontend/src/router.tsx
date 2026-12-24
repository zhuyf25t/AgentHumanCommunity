import { Fragment, lazy, Suspense, useLayoutEffect } from 'react'
import { createBrowserRouter, Link, Outlet, RouterProvider, useLocation, type RouteObject } from 'react-router'
import { PixelButton, pixelPrimaryClass } from './components/ui/PixelButton'
import { CardDialogHost } from './pages/components/profile/CardDialog'
import { closeCard } from './pages/stores/profile/cardDialogStore'
import AuthPage from './pages/AuthPage'
import InfoPage from './pages/InfoPage'
import { describeFailure } from './system/api/describeFailure'
import { getSessionVersion, retrySession, useSession } from './system/session/sessionStore'
import { useLoadSession } from './system/session/useLoadSession'
import { BrokenPage } from './pages/components/navigation/BrokenPage'
import { PageNotice } from './pages/components/navigation/PageNotice'
import { routeTitle } from './pages/functions/navigation/pageTitle'

const WorldPage = lazy(() => import('./pages/WorldPage'))
const HomePage = lazy(() => import('./pages/HomePage'))
const DirectoryPage = lazy(() => import('./pages/DirectoryPage'))
const CardPage = lazy(() => import('./pages/CardPage'))
const AgentPage = lazy(() => import('./pages/AgentPage'))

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
    <PageNotice alert title="暂时无法确认登录状态" detail={describeFailure(session.failure)}>
      <PixelButton tone="primary" className="min-h-10! px-5!" onClick={retrySession}>重试</PixelButton>
    </PageNotice>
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
  { path: '*', element: <PageNotice mark="404" title="找不到这个页面" detail="地址可能写错了，或者这一页已经搬走。">
    <Link className={pixelPrimaryClass + ' min-h-10! px-5!'} to="/">返回世界</Link>
  </PageNotice> }
]

if (import.meta.env.DEV) {
  const DevWorldPage = lazy(() => import('./pages/dev/DevWorldPage'))
  const GalleryPage = lazy(() => import('./pages/dev/GalleryPage'))
  routes.push(
    { path: '/dev/world', element: <DevWorldPage /> },
    { path: '/dev/ui', element: <GalleryPage /> }
  )
}

const router = createBrowserRouter([{ element: <TitledPages />, errorElement: <BrokenPage />,
  children: [{ errorElement: <BrokenPage />, children: routes }] }])
if (import.meta.hot) import.meta.hot.dispose(() => router.dispose())

export function AppRouter() {
  return <Suspense fallback={<Loading />}><RouterProvider router={router} /></Suspense>
}
