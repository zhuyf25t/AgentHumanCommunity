export type { Actor, CommandError, GameRules, MapMeta, Tile, WorldInfo } from "../generated/models";
export {
  getApiV1IdentityMe200Response as ActorSchema,
  getApiV1WorldInfoDefaultResponse as CommandErrorSchema,
  getApiV1WorldInfo200Response as WorldInfoSchema,
} from "../generated/validators";
export type { AgentGate, Blocker, ClientFrame, ServerFrame, TabRole } from "../generated/ws/models";
export { clientFrameResponse as ClientFrameSchema, serverFrameResponse as ServerFrameSchema } from "../generated/ws/validators";

export type { RegisterRequest, LoginRequest } from "../generated/models";
export {
  postApiV1IdentityRegisterBody as RegisterRequestSchema,
  postApiV1IdentityLoginBody as LoginRequestSchema,
} from "../generated/validators";
