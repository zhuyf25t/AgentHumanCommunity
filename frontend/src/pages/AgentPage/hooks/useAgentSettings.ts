import { useCallback, useEffect, useRef, useState } from "react"
import type { AgentSettings } from "../../../apis/agent/objects/settings/AgentSettings"
import type { StoredAgentSettings } from "../../../apis/agent/objects/settings/StoredAgentSettings"
import { GetSettingsAPI } from "../../../apis/agent/settings/GetSettingsAPI"
import { PutSettingsAPI } from "../../../apis/agent/settings/PutSettingsAPI"
import type { AccountId } from "../../../apis/identity/objects/AccountId"
import { expireSession, getSessionVersion, isAccount } from "../../../app/session/sessionStore"
import type { CommandState } from "../../../platform/async/CommandState"
import type { Resource } from "../../../platform/async/Resource"

export function useAgentSettings(accountId: AccountId) {
  const [settings, setSettings] = useState<Resource<StoredAgentSettings>>({ kind: "loading" })
  const [save, setSave] = useState<CommandState<void>>({ kind: "idle" })
  const mounted = useRef(false)
  const pending = useRef(false)
  const serial = useRef(0)
  const version = getSessionVersion()
  const active = useCallback(() => mounted.current && isAccount(accountId, version), [accountId, version])

  const reload = useCallback(() => {
    if (!active() || pending.current) return
    const id = ++serial.current
    setSettings({ kind: "loading" })
    void new GetSettingsAPI().send().then(result => {
      if (!active() || id !== serial.current) return
      if (result.kind === "succeeded") {
        setSettings({ kind: "ready", data: result.result })
        return
      }
      const { failure } = result
      if (expireSession(failure, accountId, version)) return
      setSettings(failure.kind === "command" && failure.error.kind === "NotFound" &&
        failure.error.what === "agentSettings" ? { kind: "empty" } : result)
    })
  }, [accountId, active, version])

  useEffect(() => {
    mounted.current = true
    reload()
    return () => {
      mounted.current = false
      pending.current = false
      serial.current++
    }
  }, [reload])

  async function submit(value: AgentSettings) {
    if (!active() || pending.current || (settings.kind !== "ready" && settings.kind !== "empty")) return
    pending.current = true
    const id = ++serial.current
    setSave({ kind: "submitting" })
    const result = await new PutSettingsAPI(value).send()
    if (!active() || serial.current !== id) return
    pending.current = false
    if (result.kind === "succeeded") {
      setSettings({ kind: "ready", data: result.result })
      setSave({ kind: "succeeded", result: undefined })
    } else if (!expireSession(result.failure, accountId, version)) setSave(result)
  }

  function clearFeedback() {
    if (!pending.current) setSave({ kind: "idle" })
  }

  return { settings, save, reload, submit, clearFeedback }
}
