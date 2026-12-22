import { useLayoutEffect, useMemo, useState, useSyncExternalStore, type ComponentProps } from 'react'
import type { AccountId } from '@/apis/identity/objects/AccountId'
import type { Tile } from '@/apis/world/objects/Tile'
import type { SceneId } from '@/apis/world/objects/campus/SceneId'
import { useSession } from '@/app/session/sessionStore'
import { useChat } from '@/features/chat/chatStore'
import { useSocial } from '@/features/social/socialStore'
import { getLiveWorldSnap, useLiveWorld } from '@/features/world/stores/liveWorldStore'
import { retryWorldInfo, useWorldInfoState } from '@/features/world/stores/worldStore'
import { readAssets, subscribeAssets } from '@/platform/art/resources'
import { useMediaQuery, WIDE } from '@/platform/browser/useMediaQuery'
import { describeFailure } from '@/platform/http/describeFailure'
import type { BigMapOverlay } from '../components/BigMapOverlay'
import type { CampusAtlas } from '../components/CampusAtlas'
import { useCampusAtlas } from '../components/CampusAtlas/useCampusAtlas'
import type { MinimapCorner } from '../components/MinimapCorner'
import type { PortalPrompt } from '../components/PortalPrompt'
import type { WorldViewport } from '../components/WorldViewport'
import { visibleAvatars } from '../components/WorldViewport/functions/visibleScene'
import type { ActionBar } from '../components/control/ActionBar'
import type { GateBanner } from '../components/control/GateBanner'
import type { PlaceActions } from '../components/control/PlaceActions'
import type { PlayerCardHud } from '../components/control/PlayerCardHud'
import type { PlayerPopover } from '../components/social/PlayerPopover'
import { worldControl } from '../functions/control/worldControl'
import { visibleTiles } from '../functions/map/vision'
import { nearbyPlayers } from '../functions/social/nearbyPlayers'
import { useDelegation } from './control/useDelegation'
import { useMpEstimate } from './control/useMpEstimate'
import { usePortal } from './travel/usePortal'
import { useTeleport } from './travel/useTeleport'
import { travelBusy, type TravelController } from './travel/useTravel'
import { useBigMap } from './useBigMap'
import { useCrowds } from './useCrowds'
import { useTerrainGrid } from './useTerrainGrid'
import type { useWorldSession } from './useWorldSession'

type Place = { accountId: AccountId; scene: SceneId; tile: Tile }

type LocationView =
  | { kind: 'waiting'; notice: string; retry?: () => void }
  | { kind: 'atlas'; atlas: ComponentProps<typeof CampusAtlas> }
  | {
      kind: 'scene'
      viewport: Omit<ComponentProps<typeof WorldViewport>, 'canvas' | 'send'>
      minimap: ComponentProps<typeof MinimapCorner>
      place: ComponentProps<typeof PlaceActions>
      portal: ComponentProps<typeof PortalPrompt>
      popover: ComponentProps<typeof PlayerPopover> | null
      bigMap: ComponentProps<typeof BigMapOverlay> | null
      offline: { notice: string; retry?: () => void } | null
    }

type PickedPlayer = Pick<ComponentProps<typeof PlayerPopover>, 'accountId' | 'at'>

