package services.world.objects

import io.circe.{Decoder, Encoder}

enum Terrain:
  case Walkable, Barrier, OpaqueBarrier

object Terrain:
  def toString(value: Terrain): String = value match
    case Terrain.Walkable      => "Walkable"
    case Terrain.Barrier       => "Barrier"
    case Terrain.OpaqueBarrier => "OpaqueBarrier"

  def fromString(raw: String): Either[String, Terrain] =
    Terrain.values.find(t => toString(t) == raw)
      .toRight("Invalid Terrain")

  given Encoder[Terrain] = Encoder.encodeString.contramap(toString)
  given Decoder[Terrain] = Decoder.decodeString.emap(fromString)
