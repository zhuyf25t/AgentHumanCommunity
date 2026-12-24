import type {
  CircleId, ConversationId, GroupId, AskId, ModelAction, BodyInput, DoInput,
  ModelInputs, AvatarRevision, Tile, CardAbout, Handle
} from '../generated/contracts.js'
import type { AgentRequest } from '../objects/AgentRequest.js'

type Reject<A, B> = A extends B ? false : true
type Accept<A, B> = A extends B ? true : false
type Assert<T extends true> = T

type Separated = [
  Assert<Reject<CircleId, ConversationId>>,
  Assert<Reject<ConversationId, AskId>>,
  Assert<Reject<GroupId, CircleId>>,
  Assert<Reject<CircleId, ModelInputs['ahc_say']['to']>>,
  Assert<Reject<ConversationId, ModelInputs['ahc_answer']['to']>>,
  Assert<Reject<AskId, GroupId>>,
  Assert<Reject<Handle, CardAbout>>,
  Assert<Reject<CircleId, ModelInputs['ahc_history']['conversation']>>,
  Assert<Reject<ConversationId, Extract<BodyInput,{mode:'stay'}>['circle']>>
]

type Shape = [
  Assert<Reject<{ mode:'idle' }, BodyInput>>,
  Assert<Reject<{ mode:'goto', expected: AvatarRevision, target:string }, BodyInput>>,
  Assert<Accept<{ mode:'goto', expected: AvatarRevision, target:Tile }, BodyInput>>,
  Assert<Reject<{ tool:'world.enter' }, DoInput>>,
  Assert<Accept<{ tool:'world.atlas' }, DoInput>>,
  Assert<Reject<{ tool:'self.card' }, DoInput>>,
  Assert<Reject<{ kind:'Promote', to:Handle }, ModelAction>>,
  Assert<Reject<{ tool:'agent.act', action:{ kind:'Body', mode:{kind:'Idle'} } }, AgentRequest>>,
  Assert<Reject<{ expected:AvatarRevision, entrance:{x:string, y:number} }, ModelInputs['ahc_use_portal']>>
]
