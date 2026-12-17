package services.agent.api

import cats.data.EitherT
import cats.effect.IO
import cats.syntax.all.*
import services.agent.utils.{AgentCircles, AgentRuntime}
import services.social.tables.CircleTable
import services.system.api.{Connection, NoRequestMessage}
import services.system.objects.CommandError
import services.world.api.{GetWorldInfoMessage, WorldRuntime}

/** 启动及订阅丢失时按整圈编号顺序锁定重读，提交后一次安装，不向成员补发提醒。 */
final case class PrimeAgentCirclesMessage()(using runtime: AgentRuntime, world: WorldRuntime)
    extends NoRequestMessage[Either[CommandError, Unit]]:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    (for
      _ <- EitherT(GetWorldInfoMessage().plan(connection))
      snapshot <- EitherT.liftF(world.pinArt(connection))
      old <- EitherT.liftF(runtime.circles.get)
      rows <- EitherT.liftF(CircleTable.liveCircles(connection))
      ids = (old.keySet ++ rows.map(_._1.id)).toList.sortBy(_.toString)
      active <- ids.traverse(id => AgentCircles.refresh(connection, id, snapshot))
      next = active.flatten.map(c => c.id -> c).toMap
      _ <- EitherT.liftF(connection.afterCommit(runtime.circles.set(next)))
    yield ()).value
