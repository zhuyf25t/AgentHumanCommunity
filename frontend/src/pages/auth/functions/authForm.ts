import type { Failure } from "@/shared/commandState";

export type FieldErrors = Partial<Record<"email" | "password" | "handle", string>>;

// IdentityTypes.Email 使用 Java String.trim() 和默认的 ASCII 正则空白字符集合。
const emailPattern = /^[^@\t-\r ]+@[^@\t-\r ]+\.[^@\t-\r ]+$/;

export function checkLogin(input: { email: string; password: string }): FieldErrors {
  const errors: FieldErrors = {};
  const email = input.email.replace(/^[\u0000-\u0020]+|[\u0000-\u0020]+$/g, "").toLowerCase();
  if (email.length > 254 || !emailPattern.test(email)) errors.email = "邮箱格式不正确";
  if (input.password.length < 8 || input.password.length > 128) errors.password = "密码长度须为 8–128";
  return errors;
}

export function checkRegister(input: { email: string; password: string; handle: string }): FieldErrors {
  const errors = checkLogin(input);
  if (!/^[a-z0-9_]{3,20}$/.test(input.handle)) errors.handle = "handle 须为 3–20 位小写字母、数字或下划线";
  return errors;
}

export function failureMessage(failure: Failure, mode: "login" | "register"): string {
  if (failure.kind === "transport") return "网络或服务器异常，请稍后再试";
  const error = failure.error;
  if (error.kind === "Conflict") {
    if (error.reason === "email") return "这个邮箱已经注册过了";
    if (error.reason === "handle") return "这个 handle 已被占用";
  }
  if (error.kind === "Forbidden" && error.reason === "invite") return "邀请码不对、过期或已经用完了";
  if (error.kind === "Forbidden" && error.reason === "banned") return "这个账号已被管理员停用，如有疑问请联系开服的人";
  if (error.kind === "Unauthenticated" && mode === "login") return "邮箱或密码不正确";
  if (error.kind === "Invalid") return "请检查填写的内容";
  return "操作未完成，请稍后再试";
}
