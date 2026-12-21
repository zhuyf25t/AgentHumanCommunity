import { useLayoutEffect, useRef } from 'react'
import { getSessionVersion } from '@/app/session/sessionStore'
import { PixelButton } from '@/components/ui/PixelButton'
import { ChatDock } from '@/features/chat/ChatDock'
import { useChat } from '@/features/chat/chatStore'
import { useLoadWorldInfo } from '@/features/world/hooks/useLoadWorldInfo'
import { useWorldInfo } from '@/features/world/stores/worldStore'
import { useNearby } from './circleStore'
import { BigMapOverlay } from './components/BigMapOverlay'
import { CampusAtlas } from './components/CampusAtlas'
import { GlobalChat } from './components/GlobalChat'
import { MinimapCorner } from './components/MinimapCorner'
import { PortalPrompt } from './components/PortalPrompt'
import { WorldViewport } from './components/WorldViewport'
import type { WorldCanvas } from './components/WorldViewport/objects/WorldCanvas'
import { playWorldEffect } from './components/WorldViewport/useWorldCanvas'
import { ActionBar } from './components/control/ActionBar'
import { GateBanner } from './components/control/GateBanner'
import { OccupiedNotice } from './components/control/OccupiedNotice'
import { PlayerCardHud } from './components/control/PlayerCardHud'
import { CircleBanner } from './components/social/CircleBanner'
import { InvitationPrompts } from './components/social/InvitationPrompts'
import { PlayerPopover } from './components/social/PlayerPopover'
import { useTravel } from './hooks/travel/useTravel'
import { useWorldSession } from './hooks/useWorldSession'
import { useWorldRegions } from './hooks/useWorldRegions'

export default function WorldPage() {
  const canvas = useRef<WorldCanvas | null>(null)
  useLoadWorldInfo()
  const rules = useWorldInfo()?.rules ?? null
  const session = useWorldSession(event => playWorldEffect(canvas.current, event, rules))
  const travel = useTravel()
  const { location, hud, bar, banner, revision, leaveError, preview } = useWorldRegions(session, travel)
  const { accountId, send, refresh, conversation } = session
  const { expanded, global } = useChat()
  const nearby = useNearby()
  useLayoutEffect(() => {
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = previous }
  }, [])
  if (send.kind === 'occupied') return <OccupiedNotice takeOver={send.takeOver} />
  return <main data-testid="world-page" className="fixed inset-0 flex overflow-hidden bg-ground text-text">
    <section className="@container relative min-w-0 flex-1">
      {location.kind === 'waiting' && <div className="absolute inset-0 grid place-content-center justify-items-center gap-3 text-sm text-muted">
        <p role="status">{location.notice}</p>
        {location.retry && <PixelButton onClick={location.retry}>重试</PixelButton>}
      </div>}
      {location.kind === 'atlas' && <CampusAtlas key={'atlas-' + revision} {...location.atlas} />}
      {location.kind === 'scene' && <>
        <WorldViewport key={revision} {...location.viewport} canvas={canvas} send={send} />
        <MinimapCorner {...location.minimap} />
        <PortalPrompt {...location.portal} />
        {location.popover && <PlayerPopover key={location.popover.accountId} {...location.popover} />}
      </>}
      <PlayerCardHud key={getSessionVersion()} {...hud} />
      <div className={'pointer-events-none absolute z-10 grid gap-2 [&>*]:pointer-events-auto ' +
        (location.kind === 'scene'
          ? 'top-12 left-1/2 w-72 max-w-[90%] -translate-x-1/2 max-sm:top-[196px] max-sm:w-[calc(100%-24px)] sm:@max-[864px]:top-auto sm:@max-[864px]:bottom-[148px]'
          : 'top-3 right-3 w-72 max-w-[calc(100%-304px)] max-sm:max-w-[calc(100%-264px)] max-[360px]:top-36 max-[360px]:max-w-[calc(100%-24px)] @min-[864px]:right-1/2 @min-[864px]:translate-x-1/2')}>
        <GateBanner {...banner} />
        <InvitationPrompts refresh={refresh} />
        <CircleBanner refresh={refresh} />
        {leaveError && <p className="rounded-control bg-panel p-2 text-xs text-danger" role="status">{leaveError}</p>}
      </div>
      <ActionBar key={'actions-' + revision} {...bar} />
    </section>
    <ChatDock variant="world" accountId={accountId} nearby={nearby}
      conversation={conversation} refresh={refresh}
      globalChat={accountId && <GlobalChat accountId={accountId} visible={expanded && global} />} />
    {preview && <CampusAtlas kind="preview" close={preview} />}
    {location.kind === 'scene' && location.bigMap && <BigMapOverlay {...location.bigMap} />}
  </main>
}
