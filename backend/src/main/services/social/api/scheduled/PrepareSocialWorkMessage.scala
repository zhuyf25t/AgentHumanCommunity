package services.social.api

import cats.effect.IO
import services.chat.tables.MessageTable
import services.social.objects.SocialWork
import services.social.tables.{CircleTable, GroupTable, InvitationTable}
import services.system.api.{Connection, NoRequestMessage}
import services.system.objects.{CommandError, Timestamp}
import services.world.api.WorldRuntime

/** 只读候选编号。聊天表批量查询足龄固定圈的最后发言，结算时再锁定每个候选。 */
final case class PrepareSocialWorkMessage()(using world: WorldRuntime)
    extends NoRequestMessage[Either[CommandError, SocialWork]]:
  override def plan(connection: Connection): IO[Either[CommandError, SocialWork]] =
    val rules = world.gameRules
    for
      now <- IO.realTimeInstant.map(Timestamp.fromInstant)
      cutoff = now.plusSeconds(-3600L * rules.settledIdleExpireHours)
      expired <- CircleTable.expiredProposals(connection, now)
      older <- CircleTable.oldSettled(connection, cutoff)
      latest <- MessageTable.lastMessageAt(connection, older.map(_._2))
      silent = older.collect { case (id, chat) if !latest.get(chat).exists(cutoff.isBefore) => id }
      groups <- GroupTable.due(connection, now)
      recipients <- InvitationTable.inboxWork(connection, now, rules.pendingRequestCap)
    yield Right(SocialWork(expired ++ silent, groups, recipients.distinct))
