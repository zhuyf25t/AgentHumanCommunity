package services.social.api

import cats.data.EitherT
import cats.effect.IO
import services.identity.objects.{AccountId, Actor}
import services.social.objects.InvitationSubject
import services.social.tables.MissedRequestTable
import services.social.utils.FriendshipRules
import services.system.api.{APIMessage, Connection}
import services.system.objects.CommandError

/** Remove only this recipient's historical requests for the exact sender and subject. */
final case class DismissMissedMessage(actor: Actor, from: AccountId, subject: InvitationSubject)
    extends APIMessage[Either[CommandError, Unit]]:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    (for
      _ <- EitherT.fromEither[IO](FriendshipRules.human(actor))
      _ <- EitherT.liftF(MissedRequestTable.dismiss(connection, actor.account.id, from, subject))
    yield ()).value
