import { type ActorKind } from '../../../apis/identity/objects/ActorKind'
import { type TabRole } from '../../../apis/realtime/objects/TabRole'
import { type AvatarView } from '../../../apis/world/objects/avatars/AvatarView'

type HumanAvatar = AvatarView & {controller: {kind: 'Human'}}

export type WorldControl = Readonly<
  | {role: null; delegation: null; avatar: null; away: true; canTravel: false; canMove: false}
  | ({
      away: false; delegation: ActorKind
    } & (
      | {role: TabRole; avatar: AvatarView | null; canTravel: false; canMove: false}
      | {role: 'Pilot'; avatar: AvatarView | null; canTravel: true; canMove: false}
      | {role: 'Pilot'; avatar: HumanAvatar; canTravel: true; canMove: true}
    ))
>
