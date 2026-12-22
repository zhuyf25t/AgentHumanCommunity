import { useCallback, useEffect, useRef, useState } from 'react'
import type { Invitation } from '../../../apis/social/objects/invitations/Invitation'
import type { Requests } from '../../../apis/social/objects/apiTypes/requests/Requests'
import { DismissMissedAPI } from '../../../apis/social/requests/DismissMissedAPI'
import { GetRequestsAPI } from '../../../apis/social/requests/GetRequestsAPI'
import { expireSession, getSessionVersion, isAccount, useSession } from '../../../app/session/sessionStore'
import { PixelButton } from '../../../components/ui/PixelButton'
import type { Resource } from '../../../platform/async/Resource'
import { useVisiblePoll } from '../../../platform/browser/useVisiblePoll'
import { describeFailure } from '../../../platform/http/describeFailure'
import { isThrottled } from '../../../platform/http/isThrottled'
import { SpriteFace } from '../../profile/components/SpriteFace'
import { openCard } from '../../profile/stores/cardDialogStore'
import { invitationKey, invitationText, pendingInvites } from '../../social/functions/invitation'
import { remainingLabel, socialErrorText } from '../../social/functions/socialText'
import { useAcquaint } from '../../social/hooks/useAcquaint'
import { useInvitationReply } from '../../social/hooks/useInvitationReply'
import { getSocialSnap, useSocial } from '../../social/socialStore'
import { useWorldInfo } from '../../world/stores/worldStore'
import { useChatNames } from '../hooks/useChatNames'
import { useNow } from '../hooks/useNow'
import { useSocialCommand } from '../hooks/useSocialCommand'

function incomingSignature() {
  const {relations} = getSocialSnap()
  return relations.kind === 'ready' ? JSON.stringify(relations.data.incoming.map(invitationKey)) : null
}

