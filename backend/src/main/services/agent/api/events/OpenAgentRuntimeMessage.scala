package services.agent.api

import cats.effect.{IO, Ref}
import fs2.concurrent.SignallingRef
import services.agent.objects.AgentMailbox
import services.agent.utils.AgentRuntime
import services.identity.objects.AccountId
import services.realtime.objects.DroppedCount
import services.social.objects.{Circle, CircleId}
import services.system.api.{APIMessage, Connection, KeyedLocks, LiveCapable}
import services.system.objects.CommandError

/** 启动时分配一次信箱索引和互斥锁，任务生命周期由 Main 管理。 */
final case class OpenAgentRuntimeMessage(observeMaxWaitSec: Int)
  extends APIMessage[Either[CommandError, AgentRuntime]] with LiveCapable:
  override def plan(connection: Connection): IO[Either[CommandError, AgentRuntime]] =
    if observeMaxWaitSec <= 0 then
      IO.pure(Left(CommandError.Invalid("observeMaxWaitSec", "Expected positive timeout")))
    else for
      boxes <- Ref.of[IO, Map[AccountId, SignallingRef[IO, AgentMailbox]]](Map.empty)
      circles <- Ref.of[IO, Map[CircleId, Circle]](Map.empty)
      dropped <- Ref.of[IO, Option[DroppedCount]](Some(DroppedCount.zero))
      questions <- KeyedLocks.create[AccountId]
    yield Right(new AgentRuntime(observeMaxWaitSec, boxes, circles, dropped, questions))
