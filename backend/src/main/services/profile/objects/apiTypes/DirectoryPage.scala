package services.profile.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.identity.objects.{Handle}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema, Validator}

final case class DirectoryPage(cards: List[PlayerCard], next: Option[Handle])

object DirectoryPage:
  private[profile] val limit = 20
  private[profile] def checked(v: DirectoryPage): Either[String, DirectoryPage] =
    val xs = v.cards
    val order = summon[Ordering[Handle]]
    Either.cond(
      xs.sizeIs <= limit &&
      xs.iterator.zip(xs.iterator.drop(1)).forall { case (a, b) =>
        order.lt(a.handle, b.handle)
      } &&
      xs.map(_.accountId).distinct.size == xs.size &&
      v.next.forall(h => xs.size == limit && xs.lastOption.exists(_.handle == h)),
      v, "Invalid directory page")

  given Encoder[DirectoryPage] =
    JsonConventions.checkedEncoder(
      JsonConventions.omitAbsentFields(deriveEncoder[DirectoryPage]), checked)
  given Decoder[DirectoryPage] =
    JsonConventions.rejectNullFields(
      JsonConventions.closedRecord(ConfiguredDecoder.derived[DirectoryPage])).emap(checked)
  given Schema[DirectoryPage] =
    Schema.derived[DirectoryPage]
      .modify(_.cards)(_.validate(Validator.maxSize(limit)))