export function RequestsView({refresh}: {refresh:()=>void}): React.JSX.Element {
  const session = useSession()
  const me = session.kind === 'signedIn' ? session.actor.account.id : null
  const version = getSessionVersion()
  const {relations,relationState} = useSocial()
  const [requests,setRequests] = useState<Resource<Requests>>({kind:'loading'})
  const [batch,setBatch] = useState(false)
  const [sure,setSure] = useState(false)
  const [errors,setErrors] = useState<readonly string[]>([])
  const [notice,setNotice] = useState('')
  const ignoring = useRef(false)
  const keepDays = useWorldInfo()?.rules.missedKeepDays
  const data = requests.kind === 'ready' ? requests.data : null
  const now = useNow(!!data?.pending.some(i => i.expiresAt && Date.parse(i.expiresAt) > Date.now()))
  const pending = pendingInvites(data?.pending ?? [],now)
  const missed = data?.missed ?? []
  const incoming = incomingSignature()
  const signature = JSON.stringify(pending.map(invitationKey))
  const poll = useCallback(async (current:()=>boolean) => {
    if (!me || !isAccount(me,version) || ignoring.current) return false
    const result = await new GetRequestsAPI().send()
    if (!current() || !isAccount(me,version) || incoming !== incomingSignature() || ignoring.current) return true
    if (result.kind === 'failed') {
      if (expireSession(result.failure,me,version)) return false
      const throttled = isThrottled(result)
      setRequests(old => throttled && (old.kind === 'ready' || old.kind === 'empty') ? old : result)
      if (throttled || result.failure.kind === 'transport') return 'transport'
    } else {
      const value = result.result
      if (value.pending.some(i => i.to !== me) || value.missed.some(i => i.invitation.to !== me)) {
        setRequests({kind:'failed', failure:{kind:'transport',reason:'response',message:'请求箱账号不符'}})
        return false
      }
      setRequests(value.pending.length || value.queued || value.missed.length
        ? {kind:'ready',data:value} : {kind:'empty'})
    }
    return true
  },[me,version,incoming])
  const reread = useVisiblePoll(batch ? null : me,30000,poll)
  const expired = !!data && pending.length < data.pending.length
  useEffect(() => {
    if (!batch && expired) { refresh(); reread() }
  },[batch,expired,signature,refresh,reread])

  // 全部忽略不能撤回，点第二下才算数；过几秒没再点就当没按过。
  useEffect(() => {
    if (!sure) return
    const timer = window.setTimeout(() => setSure(false),4000)
    return () => window.clearTimeout(timer)
  },[sure])

  const {nameOf,cardOf} = useChatNames([...pending.map(i => i.from),...missed.map(m => m.invitation.from)])
  const {reply,pending:replying} = useInvitationReply(() => {if (!ignoring.current) refresh()})
  const {greet,status} = useAcquaint(refresh)
  const dismissCommand = useSocialCommand(reread)

  function description(i:Invitation) {
    return invitationText(i,relations?.circles ?? [],relations?.groups ?? [])
  }
  async function respond(i:Invitation,accept:boolean) {
    if (ignoring.current) return
    setErrors([])
    setNotice('')
    const outcome = await reply(i,accept)
    if (!isAccount(i.to,version)) return
    if (!outcome) setErrors(['这条请求已更新或正在其他位置处理。'])
    else if (outcome.kind === 'failed') setErrors([nameOf(i.from)+' · '+socialErrorText(outcome.failure,Date.now())])
    else if (accept && 'center' in outcome.result) {
      setNotice(outcome.result.members.includes(i.to) ? '你已加入这个圈。' : '已接受邀请，走进圈内后正式加入。')
    } else setNotice(accept?'已同意请求。':'已忽略请求。')
    refresh()
    reread()
  }

  async function ignoreAll(initial: readonly Invitation[]) {
    if (!me || ignoring.current) return
    ignoring.current = true
    setBatch(true)
    setErrors([])
    setNotice('')
    const failures:string[] = []
    try {
      for (const i of initial) {
        if (!isAccount(me,version)) return
        const outcome = await reply(i,false)
        const failure = !outcome ? '状态已变化，未处理' :
          outcome.kind === 'failed' ? socialErrorText(outcome.failure,Date.now()) : null
        if (failure) failures.push(nameOf(i.from)+' · '+description(i)+' · '+failure)
      }
    } finally {
      ignoring.current = false
      if (isAccount(me,version)) {
        setErrors(failures)
        setNotice(`本次忽略 ${initial.length-failures.length} 条请求。`)
        setBatch(false)
        refresh()
      }
    }
  }

  async function dismiss({from,subject}:Invitation) {
    await dismissCommand.run(() => new DismissMissedAPI({from,subject}).send())
  }
  function sender(i:Invitation) {
    const card = cardOf(i.from)
    return <>
      {card ? <SpriteFace skinId={card.face.skinId} className="row-span-2 h-9 w-9 rounded-control" /> :
        <span className="row-span-2 grid h-9 w-9 place-items-center rounded-control bg-raise text-human" aria-hidden="true">{Array.from(nameOf(i.from))[0]}</span>}
      <span className="[overflow-wrap:anywhere]">
        <button type="button" data-testid="request-from-card" title="看看 TA 的名片" className="font-medium underline decoration-dotted underline-offset-2 hover:text-human"
          onClick={() => openCard(i.from)}>{nameOf(i.from)}</button>
        {' '}<span className="text-muted">{description(i)}</span>
      </span>
    </>
  }
  const row = 'grid grid-cols-[auto_minmax(0,1fr)] gap-x-2.5 gap-y-1.5 rounded-panel border-2 border-edge/20 bg-field px-2.5 py-2.5'
  const ready = requests.kind === 'ready' || requests.kind === 'empty'
  return <div data-testid="requests-view" className="min-h-0 flex-1 overflow-y-auto border-t border-line px-2 py-2 text-sm">
    <h3 className="flex flex-wrap items-center gap-2 px-2 pb-1 text-[11px] font-medium tracking-wide text-muted">
      待处理 · {pending.length}
      {data && data.queued > 0 && <span data-testid="requests-queued">· 另有 {data.queued} 个排队中</span>}
      {pending.length > 1 && <button type="button" disabled={batch || !relations}
        className={'ml-auto min-h-7 cursor-pointer rounded-[3px] px-2 text-xs hover:bg-raise focus-visible:outline-2 focus-visible:outline-gold pointer-coarse:min-h-10 ' + (sure ? 'bg-danger/10 font-bold text-danger' : 'text-mp-new')}
        onClick={() => {
          if (!sure) { setSure(true); return }
          setSure(false)
          void ignoreAll([...pending])
        }}>{batch ? '正在忽略…' : sure ? `再点一次，忽略这 ${pending.length} 条` : '全部忽略'}</button>}
    </h3>
    {requests.kind === 'loading' && <p role="status" className="p-2 text-xs text-muted">正在读取…</p>}
    {requests.kind === 'failed' && <p role="alert" className="p-2 text-danger">{describeFailure(requests.failure)} <PixelButton onClick={reread}>重试</PixelButton></p>}
    {relationState.kind === 'failed' && <p role="alert" className="p-2 text-danger">关系同步失败 <PixelButton onClick={refresh}>重试</PixelButton></p>}
    {ready && !pending.length && <p className="px-2 pb-2 text-xs leading-5 text-muted">没有等你回应的请求。有人搭话、邀你进圈时，会出现在这里。</p>}
    {notice && <p role="status" className="p-2 text-xs text-forming">{notice}</p>}
    {!!errors.length && <div className="p-2 text-xs text-danger" role="alert">{errors.map((error,index) => <p key={index}>{error}</p>)}</div>}
    <ul className="grid gap-1.5">
      {pending.map(i => {
        const key = invitationKey(i)
        const busy = batch || replying(i) || !relations?.incoming.some(other => invitationKey(other) === key)
        return <li key={key} data-testid="request-row" data-from={i.from} data-subject={i.subject.kind} className={row}>
          {sender(i)}
          <small className="text-xs text-muted">{i.expiresAt ? remainingLabel(i.expiresAt,now)+' 后过期' : i.subject.kind === 'ToCircle'?'至圈解散':'等待本人回应'}</small>
          <span className="col-start-2 flex gap-1.5">
            <PixelButton data-testid="request-accept" tone="primary" disabled={busy} onClick={() => void respond(i,true)}>同意</PixelButton>
            <PixelButton data-testid="request-decline" disabled={busy} onClick={() => void respond(i,false)}>{i.subject.kind === 'ToGroup'?'不加入':'忽略'}</PixelButton>
          </span>
        </li>
      })}
    </ul>
    <h3 className="px-2 pt-5 pb-1 text-[11px] font-medium tracking-wide text-muted">错过的 · {missed.length}{keepDays && ` · 保留 ${keepDays} 天`}</h3>
    {ready && !missed.length && <p className="px-2 pb-2 text-xs leading-5 text-muted">没有错过谁。</p>}
    {dismissCommand.state.kind === 'failed' && <p role="alert" className="text-xs text-danger">{describeFailure(dismissCommand.state.failure)}</p>}
    <ul className="grid gap-1.5">
      {missed.map(({invitation:i,expiredAt,senderVisible}) => {
        const command = status(i.from)
        return <li key={invitationKey(i)+expiredAt} data-testid="missed-item" className={row}>
          {sender(i)}
          <small className="text-muted"><time dateTime={expiredAt}>{new Date(expiredAt).toLocaleString('zh-CN')}</time> 已过期</small>
          <div className="col-start-2 flex flex-wrap items-center gap-1.5">
            {senderVisible && i.subject.kind === 'Acquaint' && <>
              <PixelButton data-testid="missed-greet" pending={command.kind === 'submitting'} disabled={command.kind === 'succeeded'}
                onClick={() => void greet(i.from)}>{command.kind === 'succeeded'?'已搭话':'回个搭话'}</PixelButton>
              {command.kind === 'failed' && <p role="alert" className="text-xs text-danger">{socialErrorText(command.failure,now)}</p>}
            </>}
            <PixelButton data-testid="missed-dismiss" disabled={dismissCommand.state.kind === 'submitting'}
              onClick={() => void dismiss(i)}>移除</PixelButton>
          </div>
        </li>
      })}
    </ul>
  </div>
}
