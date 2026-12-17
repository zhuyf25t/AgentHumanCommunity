import { type OwnerAsk } from '../../src/apis/agent/objects/owner/OwnerAsk'
import { type ConversationId } from '../../src/apis/chat/objects/ConversationId'
import { MessageSeqSchema, type MessageSeq } from '../../src/apis/chat/objects/MessageSeq'
import { type Message } from '../../src/apis/chat/objects/messages/Message'
import { type GlobalEpoch } from '../../src/apis/community/objects/global/GlobalEpoch'
import { type GlobalLine } from '../../src/apis/community/objects/global/GlobalLine'
import { type AccountId } from '../../src/apis/identity/objects/AccountId'
import { type Actor } from '../../src/apis/identity/objects/Actor'
import { type ActorKind } from '../../src/apis/identity/objects/ActorKind'
import { type Handle } from '../../src/apis/identity/objects/Handle'
import { type PilotLeaseId } from '../../src/apis/realtime/objects/PilotLeaseId'
import { type CircleInviteRequest } from '../../src/apis/social/objects/apiTypes/circles/CircleInviteRequest'
import { type CircleId } from '../../src/apis/social/objects/circles/CircleId'
import { type GroupId } from '../../src/apis/social/objects/groups/GroupId'
import { type Timestamp } from '../../src/apis/system/objects/Timestamp'
import { type Tile } from '../../src/apis/world/objects/Tile'
import { type EnterWorldRequest } from '../../src/apis/world/objects/apiTypes/campus/EnterWorldRequest'
import { type WalkSeq } from '../../src/apis/world/objects/movement/WalkSeq'
import { type LiveWorld } from '../../src/features/world/objects/LiveWorld'
import { type Outcome } from '../../src/platform/http/Outcome'

declare const agentKind: ActorKind
declare const user:AccountId,other:AccountId,conv:ConversationId,circle:CircleId,cursor:MessageSeq,token:PilotLeaseId,epoch:GlobalEpoch,req:EnterWorldRequest,tile:Tile,live:LiveWorld,seq:WalkSeq,time:Timestamp,msg:Message,handle:Handle,line:GlobalLine,invite:CircleInviteRequest;
declare const failed:Extract<Outcome<Actor>,{kind:"failed"}>;
declare const twoOptions:OwnerAsk & {options:readonly ["A","B"]};

// @ts-expect-error A1 · 必须由编译器拒绝
const asAccount: AccountId = conv // A1
// @ts-expect-error A2 · 必须由编译器拒绝
const asGroup: GroupId = circle // A2
// @ts-expect-error A3 · 必须由编译器拒绝
const asWalk: WalkSeq = cursor // A3
// @ts-expect-error C2 · 必须由编译器拒绝
const zeroMsg: Message = {...msg,seq:MessageSeqSchema.parse(0)} // C2
// @ts-expect-error C4 · 必须由编译器拒绝
const negative: GlobalLine = {...line,seq:-1} // C4
const validCursor: MessageSeq=MessageSeqSchema.parse(0) // D5
