/** @import { LocalSettings } from './objects/LocalSettings.js' */
/** @import { AgentRequest } from './objects/AgentRequest.js' */
/** @import { AgentReply } from './objects/AgentReply.js' */
/** @import { AgentDigest, AgentView, AgentAction, InviteBrief } from './generated/contracts.js' */
/** @import { Position } from './receipt.mjs' */
/** @typedef {{digest: AgentDigest, receipts: string[]}} Batch */
/** @typedef {Extract<AgentReply, {ok:false}>} Failure */
import { EventEmitter } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import { callAgent } from './client.mjs'
import { profileSummary } from './disclosure.mjs'
import { inspectRelease } from './distribution.mjs'
import { checkedDigest, checkedView, commitCursor, confirmed, receivePosition } from './receipt.mjs'
import { eventText, failureText, inline, viewText } from './render.mjs'
import { SetupError, syncSettings } from './setup.mjs'
import { assertCurrent, existingSettings, withLock } from './storage.mjs'
import { decode } from './validation.mjs'

const heartbeat = 20_000
const syncInterval = 600_000
const freshFor = 2_000

export class WatchError extends Error {}

/** @param {InviteBrief} invite */
function identity(invite) {
  return invite.kind + '/' + invite.from + '/' + (invite.kind === 'ToCircle' ? invite.circle : '')
}

/** @param {AgentDigest} digest @param {LocalSettings} settings @param {boolean} firstOpen
 *  @returns {AgentAction[]} */
export function autoActions(digest, settings, firstOpen) {
  /** @type {AgentAction[]} */
  const actions = []
  const { view } = digest
  const policy = settings.rights?.autoAccept ?? 'Never'
  const handled = new Set()
  if (!digest.gap && policy !== 'Never') {
    for (const { event } of digest.events) {
      if (event.kind !== 'Invited') continue
      const id = identity(event.invite)
      const invite = view.invites.find(item => identity(item) === id)
      if (!invite || handled.has(id)) continue
      handled.add(id)
      if (invite.kind === 'ToCircle') {
        const tie = view.nearby.find(player => player.handle === invite.from)?.tie
        if (policy === 'Everyone' || tie === 'Friend' || tie === 'TempFriend') {
          actions.push({ kind: 'Answer', to: { kind: 'ToCircle', circle: invite.circle }, accept: true })
        }
      } else if (policy === 'Everyone' && invite.kind === 'Acquaint' && invite.expiresInSec > 0) {
        actions.push(decode('AgentAction', { kind: 'Answer', to: '@' + invite.from, accept: true }))
      }
    }
  }
  if (firstOpen && view.me?.body.kind === 'Idle' && settings.autoBody !== 'off') {
    actions.push({ kind: 'Body', expected: view.me.revision,
      mode: settings.autoBody === 'wander' ? { kind: 'Wander' } : { kind: 'SeekCrowd' } })
  }
  return actions
}

class Session {
  /** @type {Batch[]} */
  pending = []
  /** @type {AgentView|null} */
  view = null
  observed = 0
  open = false
  firstOpen = true
  manual = false
  firstDelivery = true
  nextSync = 0
  retryAt = 0
  backoff = 500
  abort = new AbortController()
  /** @type {Set<string>} */
  answered = new Set()

  /** @param {LocalSettings} settings @param {Position} initial */
  constructor(settings, initial) {
    this.settings = settings
    this.received = initial
    this.delivered = confirmed(initial)
  }

  /** @param {AgentView} view */
  observe(view) {
    this.view = checkedView(view)
    this.observed = Date.now()
  }

  pause() {
    this.open = false
    this.firstOpen = true
    this.manual = false
    this.view = null
  }

  get full() {
    return this.pending.length >= 48 || this.pending.reduce((n, batch) => n + batch.digest.events.length, 0) >= 800
  }
}

/** @param {AgentAction} action */
function autoLabel(action) {
  if (action.kind === 'Body') return '自动起步 ' + action.mode.kind
  if (action.kind === 'Answer') {
    if (typeof action.to === 'string') return '自动接受搭话 ' + inline(action.to)
    if (action.to.kind === 'ToCircle') return '自动接受入圈 ' + action.to.circle
  }
  throw new Error('不允许的自动操作。')
}

/** @param {Batch} batch */
function empty(batch) {
  return !batch.digest.gap && !batch.digest.events.length && !batch.receipts.length
}

export class Watch {
  #stop = new AbortController()
  #change = new EventEmitter()
  #taking = false
  #activated = false
  #manualBeforeStart = false
  #captured = 0
  #notice = ''
  /** @type {Promise<void>|null} */
  #worker = null
  /** @type {Session|null} */
  #session = null
  /** @type {Set<string>} */
  #revoked = new Set()

  /** @param {string} home */
  constructor(home) {
    this.home = home
  }

