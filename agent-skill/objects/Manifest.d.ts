import type { SchemaObject } from 'ajv'
import type { ToolInputs, ModelInputs } from '../generated/contracts.js'

export type Tool = {
  name: keyof ToolInputs
  method: 'GET' | 'POST' | 'PUT'
  path: string
  summary: string
  description: string
  auth: 'none' | 'bearer'
  csrf: boolean
  gated: boolean
  input: null | {path: SchemaObject | null, query: SchemaObject | null, body: SchemaObject | null}
  output: SchemaObject | null
  errors: Array<{status: number, kinds: string[]}>
}

export type Manifest = {
  format: 'ahc-tools/1'
  notice: string
  tools: Tool[]
  $defs: Record<string, SchemaObject>
}

export type ModelDescription = {
  name: keyof ModelInputs
  inputSchema: SchemaObject
  description: string
}
