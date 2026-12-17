package services.community.api

import cats.effect.IO
import services.community.objects.CommunityInfo
import services.system.api.{Connection, LiveCapable, NoRequestMessage}
import services.system.objects.{AppConfig, CommandError}

/** Only the invitation requirement is public. */
final case class GetCommunityInfoMessage()(using config: AppConfig)
    extends NoRequestMessage[Either[CommandError, CommunityInfo]] with LiveCapable:
  override def plan(connection: Connection): IO[Either[CommandError, CommunityInfo]] =
    IO.pure(Right(CommunityInfo(config.inviteRequired)))
