package services.community.api

import cats.effect.IO
import services.community.objects.GlobalSpeechGate
import services.community.tables.GlobalMuteTable
import services.identity.objects.AccountId
import services.identity.tables.AccountTable
import services.system.api.{APIMessage, Connection}
import services.system.objects.{CommandError, Timestamp}

/** Read both gates on every poll and send, including when a new account is muted. */
final case class GetGlobalSpeechGateMessage(account: AccountId)
    extends APIMessage[Either[CommandError, GlobalSpeechGate]]:
  override def plan(connection: Connection): IO[Either[CommandError, GlobalSpeechGate]] =
    AccountTable.createdAt(connection, account).flatMap {
      case None => IO.pure(Left(CommandError.Unauthenticated))
      case Some(created) =>
        for
          now <- IO.realTimeInstant.map(Timestamp.fromInstant)
          mute <- GlobalMuteTable.activeUntil(connection, account, now)
        yield Right(GetGlobalSpeechGateMessage.evaluate(created, now, mute))
    }

object GetGlobalSpeechGateMessage:
  private[community] def evaluate(
      created: Timestamp, now: Timestamp, mute: Option[Timestamp]
  ): GlobalSpeechGate =
    val ready = created.plusSeconds(600L)
    mute.filter(now.isBefore) match
      case Some(until) =>
        GlobalSpeechGate.Muted(if until.isBefore(ready) then ready else until)
      case None if now.isBefore(ready) => GlobalSpeechGate.NewAccount(ready)
      case None => GlobalSpeechGate.Allowed
