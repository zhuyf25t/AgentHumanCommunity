import type { Decoded } from './contracts.js'
type Validator<T> = { (value: unknown): value is T, errors?: Array<{ instancePath: string, keyword: string, message: string, params: Record<string,unknown> }> | null }
declare const validators: { [K in keyof Decoded]: Validator<Decoded[K]> }
export = validators
