import { type Handle } from '@/objects/identity/Handle'
import { type DirectorySearchTerm } from '@/objects/profile/apiTypes/DirectorySearchTerm'
import { type DirectorySlice } from './DirectorySlice'
import { type Failure } from '@/system/api/Failure'

export type DirectoryState =
  | { kind: "editing"; page: DirectorySlice | null }
  | { kind: "loading"; page: DirectorySlice | null; number: number; q?: DirectorySearchTerm; after?: Handle }
  | { kind: "failed"; page: DirectorySlice | null; number: number; q?: DirectorySearchTerm; after?: Handle; failure: Failure }
  | { kind: "ready"; page: DirectorySlice }