  /** @param {AbortSignal} signal */
  async start(signal) {
    if (this.#worker) return
    const lifetime = AbortSignal.any([this.#stop.signal, signal])
    this.#worker = withLock(this.home, 'wait', () => this.#run(lifetime)).catch(() => {
      if (!lifetime.aborted) this.#status('无法取得等待锁，请检查目录权限并结束另一处等待。')
    }).finally(() => {
      this.#session?.abort.abort()
      this.#session = null
      this.#change.emit('change')
    })
  }

  async stop() {
    this.#stop.abort()
    await this.#worker
  }

  // A model can explicitly set Idle before the first ahc_wait, or while a
  // new observation is in flight. Respect that decision until the next gate.
  manualBody() {
    if (this.#session) this.#session.manual = true
    else this.#manualBeforeStart = true
  }

  /** @param {string} message */
  #status(message) {
    this.#notice = message
    this.#change.emit('change')
  }

  /** @param {Session} state */
  #retire(state) {
    this.#revoked.add(state.settings.generation)
    state.abort.abort()
    state.pause()
    state.pending.length = 0
    if (this.#session === state) this.#session = null
    this.#status('凭证已失效，已停止此绑定的请求，请重新配对。')
  }

  /** @param {Session} state @param {Failure} failure */
  #failed(state, failure) {
    if (failure.status === 401) {
      this.#retire(state)
      return
    }
    if (failure.status === 423 || failure.blockers?.includes('HumanControl')) state.pause()
    const delay = failure.status === 429 ? Math.max(1, failure.retryAfterMs ?? heartbeat)
      : failure.status === 423 || failure.status === 409 ? heartbeat : state.backoff
    state.retryAt = Math.max(state.retryAt, Date.now() + delay)
    state.backoff = Math.min(heartbeat, state.backoff * 2)
    this.#status(failureText(failure))
  }

