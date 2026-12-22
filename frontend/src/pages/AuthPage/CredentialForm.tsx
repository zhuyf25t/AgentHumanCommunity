import { useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { useLocation, useNavigate } from 'react-router'
import type { CommunityInfo } from '../../apis/community/objects/apiTypes/CommunityInfo'
import type { Actor } from '../../apis/identity/objects/Actor'
import { LoginRequestSchema, type LoginRequest } from '../../apis/identity/objects/apiTypes/LoginRequest'
import { RegisterRequestSchema, type RegisterRequest } from '../../apis/identity/objects/apiTypes/RegisterRequest'
import { EmailSchema } from '../../apis/identity/objects/Email'
import { HandleSchema } from '../../apis/identity/objects/Handle'
import { PasswordSchema } from '../../apis/identity/objects/credentials/Password'
import { LoginAPI } from '../../apis/identity/sessions/LoginAPI'
import { RegisterAPI } from '../../apis/identity/sessions/RegisterAPI'
import { returnPath } from '../../app/navigation/returnPath'
import { getSessionVersion, setSession } from '../../app/session/sessionStore'
import { humanSession } from '../../app/session/useLoadSession'
import { PixelButton } from '../../components/ui/PixelButton'
import type { CommandState } from '../../platform/async/CommandState'
import { describeFailure } from '../../platform/http/describeFailure'
import type { Failure } from '../../platform/http/Failure'

export type AuthMode = 'login' | 'register'
type Props = {
  mode: AuthMode
  policy: CommandState<CommunityInfo>
  onInviteRejected: () => void
}
type Draft = { email: string; password: string; handle: string; invite: string }
type Errors = Partial<Record<keyof Draft, string>>
type Prepared =
  | { kind: 'invalid'; errors: Errors }
  | { kind: 'login'; request: LoginRequest }
  | { kind: 'register'; request: RegisterRequest }

function normalizedEmail(raw: string): string {
  return raw.replace(/^[\u0000-\u0020]+|[\u0000-\u0020]+$/g, '').toLowerCase()
}

function checkCredentials(mode: AuthMode, input: Draft, required: boolean): Errors {
  const errors: Errors = {}
  if (!EmailSchema.safeParse(normalizedEmail(input.email)).success) errors.email = '请填写有效的邮箱地址（最多 254 位）'
  if (mode === 'register' && !HandleSchema.safeParse(input.handle).success) {
    errors.handle = '请用 3–20 位小写字母、数字或下划线'
  }
  if (!PasswordSchema.safeParse(input.password).success) errors.password = '密码需要 8–128 位'
  if (mode === 'register' && required && !input.invite.replace(/[\s-]/g, '')) errors.invite = '请填写邀请码'
  return errors
}

function prepare(mode: AuthMode, input: Draft, required: boolean): Prepared {
  const errors = checkCredentials(mode, input, required)
  if (Object.keys(errors).length) return { kind: 'invalid', errors }
  const base = { email: normalizedEmail(input.email), password: input.password }
  if (mode === 'login') {
    const parsed = LoginRequestSchema.safeParse(base)
    return parsed.success ? { kind: 'login', request: parsed.data }
      : { kind: 'invalid', errors: { email: '请核对邮箱和密码格式' } }
  }
  const parsed = RegisterRequestSchema.safeParse({
    ...base, handle: input.handle,
    ...(input.invite.trim() ? { invite: input.invite } : {})
  })
  return parsed.success ? { kind: 'register', request: parsed.data }
    : { kind: 'invalid', errors: { invite: '请核对邀请码格式' } }
}

function credentialFailure(mode: AuthMode, failure: Failure): string {
  if (failure.kind === 'transport') {
    const message = describeFailure(failure)
    return mode === 'register' && failure.reason === 'timeout'
      ? message + '。注册可能已完成，请先尝试登录。' : message
  }
  const { error } = failure
  if (error.kind === 'Unauthenticated' && mode === 'login') return '邮箱或密码不正确'
  if (error.kind === 'Invalid') return '请检查填写的内容'
  if (error.kind === 'Conflict' && mode === 'register') {
    if (error.reason === 'email') return '邮箱已注册'
    if (error.reason === 'handle') return '这个用户名已被占用'
  }
  if (error.kind === 'Forbidden') {
    if (error.reason === 'invite') return '邀请码不可用，请向邀请你的人索取新码'
    if (error.reason === 'banned') return '账号已停用'
  }
  return describeFailure(failure)
}

export function CredentialForm({ mode, policy, onInviteRejected }: Props) {
  const navigate = useNavigate()
  const { state: arrival } = useLocation()
  const [errors, setErrors] = useState<Errors>({})
  const [revealed, setRevealed] = useState(false)
  const [command, setCommand] = useState<CommandState<Actor>>({ kind: 'idle' })
  const current = useRef<AbortController | null>(null)
  useLayoutEffect(() => () => {
    current.current?.abort()
    current.current = null
  }, [])
  const registering = mode === 'register'
  const loading = registering && (policy.kind === 'submitting' || policy.kind === 'idle')
  const required = registering && policy.kind === 'succeeded' && policy.result.inviteRequired
  const showInvite = registering && (required || policy.kind === 'failed')
  const submitting = command.kind === 'submitting'

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (loading || current.current) return
    const form = event.currentTarget
    const data = new FormData(form)
    const input = prepare(mode, {
      email: String(data.get('email') ?? ''),
      password: String(data.get('password') ?? ''),
      handle: registering ? String(data.get('handle') ?? '') : '',
      invite: showInvite ? String(data.get('invite') ?? '') : ''
    }, required)
    if (input.kind === 'invalid') {
      setErrors(input.errors)
      setCommand({ kind: 'idle' })
      const first = Object.keys(input.errors)[0]
      const field = first && form.elements.namedItem(first)
      if (field instanceof HTMLInputElement) field.focus()
      return
    }
    const version = getSessionVersion()
    const controller = new AbortController()
    current.current = controller
    setErrors({})
    setCommand({ kind: 'submitting' })
    const response = input.kind === 'login'
      ? await new LoginAPI(input.request).send(controller.signal)
      : await new RegisterAPI(input.request).send(controller.signal)
    if (controller.signal.aborted || current.current !== controller) return
    current.current = null
    if (version !== getSessionVersion()) {
      setCommand({ kind: 'idle' })
      return
    }
    const outcome = response.kind === 'succeeded' ? humanSession(response.result) : response
    setCommand(outcome)
    if (outcome.kind === 'failed') {
      const { failure } = outcome
      if (registering && failure.kind === 'command' && failure.error.kind === 'Forbidden' &&
          failure.error.reason === 'invite') onInviteRejected()
      return
    }
    setSession({ kind: 'signedIn', actor: outcome.result })
    void navigate(returnPath(arrival), { replace: true })
  }

  function edit(name: keyof Draft) {
    if (errors[name]) setErrors(previous => {
      const remaining = { ...previous }
      delete remaining[name]
      return remaining
    })
    if (command.kind === 'failed') setCommand({ kind: 'idle' })
  }

  function field(name: keyof Draft, label: string, autoComplete: string, hint?: string) {
    const message = errors[name] ?? hint
    return <div>
      <label className="mb-[5px] block text-[13px] font-medium text-muted" htmlFor={'auth-' + name}>{label}</label>
      <div className="relative">
      <input
        className="block h-11 w-full min-w-0 rounded-control border-2 border-edge/30 bg-field px-3 text-text hover:border-edge focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold aria-invalid:border-danger data-[password]:pr-14"
        data-password={name === 'password' || undefined}
        type={name === 'password' && !revealed ? 'password' : 'text'} inputMode={name === 'email' ? 'email' : 'text'}
        name={name} id={'auth-' + name} data-testid={'auth-' + name}
        autoComplete={autoComplete} autoCapitalize={name === 'invite' ? 'characters' : 'none'} spellCheck={false}
        maxLength={name === 'invite' ? 20 : undefined} required={name !== 'invite' || required}
        aria-invalid={!!errors[name]} aria-describedby={message ? 'hint-' + name : undefined}
        onChange={() => edit(name)} />
      {name === 'password' && <button type="button" aria-label="显示密码" aria-pressed={revealed} onClick={() => setRevealed(!revealed)}
        className="absolute inset-y-1 right-1 cursor-pointer rounded-[3px] px-2.5 text-xs text-muted hover:bg-raise hover:text-text focus-visible:outline-2 focus-visible:outline-gold">{revealed ? '隐藏' : '显示'}</button>}
      </div>
      {message && <p id={'hint-' + name} data-testid={errors[name] ? 'field-error-' + name : undefined}
        className={'mt-[5px] text-xs leading-[1.45] ' + (errors[name] ? 'text-danger' : 'text-muted')}>{message}</p>}
    </div>
  }

  return <form noValidate onSubmit={submit} aria-busy={submitting}>
    <fieldset disabled={submitting} className="grid min-w-0 gap-[15px]">
      {field('email', '邮箱', registering ? 'email' : 'username')}
      {registering && field('handle', '用户名', 'nickname', '3–20 位小写字母、数字或下划线，别人用 @ 找你。中文名进园后写在名片上。')}
      {field('password', '密码', registering ? 'new-password' : 'current-password',
        registering ? '8–128 位' : undefined)}
      {showInvite && field('invite', '邀请码', 'off',
        required ? '内测期间凭邀请码注册，向邀请你的人索取。' : '可选填，提交时由服务器确认是否需要邀请码。')}
      <PixelButton tone="primary" className="mt-1 min-h-11! w-full text-[15px]!"
        type="submit" data-testid="auth-submit" pending={submitting} disabled={loading}>
        {loading ? '读取注册设置…' : submitting ? (registering ? '注册中…' : '登录中…') : (registering ? '注册' : '登录')}
      </PixelButton>
    </fieldset>
    {command.kind === 'failed' && <p className="mt-[15px] rounded-md border-l-[3px] border-danger bg-danger/12 px-2.5 py-[7px] text-sm text-danger"
      data-testid="auth-error" role="alert">{credentialFailure(mode, command.failure)}</p>}
  </form>
}
