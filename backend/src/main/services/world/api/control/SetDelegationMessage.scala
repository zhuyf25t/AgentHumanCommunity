package services.world.api

import cats.effect.IO
import services.identity.objects.{Actor, ActorKind}
import services.realtime.api.{ChangeDelegationMessage, RealtimeRuntime}
import services.system.api.{APIMessage, Connection}
import services.system.objects.{CommandError, ForbiddenReason}
import services.world.objects.*

/** 由主人交出或收回控制权。 */
final case class SetDelegationMessage(actor: Actor, request: DelegationRequest)
    (using world: WorldRuntime, realtime: RealtimeRuntime)
    extends APIMessage[Either[CommandError, AgentGate]]:
  override def plan(connection: Connection): IO[Either[CommandError, AgentGate]] =
    if actor.via != ActorKind.Human then IO.pure(Left(CommandError.Forbidden(ForbiddenReason.HumanOnly)))
    else world.pinArt(connection) *> ChangeDelegationMessage(actor.account.id, request).plan(connection)
