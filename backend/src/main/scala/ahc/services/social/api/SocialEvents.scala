package ahc.services.social.api

import ahc.services.identity.objects.IdentityTypes.AccountId
import ahc.services.social.objects.SocialEvent
import cats.effect.IO

trait SocialEvents: // [FROZEN]
  def publish(audience: Set[AccountId], event: SocialEvent): IO[Unit]
  def selfChanged(account: AccountId): IO[Unit]

object SocialEvents:
  val noop: SocialEvents = new SocialEvents:
    def publish(audience: Set[AccountId], event: SocialEvent): IO[Unit] = IO.unit
    def selfChanged(account: AccountId): IO[Unit] = IO.unit
