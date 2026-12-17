export type SchemaNode = { brand?: string } & (
  | { kind: 'ref'; name: string }
  | {
      kind: 'string'; format: 'text' | 'password' | 'uuid' | 'date-time'
      minLength?: number; maxLength?: number; pattern?: string
      utf16Min?: number; utf16Max?: number
    }
  | {
      kind: 'number'; format: 'int32' | 'int64' | 'double'
      minimum?: number; maximum?: number; exclusiveMinimum?: number
    }
  | { kind: 'boolean' }
  | { kind: 'literal'; value: string | boolean }
  | { kind: 'enum'; values: readonly string[] }
  | { kind: 'array'; item: SchemaNode; minItems?: number; maxItems?: number }
  | {
      kind: 'object'; fields: ReadonlyMap<string, SchemaNode>
      required: ReadonlySet<string>
    }
  | { kind: 'oneOf'; tag?: 'kind' | 'role'; cases: readonly SchemaNode[] }
)
