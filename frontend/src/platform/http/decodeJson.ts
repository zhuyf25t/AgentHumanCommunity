import {parseStrictJson} from './parseStrictJson'
import type { z } from 'zod/v3'
import type { Outcome } from './Outcome'
import type { Failure } from './Failure'
import { CommandErrorSchema, commandHttpStatus } from '../../apis/system/objects/CommandError'

export function invalidResponse(): Failure {
  return { kind: 'transport', reason: 'response', message: '服务器响应格式异常' }
}

export function decodeJson<T>(
  contentType: string | null, text: string,
  schema: z.ZodType<T, z.ZodTypeDef, unknown>
): Outcome<T> {
  if (contentType?.split(';', 1)[0]?.trim().toLowerCase() === 'application/json') {
    try {
      const value: unknown = parseStrictJson(text)
      const result = schema.safeParse(value)
      if (result.success) return { kind: 'succeeded', result: result.data }
    } catch {
      // 不回显服务端原文和解析错误。
    }
  }
  return { kind: 'failed', failure: invalidResponse() }
}

export function decodeCommandFailure(
  status: number, contentType: string | null, text: string
): Failure {
  const decoded = decodeJson(contentType, text, CommandErrorSchema)
  if (decoded.kind === 'succeeded' && commandHttpStatus[decoded.result.kind] === status) {
    return { kind: 'command', error: decoded.result }
  }
  return invalidResponse()
}
