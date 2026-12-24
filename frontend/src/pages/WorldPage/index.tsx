import { useLayoutEffect, useRef } from 'react'
import { usePageTitle } from '@/pages/hooks/navigation/usePageTitle'
import { getSessionVersion } from '@/system/session/sessionStore'
import { PixelButton } from '@/components/ui/PixelButton'
import { PixelPanel } from '@/components/ui/PixelPanel'
import { ChatDock } from '@/pages/components/chat/ChatDock'
import { setChatExpanded, useChat } from '@/pages/stores/chat/chatStore'
import { sceneName } from '@/pages/functions/world/sceneName'
import { useLoadWorldInfo } from '@/pages/hooks/world/useLoadWorldInfo'
import { useWorldInfo } from '@/pages/stores/world/worldStore'
import { useMediaQuery, WIDE } from '@/system/browser/useMediaQuery'
import { useNearby } from './stores/circleStore'
import { BigMapOverlay } from './components/BigMapOverlay'
import { CampusAtlas } from './components/CampusAtlas'
import { GlobalChat } from './components/GlobalChat'
import { FirstSteps } from './components/FirstSteps'
import { MinimapCorner } from './components/MinimapCorner'
import { PortalPrompt } from './components/PortalPrompt'
import { ScenePlate } from './components/ScenePlate'
import { WorldViewport } from './components/WorldViewport'
import type { WorldCanvas } from './components/WorldViewport/canvas/WorldCanvas'
import { playWorldEffect } from './components/WorldViewport/hooks/useWorldCanvas'
import { ActionBar } from './components/control/ActionBar'
import { GateBanner } from './components/control/GateBanner'
import { KnockoutNotice } from './components/control/KnockoutNotice'
import { OccupiedNotice } from './components/control/OccupiedNotice'
import { PlaceActions } from './components/control/PlaceActions'
import { PlayerCardHud } from './components/control/PlayerCardHud'
import { CircleBanner } from './components/social/CircleBanner'
import { InvitationPrompts } from './components/social/InvitationPrompts'
import { PlayerPopover } from './components/social/PlayerPopover'
import { useSeatRecovery } from './hooks/control/useSeatRecovery'
import { useBackClosesChat } from './hooks/useBackClosesChat'
import { useKnockout } from './hooks/useKnockout'
import { useTravel } from './hooks/travel/useTravel'
import { useWorldSession } from './hooks/useWorldSession'
import { useWorldRegions } from './hooks/useWorldRegions'

