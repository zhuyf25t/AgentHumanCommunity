import { type DirectoryPage } from '@/objects/profile/apiTypes/DirectoryPage'
import { type DirectorySearchTerm } from '@/objects/profile/apiTypes/DirectorySearchTerm'

export type DirectorySlice = {
  number: number
  q?: DirectorySearchTerm
  data: DirectoryPage
}