export function useWorldRegions(session: ReturnType<typeof useWorldSession>, travel: TravelController) {
  const auth = useSession()
  const live = useLiveWorld()
  const { accountId, refresh, send } = session
  const { connection, gate, self } = live
  const info = useWorldInfoState()
  const world = info.kind === 'ready' ? info.data : null
  const rules = world?.rules ?? null
  const { relations } = useSocial()
  const { expanded } = useChat()
  const wide = useMediaQuery(WIDE)
  const control = worldControl(live, Date.now())
  const delegation = useDelegation(accountId)
  const campus = useCampusAtlas(live, control, travel)
  const snapshot = campus.atlas.kind === 'ready' && campus.atlas.data.revision === gate?.presence.revision
    ? campus.atlas.data : null
  const active = useSyncExternalStore(subscribeAssets, readAssets)
  const online = accountId !== null && live.accountId === accountId && connection.kind === 'live' &&
    connection.view === 'world' && send.kind !== 'occupied'
  const scene = online ? gate?.presence.scene : undefined
  const revision = gate?.presence.revision
  const tile = self && scene && self.avatar.scene === scene ? self.avatar.tile : null
  // 换位置版本或短暂断线时，仍把上次所在的场景留在屏幕上。只用于显示，不据此发出任何操作。
  const [last, setLast] = useState<Place | null>(null)
  if (accountId && scene && tile) {
    if (last?.accountId !== accountId || last.scene !== scene || last.tile.x !== tile.x || last.tile.y !== tile.y) {
      setLast({ accountId, scene, tile })
    }
  } else if (last && (accountId !== last.accountId || (online && scene !== last.scene))) setLast(null)
  const place = last && last.accountId === accountId && (!online || scene === last.scene) ? last : null
  const shown = scene ?? place?.scene
  const here = tile ?? place?.tile ?? null
  const map = world?.maps.find(item => item.scene === shown) ?? null
  const terrain = useTerrainGrid(map, active)
  const ready = terrain.kind === 'ready' && terrain.grid.scene === shown ? terrain : null
  const grid = ready?.grid ?? null
  const art = ready?.art ?? null
  const sceneMp = useMpEstimate(rules)
  const mp = !online ? null : scene ? sceneMp : snapshot?.mp ?? null
  const crowds = useCrowds(scene ? accountId : null)
  const [picked, setPicked] = useState<PickedPlayer | null>(null)
  const [approach, setApproach] = useState<{ id: AccountId } | null>(null)
  const [preview, setPreview] = useState(false)
  const enabled = !!(scene && map && tile && rules)
  const chatCoversMap = expanded && !wide
  const big = useBigMap(enabled && !preview && !chatCoversMap, map)
  const teleport = useTeleport(grid, rules, big.state, mp, big.close, travel)
  const blocked = big.state.kind === 'open' || preview || chatCoversMap
  const portal = usePortal(grid, live, blocked, travel)
  const busy = travelBusy(travel.state)

  const roster = useMemo(() => {
    if (!grid || !tile || !rules) return []
    return visibleAvatars(grid, visibleTiles(grid, tile, rules.visionRadius), live.others)
  }, [grid, tile, rules, live.others])
  const nearby = tile && rules && relations
    ? nearbyPlayers(tile, roster, rules.interactRadius, new Set(relations.blocked)) : []
  const inView = picked && !blocked && roster.some(avatar => avatar.accountId === picked.accountId)
  useLayoutEffect(() => { if (!inView) setPicked(null) }, [inView])
  useLayoutEffect(() => {
    setPicked(null)
    setPreview(false)
  }, [accountId, connection, scene, revision])

  const hud: ComponentProps<typeof PlayerCardHud> = {
    session: auth, rules, control, place: shown && here ? { scene: shown, tile: here } : null, mp, cooldownUntil: self?.socialCooldownUntil ?? null
  }
  const banner: ComponentProps<typeof GateBanner> = { gate, rules }
  const bar: ComponentProps<typeof ActionBar> = {
    signedIn: accountId !== null, inside: !!shown, control, nearby, delegation, refresh, openMap: big.toggle
  }
  const leaveError = travel.state.kind === 'failed' && travel.state.selection.target.kind === 'leave'
    ? describeFailure(travel.state.failure) : null

  function location(): LocationView {
    if (auth.kind === 'anonymous') {
      return { kind: 'atlas', atlas: { kind: 'guest' } }
    }
    const offline = online ? null
      : connection.kind === 'stopped'
        ? { notice: '连接已中断，请重新连接校园。', retry: () => window.location.reload() }
        : { notice: send.kind === 'occupied' ? '正在恢复操控…'
          : connection.kind === 'lost' ? '连接已断开，正在重连…' : '正在连接校园…' }
    if (offline && !(place && rules && map)) return { kind: 'waiting', ...offline }
    if (info.kind === 'failed') return { kind: 'waiting', notice: describeFailure(info.failure), retry: retryWorldInfo }
    if (!rules) return { kind: 'waiting', notice: '正在加载校园信息…' }
    if (!shown) {
      if (snapshot) return {
        kind: 'atlas',
        atlas: {
          kind: 'select', snapshot, rules, refresh: campus.refresh, refreshState: campus.refreshState,
          travelState: travel.state, enter: control.canTravel && !busy ? campus.enter : null
        }
      }
      switch (campus.atlas.kind) {
        case 'empty': return { kind: 'waiting', notice: '暂无开放的片区', retry: campus.refresh }
        case 'failed': return { kind: 'waiting', notice: describeFailure(campus.atlas.failure), retry: campus.refresh }
        default: return { kind: 'waiting', notice: '正在读取校园总图…' }
      }
    }
    if (!map) return { kind: 'waiting', notice: '缺少当前场景，请刷新地图资源。', retry: () => window.location.reload() }
    if (!here) return { kind: 'waiting', notice: '正在确认角色位置…' }
    return {
      kind: 'scene', offline,
      viewport: {
        info, grid, control, connection, art, others: live.others,
        terrainError: terrain.kind === 'failed' ? terrain.reason : ready?.warning ?? null,
        ...(terrain.kind === 'failed' ? { onRetryTerrain: terrain.retry } : {}),
        doors: { open: portal.open, cancel: portal.cancel }, approach,
        suspended: !online || blocked || busy || !!inView || grid?.release !== world?.release,
        onPick(id, at) {
          const now = getLiveWorldSnap()
          if (now.connection === connection && now.gate?.presence.revision === revision && now.others.has(id)) {
            setPicked({ accountId: id, at })
          }
        }
      },
      minimap: { map, grid, art, you: here, crowds, openMap: big.toggle },
      place: {
        previewCampus: () => setPreview(true),
        leave: scene && control.canTravel && !busy && delegation.command.kind !== 'submitting' ? campus.leave : null
      },
      portal: { portal, canUse: !blocked && control.canMove },
      popover: inView && picked ? {
        ...picked, onClose: () => setPicked(null), refresh,
        onApproach: control.canMove ? () => setApproach({ id: picked.accountId }) : null
      } : null,
      bigMap: big.state.kind === 'open' ? {
        map, grid, art, rules, control, you: here, mp, crowds, zoom: big.state.zoom,
        selected: big.state.selected, select: next => { if (!busy) big.select(next) },
        zoomTo: big.zoomTo, teleport, close: big.close
      } : null
    }
  }
  return {
    location: location(), scene: shown, hud, bar, banner, revision, leaveError,
    preview: preview && scene ? { close: () => setPreview(false), here: map?.zoneId ?? null } : null
  }
}
