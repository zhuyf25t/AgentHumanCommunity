import { type AskAnswerRequest } from '../../src/objects/agent/apiTypes/AskAnswerRequest'
import { ChoiceIndexSchema } from '../../src/objects/agent/apiTypes/ChoiceIndex'
import { type OwnerAsk } from '../../src/objects/agent/OwnerAsk'
import { type ConversationId } from '../../src/objects/chat/ConversationId'
import { type MessageSeq } from '../../src/objects/chat/MessageSeq'
import { MessageSchema, type Message } from '../../src/objects/chat/Message'
import { type ReportRequest } from '../../src/objects/community/apiTypes/ReportRequest'
import { type GlobalLineId } from '../../src/objects/community/GlobalLineId'
import { type GlobalLine } from '../../src/objects/community/GlobalLine'
import { type AccountId } from '../../src/objects/identity/AccountId'
import { type Actor } from '../../src/objects/identity/Actor'
import { type ActorKind } from '../../src/objects/identity/ActorKind'
import { type Handle } from '../../src/objects/identity/Handle'
import { type LoginRequest } from '../../src/objects/identity/apiTypes/LoginRequest'
import { type DirectoryPage } from '../../src/objects/profile/apiTypes/DirectoryPage'
import { type PilotLeaseId } from '../../src/objects/realtime/PilotLeaseId'
import { type ServerFrame } from '../../src/objects/realtime/apiTypes/ServerFrame'
import { JoinCircleAPI } from '../../src/apis/social/JoinCircleAPI'
import { type CircleMembershipRequest } from '../../src/objects/social/apiTypes/CircleMembershipRequest'
import { type CircleId } from '../../src/objects/social/CircleId'
import { type Invitation } from '../../src/objects/social/Invitation'
import { type Timestamp } from '../../src/objects/system/Timestamp'
import { EnterWorldAPI } from '../../src/apis/world/EnterWorldAPI'
import { type Tile } from '../../src/objects/world/Tile'
import { type EnterWorldRequest } from '../../src/objects/world/apiTypes/EnterWorldRequest'
import { type WalkSeq } from '../../src/objects/world/WalkSeq'
import { type ChatState } from '../../src/pages/objects/chat/ChatState'
import { useWorldConnection } from '../../src/pages/hooks/world/useWorldConnection'
import { type LiveWorld } from '../../src/pages/objects/world/LiveWorld'
import { type BigMapState } from '../../src/pages/WorldPage/objects/BigMapState'
import { type ReportSelection } from '../../src/pages/WorldPage/objects/ReportSelection'
import { type WorldControl } from '../../src/pages/WorldPage/objects/WorldControl'
import { type BrowserRequest } from '../../src/system/api/BrowserRequest'
import { type Outcome } from '../../src/system/api/Outcome'
import { sendRequest } from '../../src/system/api/sendRequest'

declare const agentKind: ActorKind
declare const user:AccountId,other:AccountId,conv:ConversationId,circle:CircleId,cursor:MessageSeq,token:PilotLeaseId,lineId:GlobalLineId,req:EnterWorldRequest,tile:Tile,live:LiveWorld,seq:WalkSeq,time:Timestamp,msg:Message,handle:Handle,line:GlobalLine,join:CircleMembershipRequest;
declare const failed:Extract<Outcome<Actor>,{kind:"failed"}>;
declare const twoOptions:OwnerAsk & {options:readonly ["A","B"]};

// @ts-expect-error A4 · 必须由编译器拒绝
const badFrame: ServerFrame = {kind:"RoleChanged",role:"Monitor",lease:token} // A4
// @ts-expect-error A5 · 必须由编译器拒绝
const badPilot: ServerFrame = {kind:"RoleChanged",role:"Pilot"} // A5
// @ts-expect-error A6 · 必须由编译器拒绝
const mixedReport: ReportRequest = {account:user,lineId,reason:"x"} // A6
// @ts-expect-error A7 · 必须由编译器拒绝
new EnterWorldAPI(req) // A7
// @ts-expect-error A8 · 必须由编译器拒绝
const badGet: BrowserRequest = {method:"GET",path:"/api/v1/chat/history",body:"{}"} // A8
// @ts-expect-error A9 · 必须由编译器拒绝
const incorrect: Actor = failed.result // A9
// @ts-expect-error A10 · 必须由编译器拒绝
const closedMap: BigMapState = {kind:"closed",zoom:1,selected:tile} // A10
// @ts-expect-error A11 · 必须由编译器拒绝
const wrongChat:ChatState = {view:"requests",open:conv,expanded:true,global:false,histories:new Map()} // A11
// @ts-expect-error B1 · 必须由编译器拒绝
const monitor: LiveWorld = {...live,connection:{kind:"live",view:"world",role:"Monitor"},lease:token} // B1
// @ts-expect-error B2 · 必须由编译器拒绝
const absent: LiveWorld = {...live,connection:{kind:"live",view:"world",role:"Pilot"},lease:null} // B2
// @ts-expect-error B3 · 必须由编译器拒绝
const stale: LiveWorld = {...live,connection:{kind:"lost",retryInMs:10},lease:token,resolvedThrough:seq} // B3
// @ts-expect-error B4 · 必须由编译器拒绝
const impossible: WorldControl = {role:"Monitor",delegation:agentKind,avatar:null,away:false,canTravel:true,canMove:true} // B4
// @ts-expect-error B5 · 必须由编译器拒绝
const portal: BrowserRequest = {method:"POST",path:"/api/v1/world/portal",body:"{}"} // B5
// @ts-expect-error B6 · 必须由编译器拒绝
const wrongMethod: BrowserRequest = {method:"GET",path:"/api/v1/world/portal"} // B6
// @ts-expect-error B7 · 必须由编译器拒绝
sendRequest({method:"POST",path:"/api/v1/identity/login",body:"{}"},200,MessageSchema) // B7
// @ts-expect-error B8 · 必须由编译器拒绝
sendRequest({method:"GET",path:"/api/v1/chat/history"},204) // B8
// @ts-expect-error B9 · 必须由编译器拒绝
useWorldConnection({view:"home",accountId:user,session:1,beforeRetry:async()=>true}).takeOver() // B9
// @ts-expect-error C1 · 必须由编译器拒绝
const timed: Invitation = {from:user,to:other,subject:{kind:"ToCircle",circle},expiresAt:time} // C1
// @ts-expect-error C3 · 必须由编译器拒绝
const badDirectory: DirectoryPage = {cards:[],next:handle} // C3
// C5 · 此值的结构合法，交给运行时边界验证
const choice: AskAnswerRequest = {ask:twoOptions.id,choice:ChoiceIndexSchema.parse(3)} // C5
// C6 · 此值的结构合法，交给运行时边界验证
const excess = {...join,extra:42}; new JoinCircleAPI(excess) // C6
// @ts-expect-error C7 · 必须由编译器拒绝
const emptyLogin: LoginRequest={email:"",password:""} // C7
// @ts-expect-error C8 · 必须由编译器拒绝
const explicit:ServerFrame = {kind:"RoleChanged",role:"Monitor",lease:undefined} // C8
// @ts-expect-error C9 · 必须由编译器拒绝
const badSelection:ReportSelection={kind:"line",lineId:user} // C9
const okRole:ServerFrame={kind:"RoleChanged",role:"Pilot",lease:token} // D1
const okReport:ReportRequest={account:user,reason:"test"} // D2
new EnterWorldAPI(token,req) // D3
const okChat:ChatState={view:"requests",open:null,expanded:true,global:false,histories:new Map()} // D4
