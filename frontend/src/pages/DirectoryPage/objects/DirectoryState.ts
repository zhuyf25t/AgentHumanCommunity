import { type Handle } from '../../../apis/identity/objects/Handle'
import { type DirectorySearchTerm } from '../../../apis/profile/objects/apiTypes/DirectorySearchTerm'
import { type DirectorySlice } from './DirectorySlice'
import { type Failure } from '../../../platform/http/Failure'

export type DirectoryState =
  | { kind: "editing"; page: DirectorySlice | null }
  | { kind: "loading"; page: DirectorySlice | null; number: number; q?: DirectorySearchTerm; after?: Handle }
  | { kind: "failed"; page: DirectorySlice | null; number: number; q?: DirectorySearchTerm; after?: Handle; failure: Failure }
  | { kind: "ready"; page: DirectorySlice }
