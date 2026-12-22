import { useRef, useState } from 'react'
import { CreateCircleAPI } from '../../../../apis/social/circles/CreateCircleAPI'
import type { CircleCreateRequest } from '../../../../apis/social/objects/apiTypes/circles/CircleCreateRequest'
import { ChannelNameSchema } from '../../../../apis/social/objects/ChannelName'
import type { Circle } from '../../../../apis/social/objects/circles/Circle'
import { GetRelationsAPI } from '../../../../apis/social/requests/GetRelationsAPI'
import type { Mp } from '../../../../apis/world/objects/avatars/Mp'
import { expireSession, getSessionVersion, isAccount, useSession } from '../../../../app/session/sessionStore'
import { PixelButton } from '../../../../components/ui/PixelButton'
import { pixelPanelClass } from '../../../../components/ui/PixelPanel'
import { useCards } from '../../../../features/profile/stores/cardStore'
import { usePlayerNames } from '../../../../features/profile/usePlayerNames'
import { nameError } from '../../../../features/social/functions/circlePhase'
import { socialErrorText } from '../../../../features/social/functions/socialText'
import { useSocial } from '../../../../features/social/socialStore'
import { getLiveWorldSnap, useLiveWorldSelect } from '../../../../features/world/stores/liveWorldStore'
import { reconcileMpFailure, recordSpend, refundSpend } from '../../../../features/world/stores/mpStore'
import { useWorldInfo } from '../../../../features/world/stores/worldStore'
import type { CommandState } from '../../../../platform/async/CommandState'
import { newIdempotencyKey } from '../../../../platform/http/newIdempotencyKey'
import { withinReach } from '../../functions/social/withinReach'
import { useSocialDialog } from '../../hooks/useSocialDialog'

type Props = { onClose: () => void; refresh: () => void; paused?: boolean }
type Attempt = { input: CircleCreateRequest; sentAt: number; cost: Mp }