  /** @param {Session} state @param {AgentRequest} request @param {AbortSignal} signal */
  async #send(state, request, signal) {
    const active = AbortSignal.any([signal, state.abort.signal, this.#stop.signal])
    active.throwIfAborted()
    const reply = await callAgent(this.home, request, active, state.settings.generation)
    active.throwIfAborted()
    if (!reply.ok) this.#failed(state, reply)
    return reply
  }

  /** @param {AbortSignal} signal */
  async #run(signal) {
    while (!signal.aborted) {
      try {
        const settings = await existingSettings(this.home)
        if (this.#session && this.#session.settings.generation !== settings?.generation) {
          this.#session.abort.abort()
          this.#session = null
          this.#status('')
        }
        if (!settings || this.#revoked.has(settings.generation)) {
          this.#status(!settings ? '尚未接入，请先执行 setup。' : '凭证已失效，请重新配对。')
          await sleep(5000, undefined, { signal })
          continue
        }
        const state = this.#session ?? new Session(settings, await receivePosition(this.home, settings.generation))
        this.#session = state
        if (this.#manualBeforeStart) {
          state.manual = true
          this.#manualBeforeStart = false
        }
        state.settings = settings
        if (Date.now() < state.retryAt) {
          await sleep(Math.min(heartbeat, state.retryAt - Date.now()), undefined, { signal })
          continue
        }
        if (Date.now() >= state.nextSync) {
          state.nextSync = Date.now() + syncInterval
          try {
            const synced = await syncSettings(this.home, signal)
            if (synced.generation !== settings.generation) continue
            state.settings = synced
          } catch (error) {
            signal.throwIfAborted()
            if (error instanceof SetupError && error.status === 401) {
              this.#retire(state)
              continue
            }
            if (error instanceof SetupError && error.status === 429) {
              const retry = Math.max(1, error.retryAfterMs ?? heartbeat)
              state.retryAt = Date.now() + retry
              state.nextSync = state.retryAt
              this.#status(`问卷同步受限，至少等待 ${retry} 毫秒后再试。`)
              continue
            }
            // Keep the last confirmed permissions, including the absence of an answer.
          }
        }
        if (!state.open || state.full || !this.#activated) {
          if (!await this.#gate(state, signal)) continue
          if (state.full || !this.#activated) {
            await this.#waitFor('resume', heartbeat, signal)
            continue
          }
        }
        const start = Date.now()
        await this.#poll(state, signal)
        // Protect against a server returning immediate empty snapshots continuously.
        if (Date.now() - start < 50) await sleep(50, undefined, { signal })
      } catch {
        if (signal.aborted) return
        if (this.#session?.abort.signal.aborted) continue
        this.#status('等待暂时中断，请核对本地配置、cursor.json 和服务版本。未交付的事件会重试。')
        const delay = this.#session?.backoff ?? 5000
        if (this.#session) this.#session.backoff = Math.min(heartbeat, delay * 2)
        await sleep(delay, undefined, { signal })
      }
    }
  }

  /** @param {Session} state @param {AbortSignal} signal */
  async #gate(state, signal) {
    const gate = await this.#send(state, { tool: 'agent.gate' }, signal)
    if (!gate.ok || gate.tool !== 'agent.gate') return false
    if (gate.value.blockers.length) {
      state.pause()
      state.retryAt = Date.now() + heartbeat
      this.#status(gate.value.blockers.includes('HumanControl') ? '主人已接管，等待重新授权。' : 'Agent 尚未在线，等待托管开放。')
      return false
    }
    if (!state.open || gate.value.presence.scene !== state.view?.me?.scene ||
        (state.view?.me && gate.value.presence.revision !== state.view.me.revision)) {
      const look = await this.#send(state, { tool: 'agent.look' }, signal)
      if (!look.ok || look.tool !== 'agent.look') return false
      state.observe(look.value)
      state.open = true
      this.#status('')
    }
    return true
  }

  /** @param {Session} state @param {AgentDigest} digest @param {AbortSignal} signal */
  async #reflex(state, digest, signal) {
    /** @type {string[]} */
    const receipts = []
    const { settings } = state
    let view = digest.view
    state.observe(view)
    const active = new Set(view.invites.map(identity))
    for (const old of state.answered) if (!active.has(old)) state.answered.delete(old)
    const launch = state.firstOpen && !state.manual && !!view.me
    if (view.me) state.firstOpen = false
    const candidates = autoActions(digest, settings, false)
    if (digest.gap || launch || candidates.length) {
      // Recheck invitations and body revision immediately before deciding.
      const fresh = await this.#send(state, { tool: 'agent.look' }, signal)
      if (!fresh.ok || fresh.tool !== 'agent.look' || !state.open) {
        receipts.push('未能复核现场，本轮未自动操作。')
        return receipts
      }
      view = fresh.value
      state.observe(view)
    }
    const originalRevision = view.me?.revision
    const actions = autoActions({ ...digest, view }, settings, launch)
    for (const action of actions) {
      if (!state.open || Date.now() < state.retryAt || !state.view) break
      if (action.kind === 'Answer') {
        const to = action.to
        const invitation = state.view.invites.find(invite => typeof to === 'string'
          ? invite.kind === 'Acquaint' && '@' + invite.from === to
          : to.kind === 'ToCircle' && invite.kind === 'ToCircle' && invite.circle === to.circle)
        if (!invitation || state.answered.has(identity(invitation))) continue
        const original = view.invites.find(invite => identity(invite) === identity(invitation))
        if (!original) continue
        if (settings.rights?.autoAccept === 'FriendsOnly') {
          const tie = state.view.nearby.find(player => player.handle === invitation.from)?.tie
          if (tie !== 'Friend' && tie !== 'TempFriend') continue
        }
        state.answered.add(identity(invitation))
      } else if (action.kind === 'Body') {
        if (state.manual || state.view.me?.body.kind !== 'Idle' || state.view.me.revision !== originalRevision) continue
      } else continue
      const reply = await this.#send(state, { tool: 'agent.act', action }, signal)
      if (!reply.ok) {
        receipts.push(autoLabel(action) + ' · ' + failureText(reply))
        break
      }
      if (reply.tool !== 'agent.act') throw new Error('动作回执类型错误。')
      receipts.push(autoLabel(action) + ' · 服务器已确认')
      if (state.open) state.observe(reply.value)
    }
    return receipts
  }

  /** @param {Session} state @param {AbortSignal} signal */
  async #poll(state, signal) {
    const reply = await this.#send(state, { tool: 'agent.wait', ...state.received, timeout: state.firstOpen && state.view?.me ? 0 : 20 }, signal)
    if (!reply.ok || reply.tool !== 'agent.wait') return
    const digest = checkedDigest(state.received, reply.value)
    state.backoff = 500
    this.#notice = ''
    const receipts = state.open ? await this.#reflex(state, digest, signal) : []
    if (this.#session !== state || signal.aborted) return
    const batch = { digest, receipts }
    const tail = state.pending.at(-1)
    if (state.pending.length > this.#captured && tail && empty(batch) && empty(tail) && tail.digest.epoch === digest.epoch) state.pending.pop()
    state.pending.push(batch)
    state.received = { epoch: digest.epoch, after: digest.cursor }
    this.#change.emit('change')
  }

  /** @param {'resume'|'change'} name @param {number} ms @param {AbortSignal} signal @returns {Promise<void>} */
  #waitFor(name, ms, signal) {
    signal.throwIfAborted()
    return new Promise(resolve => {
      const done = () => {
        clearTimeout(timer)
        this.#change.off(name, done)
        signal.removeEventListener('abort', done)
        resolve()
      }
      const timer = setTimeout(done, ms)
      this.#change.once(name, done)
      signal.addEventListener('abort', done, { once: true })
    })
  }

  /** @param {Session} state @param {AbortSignal} signal */
  async #introduction(state, signal) {
    const summary = await profileSummary(this.home).catch(() => '本地资料不可读，请检查 profile.json 和资料目录。')
    const timeout = AbortSignal.any([signal, AbortSignal.timeout(2000)])
    const release = await inspectRelease(this.home, state.settings.server, timeout)
      .then(diff => diff ? '有可用更新，请在交接后运行 update 并重启。' : '当前未发现可用更新。')
      .catch(() => '未能核实工具版本，请运行 doctor。')
    return summary + '\n' + release
  }

