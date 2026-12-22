import { useEffect, useRef, useState } from 'react'
import { AnswerAskAPI } from '../../apis/agent/asks/AnswerAskAPI'
import type { OwnerAsk } from '../../apis/agent/objects/owner/OwnerAsk'
import type { Timestamp } from '../../apis/system/objects/Timestamp'
import { expireSession, getSessionVersion, isAccount, useSession } from '../../app/session/sessionStore'
import { PixelButton } from '../../components/ui/PixelButton'
import type { CommandState } from '../../platform/async/CommandState'
import { describeFailure } from '../../platform/http/describeFailure'
import { selectAnswer } from './answerAsk'
import { getAsksSnap, removeAsk, useAsks } from './askStore'

function minutesLeft(expiresAt: Timestamp, nowMs: number): number {
  return Math.max(0, Math.ceil((Date.parse(expiresAt) - nowMs) / 60_000))
}

function AskCard({ ask }: { ask: OwnerAsk }): React.JSX.Element | null {
  const session = useSession()
  const owner = session.kind === 'signedIn' ? session.actor.account.id : null
  const version = getSessionVersion()
  const [state, setState] = useState<CommandState<void>>({ kind: 'idle' })
  const [choice, setChoice] = useState<number | null>(null)
  const [now, setNow] = useState(Date.now)
  const active = useRef<AbortController | null>(null)
  const minutes = minutesLeft(ask.expiresAt, now)

  useEffect(() => {
    if (!minutes) return
    const next = Date.parse(ask.expiresAt) - (minutes - 1) * 60_000
    const timer = window.setTimeout(() => setNow(Date.now()), Math.max(0, next - Date.now()))
    return () => window.clearTimeout(timer)
  }, [minutes, now, ask.expiresAt])
  // 服务端先推送「问题已关闭」再返回答复结果，卡片会提前撤下；切换页面也会卸载卡片。
  // 已经发出的回答要让它送完，只有换号或登出才取消。
  useEffect(() => () => {
    if (getSessionVersion() !== version) active.current?.abort()
    active.current = null
  }, [ask.id, version])

  async function answer(index: number) {
    if (!owner || !isAccount(owner, version) || active.current) return
    const pending = getAsksSnap().find(item => item.id === ask.id)
    if (!pending) return
    const request = selectAnswer(pending, index, Date.now())
    if (!request) return
    const controller = new AbortController()
    active.current = controller
    setChoice(index)
    setState({ kind: 'submitting' })
    try {
      const outcome = await new AnswerAskAPI(request).send(controller.signal)
      if (controller.signal.aborted || !isAccount(owner, version) ||
          !getAsksSnap().some(item => item.id === ask.id)) return
      if (outcome.kind === 'succeeded') {
        removeAsk(ask.id)
        return
      }
      const { failure } = outcome
      if (expireSession(failure, owner, version)) return
      if (failure.kind === 'command' && failure.error.kind === 'Conflict' && failure.error.reason === 'ask closed') {
        removeAsk(ask.id)
      } else setState(outcome)
    } finally {
      if (active.current === controller) active.current = null
    }
  }

  if (!minutes || !owner) return null
  return (
    <article data-testid="ask-card" data-ask={ask.id}
      className="grid gap-2 rounded-panel border-2 border-agent/60 bg-panel-solid p-3 text-sm shadow-pixel">
      <b className="text-xs text-agent">你的 Agent 想问你 · {minutes} 分钟内有效</b>
      <p className="m-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{ask.question}</p>
      <div className="flex flex-wrap gap-1.5">
        {ask.options.map((option, index) => (
          <PixelButton key={index} data-testid="ask-option" data-choice={index} className="max-w-full pointer-coarse:min-h-10!"
            tone={index === 0 ? 'primary' : 'plain'}
            pending={state.kind === 'submitting' && choice === index}
            disabled={state.kind === 'submitting'} onClick={() => void answer(index)}>
            {state.kind === 'submitting' && choice === index ? '发送中…' : option}
          </PixelButton>
        ))}
      </div>
      {state.kind === 'failed' && <p role="alert" className="m-0 text-xs text-danger">
        {state.failure.kind === 'transport' ? '暂时无法确认是否送达，请稍后重试。' : describeFailure(state.failure)}
      </p>}
    </article>
  )
}

export function AskCards({ className = '' }: { className?: string }): React.JSX.Element | null {
  const asks = useAsks()
  return asks.length ? (
    <section aria-label="请示" data-testid="ask-cards" className={'grid gap-2 ' + className}>
      {asks.map(ask => <AskCard key={ask.id} ask={ask} />)}
    </section>
  ) : null
}
