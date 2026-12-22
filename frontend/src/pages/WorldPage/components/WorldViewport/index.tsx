import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type RefObject } from 'react'
import type { AccountId } from '@/apis/identity/objects/AccountId'
import type { ConnectionState } from '@/apis/realtime/ConnectionState'
import type { WorldSender } from '@/apis/realtime/WorldSender'
import { MoveToAPI } from '@/apis/world/movement/MoveToAPI'
import { TileSchema, type Tile } from '@/apis/world/objects/Tile'
import type { WorldInfo } from '@/apis/world/objects/apiTypes/campus/WorldInfo'
import { MoveToRequestSchema } from '@/apis/world/objects/apiTypes/movement/MoveToRequest'
import type { AvatarView } from '@/apis/world/objects/avatars/AvatarView'
import { getSessionVersion } from '@/app/session/sessionStore'
import { PixelButton } from '@/components/ui/PixelButton'
import { PixelPanel, pixelPanelClass } from '@/components/ui/PixelPanel'
import { useChat } from '@/features/chat/chatStore'
import { useCards } from '@/features/profile/stores/cardStore'
import { usePlayerNames } from '@/features/profile/usePlayerNames'
import { useSocial } from '@/features/social/socialStore'
import { getLiveWorldSnap, useLiveWorldSelect } from '@/features/world/stores/liveWorldStore'
import { getWorldInfoSnap, retryWorldInfo } from '@/features/world/stores/worldStore'
import type { Resource } from '@/platform/async/Resource'
import { describeFailure } from '@/platform/http/describeFailure'
import { useNearby } from '../../circleStore'
import { worldControl } from '../../functions/control/worldControl'
import { tileCenter } from '../../functions/map/camera'
import { sceneName } from '../../functions/map/sceneName'
import { canStand, tileIndex } from '../../functions/map/terrain'
import { visibleTiles } from '../../functions/map/vision'
import { usePilotMovement, type DoorControl } from '../../hooks/control/usePilotMovement'
import type { WorldControl } from '../../objects/WorldControl'
import type { SceneArt } from '../../objects/map/SceneArt'
import type { TerrainGrid } from '../../objects/map/TerrainGrid'
import { avatarLook } from './functions/avatarLook'
import { clockHour, skyAt } from './functions/daylight'
import { pickTile } from './functions/pickTile'
import { orderOnTile, visibleAvatars, visibleCircles } from './functions/visibleScene'
import type { WorldCanvas } from './objects/WorldCanvas'
import type { WorldFrame } from './objects/WorldFrame'
import { ScreenReaderList } from './ScreenReaderList'
import { useSteadyFrame } from './useSteadyFrame'
import { useWorldCanvas } from './useWorldCanvas'

type Props = {
  info: Resource<WorldInfo>
  grid: TerrainGrid | null
  terrainError: string | null
  onRetryTerrain?: () => void
  control: WorldControl
  connection: ConnectionState
  art: SceneArt | null
  send: WorldSender
  others: ReadonlyMap<AccountId, AvatarView>
  canvas: RefObject<WorldCanvas | null>
  doors: DoorControl
  suspended: boolean
  onPick: (id: AccountId, at: { x: number; y: number }) => void
}

function WorldStatus({ info, connection, nearby, away, grid, terrainError }:
  Pick<Props, 'info' | 'connection' | 'grid' | 'terrainError'> & { nearby: number; away: boolean }) {
  const [time, setTime] = useState(() => new Date())
  useEffect(() => {
    const timer = window.setInterval(() => setTime(new Date()), 60_000)
    return () => window.clearInterval(timer)
  }, [])
  const sky = skyAt(clockHour(time, location.search, navigator.webdriver))
  const message = connection.kind === 'live' ? '已连接' : connection.kind === 'lost' ? '重连中' :
    connection.kind === 'stopped' ? '连接中断' : '连接中'
  const problem = info.kind === 'failed' || connection.kind === 'lost' || connection.kind === 'stopped' || terrainError
  const scene = grid ? sceneName(grid.scene) : '加载地图中'
  return <p data-testid="world-status" title={grid?.attribution}
    className={`pointer-events-none absolute bottom-3 left-3 z-[5] m-0 flex items-center gap-1.5 rounded-[3px] border border-edge/30 bg-panel/90 px-2 py-0.5 text-[11px] leading-4 ${problem
      ? 'font-bold text-danger @max-[800px]:bottom-auto @max-[800px]:top-[190px]' : 'text-muted @max-[800px]:hidden [@media(max-height:480px)]:bottom-[84px]'}`}>
    <span aria-hidden="true" className={`size-2 rounded-[1px] ${connection.kind === 'live' ? 'bg-forming' : problem ? 'bg-danger' : 'bg-settled'}`} />
    <span>{sky.label}</span>
    <span>{scene}</span>
    {away && <span data-testid="monitor-away">角色不在世界中</span>}
    <span data-testid="connection-state">{message}</span>
    <span data-testid="nearby-count">附近 {nearby} 人</span>
    {terrainError && grid && <span>{terrainError}</span>}
  </p>
}

