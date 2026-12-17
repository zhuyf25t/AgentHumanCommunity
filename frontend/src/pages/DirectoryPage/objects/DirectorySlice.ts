import { type DirectoryPage } from '../../../apis/profile/objects/apiTypes/DirectoryPage'
import { type DirectorySearchTerm } from '../../../apis/profile/objects/apiTypes/DirectorySearchTerm'

export type DirectorySlice = {
  number: number
  q?: DirectorySearchTerm
  data: DirectoryPage
}
