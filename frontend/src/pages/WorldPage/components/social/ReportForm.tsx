import { useLayoutEffect, useRef, useState } from 'react'
import { ReportRequestSchema } from '../../../../apis/community/objects/apiTypes/ReportRequest'
import { ReportAPI } from '../../../../apis/community/reports/ReportAPI'
import type { AccountId } from '../../../../apis/identity/objects/AccountId'
import { expireSession, getSessionVersion, isAccount, useSession } from '../../../../app/session/sessionStore'
import { PixelButton } from '../../../../components/ui/PixelButton'
import { describeFailure } from '../../../../platform/http/describeFailure'
import type { ReportSelection } from '../../objects/ReportSelection'

type Props = {
  target: ReportSelection
  /** 举报玩家时显示的名字。 */
  name?: string
  onClose: () => void
  onLineExpired?: () => void
  onReported: (target: ReportSelection) => void
}

export function ReportForm(props: Props) {
  const session = useSession()
  if (session.kind !== 'signedIn') return <p role="status">请先登录</p>
  const me = session.actor.account.id
  const target = props.target
  if (target.kind === 'player' && target.account === me) return <p role="status">不能举报本人</p>
  const version = getSessionVersion()
  const key = target.kind === 'player' ? target.account : target.epoch + '/' + target.seq
  return <ReportEditor key={version + '/' + key} {...props} me={me} version={version} />
}

function ReportEditor({ target, name, onClose, onLineExpired, onReported, me, version }:
  Props & { me: AccountId; version: number }) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [expired, setExpired] = useState(false)
  const sending = useRef(false)
  const active = useRef(false)
  useLayoutEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])
  const player = target.kind === 'player'
  const reasons = ['骚扰或辱骂', '广告刷屏', '不当内容']
  if (player) reasons.push('冒充他人')
  const text = reason.trim()
  const payload = ReportRequestSchema.safeParse(target.kind === 'player'
    ? { account: target.account, reason: text }
    : { epoch: target.epoch, seq: target.seq, reason: text })

  async function submit() {
    if (!isAccount(me, version) || sending.current || expired || !payload.success) return
    sending.current = true
    setBusy(true)
    setError('')
    const result = await new ReportAPI(payload.data).send()
    if (!active.current || !isAccount(me, version)) return
    if (result.kind === 'succeeded') {
      onReported(target)
      return
    }
    sending.current = false
    setBusy(false)
    const { failure } = result
    if (expireSession(failure, me, version)) return
    if (failure.kind === 'transport') {
      setError('未能确认举报结果，请稍后核实。系统不会自动重复提交。')
    } else if (!player && failure.error.kind === 'NotFound' && failure.error.what === 'line') {
      setExpired(true)
      setError('这条消息已过期，无法举报。正在刷新频道。')
      onLineExpired?.()
    } else if (failure.error.kind === 'Conflict' && failure.error.reason === 'reportDailyLimit') {
      setError('过去 24 小时的 20 次举报额度已用完，请稍后再试。')
    } else {
      setError(describeFailure(failure))
    }
  }

  return <form onSubmit={e => { e.preventDefault(); void submit() }}
    className="mt-1 grid gap-2 rounded-control border border-line bg-ground/70 p-2 text-xs">
    <strong className="[overflow-wrap:anywhere]">{target.kind === 'player' ? '举报 ' + (name ?? target.account.slice(0, 8)) : '举报这条消息'}</strong>
    <div className="flex flex-wrap gap-1">
      {reasons.map(label => <PixelButton key={label} disabled={busy || expired}
        data-testid={player ? 'popover-report-reason' : 'global-report-reason'}
        className="min-h-6! px-2! text-[11px]! pointer-coarse:min-h-10! pointer-coarse:px-3!" aria-pressed={reason === label}
        onClick={() => { setReason(label); setError('') }}>{label}</PixelButton>)}
    </div>
    <label className="grid gap-1 text-muted">
      举报原因（1 至 200 字）
      <textarea rows={2} disabled={busy || expired} value={reason} aria-invalid={!!reason && !payload.success}
        className="w-full resize-y rounded-md border-2 border-edge/30 bg-field px-2 py-1 text-text"
        onChange={event => { setReason(event.target.value); setError('') }} />
    </label>
    {reason && !payload.success && <p role="alert" className="text-danger">请填写 1 至 200 字的有效原因。</p>}
    {error && <p role="alert" className="text-danger">{error}</p>}
    <div className="flex justify-end gap-1.5 pointer-coarse:[&>button]:min-h-10">
      <PixelButton onClick={onClose} disabled={busy}>取消</PixelButton>
      <PixelButton type="submit" pending={busy} data-testid="report-submit"
        disabled={!payload.success || expired} className="text-danger!">提交举报</PixelButton>
    </div>
  </form>
}
