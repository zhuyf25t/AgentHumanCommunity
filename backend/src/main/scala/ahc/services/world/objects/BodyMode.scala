package ahc.services.world.objects

import ahc.services.identity.objects.IdentityTypes.Handle
import ahc.shared.{CommandError, JsonConventions}
import ahc.shared.JsonConventions.given
import io.circe.Codec
import io.circe.derivation.ConfiguredCodec
import sttp.tapir.Schema
import java.util.UUID

opaque type ShortRef = String
object ShortRef:
  private val pattern = "[0-9a-f]{8}".r
  def parse(raw: String): Either[String, ShortRef] =
    Either.cond(pattern.matches(raw), raw, "ref 须为八位小写十六进制")
  def from(id: UUID): ShortRef = id.toString.take(8)
  extension (ref: ShortRef) def value: String = ref
  def resolve[A](ref: ShortRef, visible: Iterable[A])(id: A => UUID): Either[CommandError, A] =
    visible.iterator.filter(a => from(id(a)) == ref).distinctBy(id).take(2).toList match
      case a :: Nil => Right(a)
      case Nil => Left(CommandError.NotFound("ref"))
      case _ => Left(CommandError.Invalid("ref", "ambiguous"))
  given Codec[ShortRef] = JsonConventions.stringCodec(parse, _.value)
  given Schema[ShortRef] = Schema.schemaForString

enum BodyMode derives ConfiguredCodec, Schema:
  case Idle, Wander, SeekCrowd
  case Follow(handle: Handle)
  case Stay(circle: ShortRef)
  case GoTo(target: Tile)
