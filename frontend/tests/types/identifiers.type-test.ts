import { type OwnerAsk } from '../../src/objects/agent/OwnerAsk'
import { type ConversationId } from '../../src/objects/chat/ConversationId'
import { MessageSeqSchema, type MessageSeq } from '../../src/objects/chat/MessageSeq'
import { type Message } from '../../src/objects/chat/Message'
import { type GlobalLineId } from '../../src/objects/community/GlobalLineId'
import { type GlobalLine } from '../../src/objects/community/GlobalLine'
import { type AccountId } from '../../src/objects/identity/AccountId'
import { type Actor } from '../../src/objects/identity/Actor'
import { type ActorKind } from '../../src/objects/identity/ActorKind'
import { type Handle } from '../../src/objects/identity/Handle'
import { type PilotLeaseId } from '../../src/objects/realtime/PilotLeaseId'
import { type CircleId } from '../../src/objects/social/CircleId'
import { type GroupId } from '../../src/objects/social/GroupId'
import { type Timestamp } from '../../src/objects/system/Timestamp'
import { type Tile } from '../../src/objects/world/Tile'
import { type EnterWorldRequest } from '../../src/objects/world/apiTypes/EnterWorldRequest'
import { type WalkSeq } from '../../src/objects/world/WalkSeq'
import { type LiveWorld } from '../../src/pages/objects/world/LiveWorld'
import { type Outcome } from '../../src/system/api/Outcome'

declare const agentKind: ActorKind
declare const user:AccountId,other:AccountId,conv:ConversationId,circle:CircleId,cursor:MessageSeq,token:PilotLeaseId,lineId:GlobalLineId,req:EnterWorldRequest,tile:Tile,live:LiveWorld,seq:WalkSeq,time:Timestamp,msg:Message,handle:Handle,line:GlobalLine;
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
const wrongAuthor: GlobalLine = {...line,from:lineId} // C4
const validCursor: MessageSeq=MessageSeqSchema.parse(0) // D5
