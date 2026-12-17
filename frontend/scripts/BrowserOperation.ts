import type { SchemaNode } from './SchemaNode'

export type BrowserOperation = {
  service: string
  operationId: string
  method: 'GET' | 'POST' | 'PUT'
  path: `/api/v1/${string}`
  pilot: 'none' | 'human'
  parameters: readonly {
    location: 'path' | 'query'
    name: string
    required: boolean
    schema: SchemaNode
  }[]
  body?: SchemaNode
  success: { status: 200; schema: SchemaNode } | { status: 204 }
}
