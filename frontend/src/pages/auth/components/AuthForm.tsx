import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { ActorSchema, CommunityInfoSchema, LoginRequestSchema, RegisterRequestSchema, type Actor } from "@/infrastructure/contract";
import { getJson, sendJson } from "@/infrastructure/httpClient";
import { checkLogin, checkRegister, failureMessage, type FieldErrors } from "../functions/authForm";
import type { CommandState } from "@/shared/commandState";
import { setSession } from "@/shared/stores/sessionStore";
import "./auth.css";

type Mode = "login" | "register";
type Field = keyof FieldErrors;

export function AuthForm({ mode }: { mode: Mode }) {
  const navigate = useNavigate();
  const registering = mode === "register";
  const [errors, setErrors] = useState<FieldErrors>({});
  const [command, setCommand] = useState<CommandState<Actor>>({ kind: "idle" });
  const pending = useRef(false);
  const active = useRef(true);
  // M6.3：线上开了邀请码注册时，多一个「邀请码」输入框。
  const [inviteRequired, setInviteRequired] = useState(false);
  const [inviteError, setInviteError] = useState(false);

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  useEffect(() => {
    if (!registering) return;
    void getJson("/api/v1/community/info", CommunityInfoSchema).then((result) => {
      if (active.current && result.kind === "succeeded") setInviteRequired(result.result.inviteRequired);
    });
  }, [registering]);

  function edit(name: Field) {
    if (errors[name]) setErrors((previous) => ({ ...previous, [name]: undefined }));
    if (command.kind === "failed") setCommand({ kind: "idle" });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const email = String(data.get("email") ?? "");
    const password = String(data.get("password") ?? "");
    const handle = String(data.get("handle") ?? "");
    const invite = String(data.get("invite") ?? "").trim();
    const checked = registering ? checkRegister({ email, password, handle }) : checkLogin({ email, password });
    setErrors(checked);
    const missingInvite = registering && inviteRequired && invite.length === 0;
    setInviteError(missingInvite);
    if (missingInvite && Object.keys(checked).length === 0) {
      setCommand({ kind: "idle" });
      const input = form.elements.namedItem("invite");
      if (input instanceof HTMLInputElement) input.focus();
      return;
    }
    const firstInvalid = Object.keys(checked)[0];
    if (firstInvalid) {
      setCommand({ kind: "idle" });
      const input = form.elements.namedItem(firstInvalid);
      if (input instanceof HTMLInputElement) input.focus();
      return;
    }

    const body = registering
      ? RegisterRequestSchema.safeParse(invite ? { email, password, handle, invite } : { email, password, handle })
      : LoginRequestSchema.safeParse({ email, password });
    if (!body.success) {
      setCommand({ kind: "failed", failure: { kind: "command", error: { kind: "Invalid", field: "body", reason: "格式不符" } } });
      return;
    }

    pending.current = true;
    setCommand({ kind: "submitting" });
    const result = await sendJson("POST", `/api/v1/identity/${mode}`, body.data, ActorSchema);
    if (!active.current) return;
    pending.current = false;
    setCommand(result);
    if (result.kind === "succeeded") {
      setSession({ kind: "signedIn", actor: result.result });
      void navigate("/", { replace: true });
    }
  }

  function field(name: Field, label: string, type: string, autoComplete: string, hint?: string) {
    const message = errors[name] ?? hint;
    return (
      <div>
        <label className="auth-label" htmlFor={`auth-${name}`}>{label}</label>
        <input
          className="auth-input"
          data-testid={`auth-${name}`}
          id={`auth-${name}`}
          name={name}
          type={type}
          autoComplete={autoComplete}
          autoCapitalize="none"
          spellCheck={false}
          required
          aria-invalid={Boolean(errors[name])}
          aria-describedby={message ? `hint-${name}` : undefined}
          onChange={() => edit(name)}
        />
        {message && (
          <p className={errors[name] ? "auth-field-error" : "auth-hint"} id={`hint-${name}`}
             data-testid={errors[name] ? `field-error-${name}` : undefined}>
            {message}
          </p>
        )}
      </div>
    );
  }

  const submitting = command.kind === "submitting";
  return (
    <main className="auth-page">
      <div className="auth-frame">
        <Link className="auth-back" to="/"><span aria-hidden="true">←</span> 返回世界</Link>
        <section className="auth-panel pixel-panel" aria-labelledby="auth-title">
          <div className="auth-banner" aria-hidden="true">
            <div className="auth-cloud" />
            <div className="auth-gate"><i /><i /><i /></div>
            <div className="auth-tree" />
          </div>
          <div className="auth-content">
            <h1 className="auth-title" id="auth-title">{registering ? "注册账号" : "登录账号"}</h1>
            <form noValidate onSubmit={submit} aria-busy={submitting}>
              <fieldset className="auth-fields" disabled={submitting}>
                {field("email", "邮箱", "email", registering ? "email" : "username")}
                {registering && field("handle", "公开昵称（handle）", "text", "nickname", "3–20 位小写字母、数字或下划线")}
                {field("password", "密码", "password", registering ? "new-password" : "current-password", registering ? "8–128 位" : undefined)}
                {registering && inviteRequired && (
                  <div>
                    <label className="auth-label" htmlFor="auth-invite">邀请码</label>
                    <input className="auth-input" data-testid="auth-invite" id="auth-invite" name="invite" type="text" autoComplete="off"
                      autoCapitalize="characters" spellCheck={false} maxLength={20} aria-invalid={inviteError}
                      onChange={() => { setInviteError(false); if (command.kind === "failed") setCommand({ kind: "idle" }); }} />
                    <p className={inviteError ? "auth-field-error" : "auth-hint"}>{inviteError ? "请填写邀请码" : "内测期间凭邀请码注册，向邀请你的人要"}</p>
                  </div>
                )}
                <button className="auth-submit pixel-button" type="submit" data-testid="auth-submit">
                  {submitting ? (registering ? "注册中…" : "登录中…") : (registering ? "注册" : "登录")}
                </button>
              </fieldset>
              {registering && (
                <p className="auth-privacy" data-testid="auth-privacy">
                  我们保存你的邮箱（只用于登录，不公开）、名片与聊天消息。昵称、名片和你在世界里的位置其他人看得到。
                  注册即表示你同意<Link to="/terms" data-testid="auth-terms">使用约定</Link>和<Link to="/privacy" data-testid="auth-privacy-link">隐私说明</Link>。
                </p>
              )}
              {command.kind === "failed" && (
                <p className="auth-error" data-testid="auth-error" role="alert">{failureMessage(command.failure, mode)}</p>
              )}
            </form>
            <p className="auth-switch">
              {registering ? "已有账号？" : "还没有账号？"} <Link to={registering ? "/login" : "/register"}>{registering ? "登录" : "注册"}</Link>
            </p>
          </div>
        </section>
      </div>
    </main>
  );
}
