package services.social.api

import cats.effect.IO
import services.social.tables.{MissedRequestTable, SocialInviteReceiptTable}
import services.system.api.{Connection, NoRequestMessage}
import services.system.objects.{CommandError, Timestamp}
import services.world.api.WorldRuntime

/** 每小时回收过期数据。查询时仍分别检查错过记录和搭话回执的有效期。 */
final case class PruneSocialMessage()(using world: WorldRuntime)
    extends NoRequestMessage[Either[CommandError, Unit]]:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    for
      now <- IO.realTimeInstant.map(Timestamp.fromInstant)
      _ <- MissedRequestTable.clearOld(connection, now.plusSeconds(-86400L * world.gameRules.missedKeepDays))
      _ <- SocialInviteReceiptTable.clearOld(connection, now)
    yield Right(())
