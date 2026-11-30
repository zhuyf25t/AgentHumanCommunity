// 底层通信（README §11、lec06 笔记）：统一处理 CSRF 头、响应的运行时校验、CommandError 解码、网络错误。
// 业务代码只拿到 Outcome<T>，从不处理 fetch、状态码或未经校验的 JSON。

import type { ZodType } from "zod";
import { CommandErrorSchema } from "@/infrastructure/contract";
import type { Failure, Outcome } from "@/shared/commandState";

const csrfHeader = { "X-AHC-CSRF": "1" } as const;

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  return text.length === 0 ? null : (JSON.parse(text) as unknown);
}

function transport(message: string): Failure {
  return { kind: "transport", message };
}

async function exchange<T>(input: RequestInfo, init: RequestInit, schema: ZodType<T>): Promise<Outcome<T>> {
  try {
    const response = await fetch(input, { ...init, credentials: "same-origin" });
    const body = await readJson(response);
    if (response.ok) {
      const parsed = schema.safeParse(body);
      return parsed.success
        ? { kind: "succeeded", result: parsed.data }
        : { kind: "failed", failure: transport(`响应不符合契约：${parsed.error.message}`) };
    }
    const error = CommandErrorSchema.safeParse(body);
    return error.success
      ? { kind: "failed", failure: { kind: "command", error: error.data } }
      : { kind: "failed", failure: transport(`HTTP ${response.status}，且错误体不符合契约`) };
  } catch (cause) {
    return { kind: "failed", failure: transport(cause instanceof Error ? cause.message : String(cause)) };
  }
}

export function getJson<T>(path: string, schema: ZodType<T>): Promise<Outcome<T>> {
  return exchange(path, { method: "GET", headers: { Accept: "application/json" } }, schema);
}

export function sendJson<T>(method: "POST" | "PUT", path: string, body: unknown, schema: ZodType<T>): Promise<Outcome<T>> {
  return exchange(
    path,
    {
      method,
      headers: { Accept: "application/json", "Content-Type": "application/json", ...csrfHeader },
      body: JSON.stringify(body),
    },
    schema,
  );
}

export async function postEmpty(path: string): Promise<Outcome<null>> {
  try {
    const response = await fetch(path, {
      method: "POST",
      credentials: "same-origin",
      headers: { Accept: "application/json", ...csrfHeader },
    });
    if (response.ok) {
      if (response.status === 204 && (await response.text()) === "") {
        return { kind: "succeeded", result: null };
      }
      return { kind: "failed", failure: transport("服务器未返回预期的 204 空响应") };
    }
    const error = CommandErrorSchema.safeParse(await readJson(response));
    return error.success
      ? { kind: "failed", failure: { kind: "command", error: error.data } }
      : { kind: "failed", failure: transport(`HTTP ${response.status}，且错误体不符合契约`) };
  } catch (cause) {
    return { kind: "failed", failure: transport(cause instanceof Error ? cause.message : String(cause)) };
  }
}

export async function sendJsonNoContent(path: string, body: unknown): Promise<Outcome<null>> {
  try {
    const response = await fetch(path, {
      method: "POST",
      credentials: "same-origin",
      headers: { Accept: "application/json", "Content-Type": "application/json", ...csrfHeader },
      body: JSON.stringify(body),
    });
    if (response.ok) {
      if (response.status === 204 && (await response.text()) === "") {
        return { kind: "succeeded", result: null };
      }
      return { kind: "failed", failure: transport("服务器未返回预期的 204 空响应") };
    }
    const error = CommandErrorSchema.safeParse(await readJson(response));
    return error.success
      ? { kind: "failed", failure: { kind: "command", error: error.data } }
      : { kind: "failed", failure: transport(`HTTP ${response.status}，且错误体不符合契约`) };
  } catch (cause) {
    return { kind: "failed", failure: transport(cause instanceof Error ? cause.message : String(cause)) };
  }
}

export function postEmptyJson<T>(path: string, schema: ZodType<T>): Promise<Outcome<T>> {
  return exchange(path, { method: "POST", headers: { Accept: "application/json", ...csrfHeader } }, schema);
}