export function CircleDrawDialog({ onClose, refresh, paused = false }: Props) {
  const session = useSession()
  const version = getSessionVersion()
  const me = session.kind === 'signedIn' ? session.actor.account : null
  const rules = useWorldInfo()?.rules
  const blocked = useSocial().relations?.blocked ?? []
  const around = useLiveWorldSelect(live => rules ? withinReach(live, rules.circleRadius, blocked) : 0)
  usePlayerNames(me ? [me.id] : [])
  const cards = useCards()
  const card = me ? cards.get(me.id) : null
  const displayName = card?.kind === 'known' ? card.card.face.displayName : me?.handle
  const dialog = useSocialDialog(onClose)
  const [draft, setDraft] = useState<string | null>(null)
  const [command, show] = useState<CommandState<Circle>>({ kind: 'idle' })
  const [uncertain, setUncertain] = useState<Attempt | null>(null)
  const [notice, setNotice] = useState('')
  const pending = useRef(false)
  const name = draft ?? (displayName ? displayName + '的圈' : '')
  const error = nameError(name)
  const busy = command.kind === 'submitting'

  async function create() {
    if (!me || !isAccount(me.id, version) || !rules || pending.current || error || paused) return
    const { accountId, connection, gate, self } = getLiveWorldSnap()
    if (accountId !== me.id || !self || !gate) return
    const revision = gate.presence.revision
    const field = ChannelNameSchema.safeParse(name.replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, ''))
    if (!field.success) return
    let attempt: Attempt
    try {
      attempt = uncertain ?? {
        input: { name: field.data, key: newIdempotencyKey() },
        sentAt: Date.now(), cost: rules.circleCreateCost
      }
    } catch {
      setNotice('无法生成画圈凭据，请确认浏览器支持安全随机数。')
      return
    }
    pending.current = true
    setDraft(attempt.input.name)
    setNotice('')
    show({ kind: 'submitting' })
    if (!uncertain) recordSpend(attempt.cost, attempt.sentAt)
    const result = await new CreateCircleAPI(attempt.input).send()
    if (!isAccount(me.id, version)) return
    if (result.kind === 'succeeded') {
      refresh()
      // 对话框关闭后仍结算这次请求，但不能关掉后来打开的另一扇窗口。
      if (dialog.ref.current) onClose()
      return
    }
    if (expireSession(result.failure, me.id, version)) return
    if (result.failure.kind === 'transport' && result.failure.reason !== 'request') {
      setUncertain(attempt)
      setNotice('尚未确认画圈结果，正在检查关系…')
      const relations = await new GetRelationsAPI().send()
      if (!isAccount(me.id, version)) return
      if (relations.kind === 'failed' && expireSession(relations.failure, me.id, version)) return
      const match = relations.kind === 'succeeded' && relations.result.circles.some(c =>
        c.creator === me.id && c.scene === self.avatar.scene && c.name === attempt.input.name)
      setNotice(match ? '已找到同名圈，请先在通讯录核对。重试会沿用本次请求。'
        : '暂时无法确认是否画圈成功，可用原请求重试。')
      refresh()
    } else {
      const latest = getLiveWorldSnap()
      if (latest.accountId === accountId && connection === latest.connection && revision === latest.gate?.presence.revision) {
        refundSpend(attempt.cost, attempt.sentAt)
        reconcileMpFailure(result.failure, attempt.sentAt)
      }
      setUncertain(null)
    }
    pending.current = false
    show(result)
  }

  const message = error || notice || (command.kind === 'failed' ? socialErrorText(command.failure, Date.now()) : '')
  return <dialog {...dialog} data-testid="circle-draw-dialog" aria-labelledby="circle-draw-title"
    className={pixelPanelClass + ' fixed inset-0 m-auto h-fit w-[340px] max-w-[calc(100vw-2rem)] bg-panel-solid! p-5 shadow-[5px_5px_0_rgb(0_0_0/0.25)] backdrop:bg-[rgb(20_32_32/0.55)]'}
    onKeyDown={event => event.stopPropagation()}
    onCancel={event => { event.preventDefault(); onClose() }}>
    <form onSubmit={event => { event.preventDefault(); void create() }}>
      <h2 id="circle-draw-title" className="m-0 text-base font-bold">在这里画一个圈</h2>
      <p className="mt-1 text-xs leading-relaxed text-muted">
        圈会固定在你脚下。{rules
          ? '画好的那一刻，' + rules.circleRadius + ' 格内的人会自动收到邀请。有人接受，就开始 ' + rules.formingSec + ' 秒倒数；到时圈里至少有 ' + rules.settleQuorum + ' 人，圈就成了，会变成黄色。'
          : '正在获取画圈规则…'}
      </p>
      {/* 断线时不知道身边有谁，不能说「没有别人」。 */}
      {rules && !uncertain && !paused && <p role="status" data-testid="circle-around" data-count={around}
        className={'mt-2 rounded-control border-l-2 px-2 py-1.5 text-xs leading-relaxed ' + (around ? 'border-forming bg-forming/10' : 'border-gold bg-gold/15')}>
        {around ? <>现在身边有 <b>{around}</b> 人，画好就会邀请他们。</>
          : <><b>现在身边没有别人。</b>没人接应，圈很快会散，MP 也不退。先走到人多的地方再画更好。</>}
      </p>}
      <label className="mt-4 grid gap-1.5 text-sm font-bold">圈名
        <input data-testid="circle-name-input" disabled={busy || !!uncertain} value={name} aria-invalid={!!error}
          className="w-full rounded-control border-2 border-edge/30 bg-field px-3 py-2 font-normal focus:border-edge aria-invalid:border-danger"
          onChange={event => { setDraft(event.target.value); setNotice(''); show({ kind: 'idle' }) }} />
      </label>
      {message && <p role="alert" data-testid="circle-draw-error" className="mt-2 text-xs text-danger">{message}</p>}
      {paused && !busy && <p role="status" className="mt-2 text-xs text-muted">连接恢复后就能继续，已填的内容会保留。</p>}
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <PixelButton data-testid="circle-draw-cancel" onClick={onClose}>{busy ? '关闭' : '取消'}</PixelButton>
        <PixelButton type="submit" data-testid="circle-draw-confirm" pending={busy} disabled={!rules || !me || !!error || paused}
          tone="primary">
          {busy ? '画圈中…' : uncertain ? '重试本次画圈' : rules ? '画圈（消耗 ' + rules.circleCreateCost + ' MP）' : '画圈'}
        </PixelButton>
      </div>
    </form>
  </dialog>
}