function useSceneFrame({ info, grid, others, control }: Props) {
  const rules = info.kind === 'ready' ? info.data.rules : null
  const mine = control.avatar?.scene === grid?.scene ? control.avatar : null
  const tile = mine?.tile
  const { histories } = useChat()
  const { relations } = useSocial()
  const nearby = useNearby()
  const cards = useCards()
  const [now, setNow] = useState(Date.now)
  const countdown = nearby.some(c => c.phase.kind === 'Proposed' || c.phase.kind === 'Forming')
  useEffect(() => {
    if (!countdown) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    setNow(Date.now())
    return () => window.clearInterval(timer)
  }, [countdown])
  const visible = useMemo(() => grid && rules && tile
    ? visibleTiles(grid, tile, rules.visionRadius) : new Set<number>(), [grid, rules, tile])
  const avatars = useMemo(() => {
    if (!grid || !mine) return []
    const candidates = visibleAvatars(grid, visible, others).filter(a => a.accountId !== mine.accountId)
    return orderOnTile(candidates, new Set(relations?.friends.map(f => f.other)), histories)
  }, [grid, mine, visible, others, relations, histories])
  const ids = useMemo(() => mine && visible.size ? [mine.accountId, ...avatars.map(a => a.accountId)] : [],
    [mine, visible, avatars])
  usePlayerNames(ids)
  const looks = useMemo(() => {
    if (!rules || !mine || !visible.size) return null
    const blocked = new Set(relations?.blocked)
    const look = (avatar: AvatarView) => {
      const entry = cards.get(avatar.accountId)
      return avatarLook(avatar, entry?.kind === 'known' ? entry.card : null, avatar === mine,
        blocked.has(avatar.accountId), rules.hpMax)
    }
    return { self: look(mine), others: avatars.map(look), stepMs: 1000 / rules.walkSpeedTilesPerSec }
  }, [rules, mine, visible, cards, relations, avatars])
  const circles = useMemo(() => grid && rules
    ? visibleCircles(grid, visible, nearby, rules.circleRadius, now) : [], [grid, rules, visible, nearby, now])
  return { rules, mine, visible, avatars, looks, circles }
}

