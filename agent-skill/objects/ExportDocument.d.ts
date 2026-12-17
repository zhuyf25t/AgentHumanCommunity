import type { SchemaObject } from 'ajv'

export type Parameter = {
  in: 'query' | 'header' | 'path' | 'cookie'
  name: string
  required: boolean
  schema: SchemaObject
}
export type Content = { content: { 'application/json': { schema: SchemaObject } } }
export type Operation = {
  tags: string[]
  summary?: string
  description?: string
  parameters?: Parameter[]
  requestBody?: Content
  responses: Record<string, Content>
  security?: Array<Record<string, string[]>>
}
export type PathItem = {
  parameters?: Parameter[]
  get?: Operation
  put?: Operation
  post?: Operation
  delete?: Operation
}
export type ExportDocument = {
  info: { title:string, version:string }
  paths: Record<string, PathItem>
  components: { schemas: Record<string, SchemaObject> }
}