export default function WorldPage() {
  const canvas = useRef<WorldCanvas | null>(null)
  useLoadWorldInfo()
  const rules = useWorldInfo()?.rules ?? null
  const knockout = useKnockout()
  const session = useWorldSession(event => {
    playWorldEffect(canvas.current, event, rules)
    knockout.receive(event)
  })
  const travel = useTravel()
  const { location, scene, hud, bar, banner, revision, leaveError, preview } = useWorldRegions(session, travel)
  const { accountId, send, refresh, conversation } = session
  const recovering = useSeatRecovery(accountId, send)
  const { expanded, global } = useChat()
  const nearby = useNearby()
  const wide = useMediaQuery(WIDE)
  const covered = !wide && expanded && accountId !== null
  useBackClosesChat(wide, covered)
  usePageTitle(scene ? sceneName(scene) : '清华园')
  useLayoutEffect(() => {
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = previous }
  }, [])
  if (send.kind === 'occupied' && !recovering) return <OccupiedNotice takeOver={send.takeOver} />
  return <main data-testid="world-page" className="fixed inset-0 flex overflow-hidden bg-ground text-text">
    {/* 画布铺满世界区域。场景说明、门口提示与操作栏按实际高度从底部向上排列。 */}
    <section inert={covered} className="group/world @container relative flex min-w-0 flex-1 flex-col items-center justify-end gap-2">
      {location.kind === 'waiting' && <div className="absolute inset-0 grid place-content-center justify-items-center gap-3 text-sm text-muted">
        <p role="status">{location.notice}</p>
        {location.retry && <PixelButton onClick={location.retry}>重试</PixelButton>}
      </div>}
      {location.kind === 'atlas' && <CampusAtlas key={'atlas-' + revision} {...location.atlas} />}
      {location.kind === 'scene' && <>
        <WorldViewport key={scene} {...location.viewport} canvas={canvas} send={send} />
        <MinimapCorner {...location.minimap}><PlaceActions {...location.place} /></MinimapCorner>
        {scene && <ScenePlate key={'plate-' + scene} name={sceneName(scene)} />}
        <PortalPrompt {...location.portal} />
        {/* 地图还没下来时没有地面可点，先不教走路。 */}
        {location.viewport.grid && location.portal.canUse && location.minimap.you && <FirstSteps tile={location.minimap.you} />}
        {location.offline && <PixelPanel
          className="absolute top-1/3 left-1/2 z-20 grid w-max max-w-[90%] -translate-x-1/2 justify-items-center gap-2 p-3 text-sm">
          <p role="status">{location.offline.notice}</p>
          {location.offline.retry && <PixelButton onClick={location.offline.retry}>重新连接</PixelButton>}
        </PixelPanel>}
        {location.popover && <PlayerPopover key={location.popover.accountId} {...location.popover} />}
      </>}
      <PlayerCardHud key={getSessionVersion()} {...hud} />
      <div data-notices className={'hud-scale pointer-events-none absolute z-10 grid gap-2 empty:hidden [&>*]:pointer-events-auto ' +
        (location.kind === 'scene'
          ? 'top-12 left-1/2 w-72 max-w-[90%] -translate-x-1/2 max-sm:top-[calc(max(var(--card-foot,204px),var(--map-foot,0px))+8px)] max-sm:w-[calc(100%-24px)] sm:@max-[864px]:top-auto sm:@max-[864px]:bottom-[148px] ' +
            // 小手机：名片卡下面就是自己的角色，通知改排在操作栏上方，不盖住人。
            'max-sm:[@media(min-height:481px)_and_(max-height:680px)]:relative! max-sm:[@media(min-height:481px)_and_(max-height:680px)]:top-0! max-sm:[@media(min-height:481px)_and_(max-height:680px)]:left-0! max-sm:[@media(min-height:481px)_and_(max-height:680px)]:translate-x-0! ' +
            // 矮屏：够宽就放在名片卡与小地图之间，否则贴着操作栏，右边让开「返回总图」。
            '[@media(max-height:480px)]:@min-[560px]:top-3! [@media(max-height:480px)]:@min-[560px]:bottom-auto! [@media(max-height:480px)]:@min-[560px]:translate-x-0! ' +
            '[@media(max-height:480px)]:@min-[640px]:left-[312px]! [@media(max-height:480px)]:@min-[640px]:max-w-[calc(100%-404px)]! ' +
            '[@media(max-height:480px)]:@min-[560px]:@max-[640px]:left-[256px]! [@media(max-height:480px)]:@min-[560px]:@max-[640px]:max-w-[calc(100%-348px)]! ' +
            '[@media(max-height:480px)]:@max-[560px]:top-auto! [@media(max-height:480px)]:@max-[560px]:bottom-[86px]! [@media(max-height:480px)]:@max-[560px]:left-3! [@media(max-height:480px)]:@max-[560px]:max-w-[calc(100%-108px)]! [@media(max-height:480px)]:@max-[560px]:translate-x-0!'
          : 'left-3 w-72 max-w-[calc(100%-24px)] @min-[560px]:top-[calc(var(--card-foot,182px)+8px)] @max-[640px]:w-[236px] @max-[560px]:bottom-[116px] @max-[560px]:w-72 [@media(max-height:345px)]:max-w-[192px] ' +
            // 开着进入卡片时邀请让到一边：正要点「进入」，不能突然换成「接受」。手机排到卡片上方，矮横屏挪到右边。
            'has-[[data-invitations]]:z-30 @max-[560px]:group-has-[[data-testid=atlas-selection]]/world:bottom-[268px] ' +
            'group-has-[[data-compact]]/world:top-14 group-has-[[data-compact]]/world:right-3 group-has-[[data-compact]]/world:left-auto')}>
        {location.kind === 'atlas' && knockout.shown && <KnockoutNotice rules={rules} onClose={knockout.dismiss} />}
        <GateBanner {...banner} />
        <InvitationPrompts refresh={refresh} />
        <CircleBanner refresh={refresh} />
        {leaveError && <p className="rounded-control bg-panel p-2 text-xs text-danger" role="status">{leaveError}</p>}
      </div>
      <ActionBar key={'actions-' + (scene ?? revision)} {...bar} />
    </section>
    {/* 窄屏的聊天盖在地图上：点旁边露出的地方就收起，不会误触走路。 */}
    {covered && <div data-testid="chat-scrim" aria-hidden="true" onClick={() => setChatExpanded(false)}
      className="absolute inset-0 z-30 bg-[rgb(20_32_32/0.45)]" />}
    <ChatDock variant="world" accountId={accountId} nearby={nearby}
      conversation={conversation} refresh={refresh}
      globalChat={accountId && <GlobalChat accountId={accountId} visible={expanded && global} reloadRelations={refresh} />} />
    {preview && <CampusAtlas kind="preview" {...preview} />}
    {location.kind === 'scene' && location.bigMap && <BigMapOverlay {...location.bigMap} />}
  </main>
}
