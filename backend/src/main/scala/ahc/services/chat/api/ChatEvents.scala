package ahc.services.chat.api

import ahc.services.chat.objects.Message
import ahc.services.identity.objects.IdentityTypes.AccountId
import cats.effect.IO

trait ChatEvents: // [FROZEN]
  def posted(message: Message, audience: List[AccountId]): IO[Unit]

object ChatEvents:
  val noop: ChatEvents = new ChatEvents:
    def posted(message: Message, audience: List[AccountId]): IO[Unit] = IO.unit
