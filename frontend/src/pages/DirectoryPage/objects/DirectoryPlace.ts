import { z } from "zod/v3"
import { AccountIdSchema } from "../../../apis/identity/objects/AccountId"
import { HandleSchema } from "../../../apis/identity/objects/Handle"
import { DirectorySearchTermSchema } from "../../../apis/profile/objects/apiTypes/DirectorySearchTerm"

/** 在名片册里翻到的位置。随浏览历史存着，换了账号就不认。 */
export const DirectoryPlaceSchema = z.object({
  owner: AccountIdSchema,
  number: z.number().int().positive(),
  q: DirectorySearchTermSchema.optional(),
  after: HandleSchema.optional()
}).strict()
export type DirectoryPlace = z.output<typeof DirectoryPlaceSchema>
