import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import type { AccountId } from '../../apis/identity/objects/AccountId'
import { joinMixed } from '../../features/chat/functions/messageText'
import { useCards } from '../../features/profile/stores/cardStore'
import { usePlayerNames } from '../../features/profile/usePlayerNames'
import { useSocial } from '../../features/social/socialStore'
import { sceneName } from '../../features/world/functions/sceneName'
import { useLiveWorldSelect } from '../../features/world/stores/liveWorldStore'
import type { HomeTarget } from './HomeTarget'
import { agoLabel, latestAgentActivity } from './latestAgentActivity'

export function AgentOnDuty({ me }: { me: AccountId }) {
  const gate = useLiveWorldSelect(state =>
    state.accountId === me && state.connection.kind === 'live' ? state.gate : null)
  const avatar = useLiveWorldSelect(state => state.accountId === me ? state.self?.avatar : null)
  const { inbox, relations } = useSocial()
  const active = gate?.presence.delegation === 'Agent'
  const latest = active ? latestAgentActivity(inbox, relations, me) : null
  const [, tick] = useState(0)
  const ago = latest && agoLabel(latest.sentAt, Date.now())
  const visible = !!ago
  useEffect(() => {
    if (!visible) return
    const timer = window.setInterval(() => tick(n => n + 1), 30_000)
    return () => window.clearInterval(timer)
  }, [visible, me])
  const peer = ago && latest?.target.kind === 'Direct' ? latest.target.peer : null
  usePlayerNames(peer ? [peer] : [])
  const cards = useCards()
  if (!active) return null

  const { scene } = gate.presence
  const offline = gate.blockers.includes('AgentOffline')
  const paused = gate.blockers.includes('HumanControl')
  const state = offline ? 'offline' : paused ? 'paused' : 'active'
  const where = !scene ? 'Agent 在校园总图，可选区'
    : avatar?.controller.kind === 'Agent' && avatar.scene === scene
      ? '在' + sceneName(scene) + ' (' + avatar.tile.x + ', ' + avatar.tile.y + ') · HP ' + avatar.controller.hp
      : '在' + sceneName(scene)
  const info = offline ? '在你的电脑上启动 Agent，它会接着替你社交。'
    : paused ? '你正在控制角色，Agent 已暂停。' : where
  const peerCard = peer ? cards.get(peer) : undefined
  const target = latest?.target
  const to = target?.kind === 'InCircle' || target?.kind === 'InGroup'
    ? [target.name ? '在「' + target.name + '」' : target.kind === 'InCircle' ? '在圈聊里' : '在群聊里']
    : peerCard?.kind === 'known' ? ['对', peerCard.card.face.displayName] : ['在私聊里']
  return (
    <div data-testid="hub-agent-live" data-state={state} className="grid min-w-0 gap-0.5 text-xs">
      <span className={'flex items-center gap-1.5 font-bold ' + (state === 'active' ? 'text-agent' : 'text-muted')}>
        <span aria-hidden="true" className={'size-2 shrink-0 ' + (state === 'active' ? 'bg-agent motion-safe:animate-pulse' : 'bg-muted')} />
        <span className="max-md:hidden">{offline ? '已交给 Agent · 它还没上线' : paused ? 'Agent 暂停中' : 'Agent 正在代你社交'}</span>
        <span className="md:hidden">{offline ? 'Agent 未上线' : paused ? 'Agent 暂停中' : 'Agent 托管中'}</span>
      </span>
      <span data-testid="hub-agent-where" className="text-muted [overflow-wrap:anywhere] max-md:hidden">{info}</span>
      {latest && ago && <Link to="/home" state={{ open: latest.conversation } satisfies HomeTarget}
        data-testid="hub-agent-latest" className="mt-1 grid gap-0.5 rounded-control bg-ground/40 px-2 py-1.5 text-muted [overflow-wrap:anywhere] hover:text-text max-md:hidden">
        <span className="text-[11px]">{joinMixed([ago, '替你', ...to, '说'])}</span>
        <span className="line-clamp-2 text-text">「{latest.body}」</span>
      </Link>}
    </div>
  )
}