  /** @param {number} timeoutSeconds @param {AbortSignal} signal @param {(text: string) => Promise<void>} deliver */
  async take(timeoutSeconds, signal, deliver) {
    if (!Number.isInteger(timeoutSeconds) || timeoutSeconds < 0 || timeoutSeconds > 25) throw new Error('等待时间须为 0 至 25 秒的整数。')
    if (this.#taking) throw new WatchError('已有一个消费者正在等待。')
    const current = AbortSignal.any([signal, this.#stop.signal])
    current.throwIfAborted()
    this.#taking = true
    this.#activated = true
    this.#change.emit('resume')
    try {
      if (!this.#worker) await this.start(this.#stop.signal)
      const deadline = Date.now() + timeoutSeconds * 1000
      while (!this.#notice && !this.#session?.pending.some(batch => !empty(batch)) && Date.now() < deadline) {
        await this.#waitFor('change', deadline - Date.now(), current)
        current.throwIfAborted()
      }
      const state = this.#session
      if (!state || !state.open) {
        if (this.#notice) throw new WatchError(this.#notice)
        await deliver('正在核对接入和托管状态，请稍后再等。')
        return
      }
      if (this.#notice && !state.pending.length) throw new WatchError(this.#notice)
      const active = AbortSignal.any([current, state.abort.signal])
      try {
        await this.#deliver(state, active, deliver)
      } catch (error) {
        if (state.abort.signal.aborted && this.#notice) throw new WatchError(this.#notice)
        throw error
      }
    } finally {
      this.#captured = 0
      this.#taking = false
      if (!this.#session?.full) this.#change.emit('resume')
    }
  }

  /** @param {Session} state @param {AbortSignal} signal @param {(text: string) => Promise<void>} deliver */
  async #deliver(state, signal, deliver) {
    // Capture a prefix. Appending a batch while the output pipe drains must
    // never advance the commit point or remove that new batch.
    const first = state.pending[0]
    /** @type {Batch[]} */
    const prefix = []
    if (first) {
      prefix.push(first)
      for (const batch of state.pending.slice(1)) {
        if (batch.digest.gap || batch.digest.epoch !== first.digest.epoch || first.digest.gap) break
        prefix.push(batch)
      }
    }
    this.#captured = prefix.length
    const lines = []
    if (state.firstDelivery) lines.push(await this.#introduction(state, signal))
    signal.throwIfAborted()
    if (state.open && state.view && Date.now() - state.observed > freshFor && Date.now() < state.retryAt) {
      lines.push('注意，服务端正在等待重试，下方为旧读数。')
    } else if (state.open && state.view && Date.now() - state.observed > freshFor) {
      const fresh = await this.#send(state, { tool: 'agent.look' }, signal)
      if (fresh.ok && fresh.tool === 'agent.look' && state.open) state.observe(fresh.value)
      else lines.push('注意，无法刷新观察，下方为旧读数。')
    }
    const view = state.view
    if (!state.open || !view) {
      signal.throwIfAborted()
      throw new WatchError(this.#notice || '托管已暂停。')
    }
    if (this.#notice) lines.push(this.#notice)
    const last = prefix.at(-1)
    if (first && last) {
      const merged = { ...last.digest, gap: first.digest.gap, events: prefix.flatMap(batch => batch.digest.events) }
      lines.push(await eventText(this.home, state.settings.generation, merged, view))
      for (const batch of prefix) lines.push(...batch.receipts)
    } else lines.push('暂无新事件。')
    lines.push(viewText(view))
    await assertCurrent(this.home, state.settings.generation)
    signal.throwIfAborted()
    if (!state.open) throw new WatchError(this.#notice || '托管已暂停。')
    await deliver(lines.join('\n'))
    signal.throwIfAborted()
    if (last) {
      await commitCursor(this.home, state.settings.generation, state.delivered, last.digest, signal)
      state.delivered = { epoch: last.digest.epoch, after: last.digest.cursor }
      state.pending.splice(0, prefix.length)
    }
    state.firstDelivery = false
  }
}
