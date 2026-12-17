package services.identity.api

import cats.effect.IO
import services.identity.objects.Actor
import services.system.api.{Connection, NoRequestMessage}
import services.system.objects.CommandError

/** Return only the caller authenticated by ResolveActorMessage. */
final case class GetMeMessage(actor: Actor)
    extends NoRequestMessage[Either[CommandError, Actor]]:
  override def plan(connection: Connection): IO[Either[CommandError, Actor]] =
    IO.pure(Right(actor))