export function WorldViewport(props: Props) {
  const { info, grid, art, terrainError, control, connection, canvas, send, suspended, doors } = props
  const host = useRef<HTMLDivElement>(null)
  const revision = useLiveWorldSelect(live => live.gate?.presence.revision)
  const routing = useLiveWorldSelect(live => !!live.self?.route)
  const { rules, mine, visible, avatars, looks, circles } = useSceneFrame(props)
  const pilot = usePilotMovement(grid, rules, control.canMove && !!mine, suspended, send, doors)
  // MoveTo 换版本时，首个 Status 可能已经走了一格。输入钩子重置期间也要连续绘制这一步。
  const latest = useMemo<WorldFrame | null>(() => looks && mine ? {
    ...looks, ...(pilot ?? { center: tileCenter(mine.tile), motion: routing ? 'walk' : 'snap' }), visible, circles
  } : null, [mine, pilot, routing, looks, visible, circles])
  const frame = useSteadyFrame(latest, revision)
  const rendering = useWorldCanvas(host, canvas, grid, art, frame)
  const [inspect, setInspect] = useState<{ tile: Tile; text: string; source: SceneArt } | null>(null)
  const movement = useRef<AbortController | null>(null)
  const inspectHere = !!(inspect && grid && inspect.source === art &&
    visible.has(tileIndex(grid, inspect.tile)) && !suspended && rendering.ready)
  useLayoutEffect(() => {
    if (!inspectHere) setInspect(null)
  }, [inspectHere])
  useLayoutEffect(() => () => {
    movement.current?.abort()
    movement.current = null
  }, [connection, revision, grid, suspended])

  // mark 是玩家点中的格子。点门时角色走到门前格，标记仍落在门上。
  async function walk(target: Tile, mark = target) {
    const live = getLiveWorldSnap()
    const expected = live.gate?.presence.revision
    const current = worldControl(live, Date.now())
    const world = getWorldInfoSnap()
    if (!grid || !world || !expected || !live.lease || !mine || !current.canMove ||
        live.connection !== connection || expected !== revision || live.accountId !== mine.accountId ||
        current.avatar.scene !== grid.scene || suspended || !rendering.ready || send.kind !== 'pilot') return
    const valid = visibleTiles(grid, current.avatar.tile, world.rules.visionRadius)
    if (grid.release !== world.release || !valid.has(tileIndex(grid, target)) || !canStand(grid, target)) {
      canvas.current?.flashRejected(mark)
      doors.cancel()
      return
    }
    const session = getSessionVersion()
    movement.current?.abort()
    const batch = new AbortController()
    movement.current = batch
    const input = MoveToRequestSchema.parse({ target: TileSchema.parse(target), expected })
    canvas.current?.markTarget(mark)
    const result = await new MoveToAPI(live.lease, input).send(batch.signal)
    const next = getLiveWorldSnap()
    if (movement.current !== batch || batch.signal.aborted || getSessionVersion() !== session ||
        next.accountId !== mine.accountId || next.connection !== connection ||
        next.gate?.presence.revision !== expected || next.lease !== live.lease) return
    movement.current = null
    // 受理票据不改变角色位置，路线和实际落点始终取自 Status。
    if (result.kind === 'failed') {
      canvas.current?.flashRejected(mark)
      doors.cancel()
    }
  }

  function pick(event: MouseEvent<HTMLDivElement>) {
    if (!rendering.ready || !grid || !art || suspended || !mine) return
    const live = getLiveWorldSnap()
    if (live.connection !== connection || live.accountId !== mine.accountId ||
        live.gate?.presence.revision !== revision || live.self?.avatar.scene !== grid.scene) return
    const tile = canvas.current?.tileAt(event.clientX, event.clientY)
    if (!tile) return
    const selection = pickTile(tile, grid, art, visible, avatars, control.canMove)
    setInspect(null)
    if (selection.kind !== 'portal' && selection.kind !== 'ignore') doors.cancel()
    switch (selection.kind) {
      case 'people': {
        const id = selection.ids[0]
        const rect = event.currentTarget.getBoundingClientRect()
        if (id) props.onPick(id, { x: event.clientX - rect.left, y: event.clientY - rect.top })
        break
      }
      case 'portal': {
        if (!control.canMove) break
        const stand = doors.open(selection.entrance)
        if (stand) void walk(stand, selection.entrance)
        else canvas.current?.markTarget(selection.entrance)
        break
      }
      case 'inspect': setInspect({ tile, text: selection.text, source: art }); break
      case 'walk': void walk(selection.target); break
      case 'reject': canvas.current?.flashRejected(tile); break
      case 'ignore': break
    }
  }

  const error = info.kind === 'failed' ? describeFailure(info.failure) : rendering.error ?? (!grid && terrainError)
  const retry = info.kind === 'failed' ? retryWorldInfo : rendering.error ? rendering.retry : props.onRetryTerrain
  return <>
    <section data-testid="world-viewport" aria-label="当前场景" className="absolute inset-0 bg-ground">
      <div ref={host} className="absolute inset-0" onClick={pick} />
      {rendering.ready && frame && <ScreenReaderList frame={frame} />}
      {!rendering.ready && <div className="pointer-events-none absolute inset-0 grid place-items-center">
        {error ? <PixelPanel role="alert" className="pointer-events-auto max-w-xs space-y-3 p-4 text-center text-sm">
          <p>{error}</p>
          {retry && <PixelButton onClick={retry}>重试</PixelButton>}
        </PixelPanel> : <p role="status" className="text-sm text-muted">{mine ? '正在绘制地图…' : '正在确认角色位置…'}</p>}
      </div>}
      <WorldStatus info={info} connection={connection} grid={grid} terrainError={terrainError}
        nearby={avatars.length} away={control.away && connection.kind === 'live'} />
    </section>
    {inspectHere && inspect && grid && <aside role="dialog" aria-label="查看场景细节"
      className={pixelPanelClass + ' relative z-[15] flex min-h-0 w-[calc(100%-24px)] max-w-xs flex-col gap-3 p-4 text-sm ' +
        '[@media(max-height:640px)]:max-w-md [@media(max-height:640px)]:flex-row [@media(max-height:640px)]:p-2 ' +
        '[@media(max-height:480px)]:py-1! [@media(max-height:480px)]:text-[13px] [@media(max-height:480px)]:leading-4'}>
      <p className="min-h-0 min-w-0 overflow-y-auto break-words">{inspect.text}</p>
      <div className="flex shrink-0 items-center justify-end gap-2">
        {control.canMove && canStand(grid, inspect.tile) && <PixelButton onClick={() => {
          setInspect(null)
          void walk(inspect.tile)
        }}>走到这里</PixelButton>}
        <PixelButton onClick={() => setInspect(null)}>关闭</PixelButton>
      </div>
    </aside>}
  </>
}
