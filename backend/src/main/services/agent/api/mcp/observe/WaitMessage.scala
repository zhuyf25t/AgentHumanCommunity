package services.agent.api

import cats.data.EitherT
import cats.effect.IO
import scala.concurrent.duration.*
import services.agent.objects.AgentDigest
import services.agent.utils.{AgentBuffer, AgentRuntime, WaitSlot}
import services.identity.objects.{Actor, ActorKind}
import services.realtime.api.{GateMessage, RealtimeRuntime}
import services.system.api.{APIMessage, Connection, LiveCapable, Transactions}
import services.system.objects.{CommandError, ForbiddenReason, JsonConventions}
import services.world.api.WorldRuntime

/** 登记在先，闸门短读在后。挂起期间只监听内存信号，随时可以取消并释放本人名额。 */
final case class WaitMessage(
  actor: Actor, after: Long, timeout: Option[Int]
)(using runtime: AgentRuntime, realtime: RealtimeRuntime,
  world: WorldRuntime, tx: Transactions
) extends APIMessage[Either[CommandError, AgentDigest]] with LiveCapable:
  override def plan(connection: Connection): IO[Either[CommandError, AgentDigest]] =
    val account = actor.account.id
    val seconds = timeout.getOrElse(runtime.observeMaxWaitSec)
    def gate = EitherT(tx.run(GateMessage(account, settleOnRead = true))).subflatMap(g =>
      Either.cond(g.blockers.isEmpty, (), CommandError.Paused(g.blockers)))
    if actor.via != ActorKind.Agent then
      IO.pure(Left(CommandError.Forbidden(ForbiddenReason.AgentOnly)))
    else if after < 0L || after > JsonConventions.maxSafeInteger then
      IO.pure(Left(CommandError.Invalid("after", "out of range")))
    else if seconds < 0 || seconds > runtime.observeMaxWaitSec then
      IO.pure(Left(CommandError.Invalid("timeout", "out of range")))
    else for
      start <- IO.monotonic
      box <- runtime.mailbox(account)
      result <- WaitSlot.reserve(box, after, seconds).use {
        case Left(error) => IO.pure[Either[CommandError, AgentDigest]](Left(error))
        case Right(wait) =>
          val pause = wait match
            case None => EitherT.rightT[IO, CommandError](())
            case Some(listen) => gate.flatMap(_ => EitherT.liftF(
              IO.monotonic.flatMap(now => listen(seconds.seconds - (now - start)))))
          (for
            _ <- pause
            _ <- gate
            mail <- EitherT.liftF(box.get)
            (cursor, gap, events) = AgentBuffer.after(mail, after)
            digest <- EitherT(tx.run(ReadAgentDigestMessage(actor, cursor, gap, events)))
          yield digest).value
      }
    yield result
