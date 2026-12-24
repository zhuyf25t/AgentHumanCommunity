package services.system.objects

import io.circe.{Decoder, DecodingFailure, Encoder, Printer}
import sttp.tapir.json.circe.TapirJsonCirce
import sttp.tapir.{AttributeKey}
import sttp.tapir.{Codec, Schema, Validator}

object JsonConventions extends TapirJsonCirce:
  given circeConfig: io.circe.derivation.Configuration =
    io.circe.derivation.Configuration.default
      .withDiscriminator("kind").withStrictDecoding
  private val recordConfig =
    io.circe.derivation.Configuration.default.withStrictDecoding

  private[services] def closedRecord[A](
    decoder: io.circe.derivation.Configuration ?=> Decoder[A]
  ): Decoder[A] = decoder(using recordConfig)

  private[services] def rejectNullFields[A](base: Decoder[A]): Decoder[A] =
    Decoder.instance { c =>
      val invalid = c.value.asObject.flatMap(_.toList.collectFirst {
        case (key, value) if value.isNull => key
      })
      invalid match
        case Some(key) =>
          Left(DecodingFailure("Explicit null is not allowed", c.downField(key).history))
        case None => base(c)
    }

  private[services] def omitAbsentFields[A](base: Encoder[A]): Encoder[A] =
    base.mapJson(_.mapObject(_.filter { case (_, value) => !value.isNull }))

  given tapirConfig: sttp.tapir.generic.Configuration =
    sttp.tapir.generic.Configuration.default.withDiscriminator("kind")

  given requiredList[A](using element: Schema[A]): Schema[List[A]] =
    Schema.schemaForIterable[A, List].copy(isOptional = false)
  given requiredMap[A](using element: Schema[A]): Schema[Map[String, A]] =
    Schema.schemaForMap[A].copy(isOptional = false)

  private val parser = new io.circe.jawn.JawnParser(None, false)

  private[services] def decodeStrict[A: Decoder](raw: String): Either[io.circe.Error, A] =
    parser.parse(raw).flatMap(_.as[A])

  override implicit def circeCodec[A: Encoder: Decoder: Schema]
      : Codec[String, A, sttp.tapir.CodecFormat.Json] =
    Codec.json[A] { raw =>
      decodeStrict[A](raw) match
        case Left(error)  => sttp.tapir.DecodeResult.Error("", error)
        case Right(value) => sttp.tapir.DecodeResult.Value(value)
    }(value => jsonPrinter.print(Encoder[A].apply(value)))

  override def jsonPrinter: Printer = Printer.noSpaces.copy(dropNullValues = true)

  val maxSafeInteger: Long = 9007199254740991L

  val strictLong: Decoder[Long] = Decoder.instance { c =>
    c.value.asNumber.flatMap(_.toLong)
      .toRight(DecodingFailure("Expected an exact integer", c.history))
  }

  val strictDouble: Decoder[Double] = Decoder.instance { c =>
    c.value.asNumber.map(_.toDouble).filter(_.isFinite)
      .toRight(DecodingFailure("Expected a finite number", c.history))
  }

  def validText(s: String): Boolean =
    s.codePoints().noneMatch(cp =>
      cp == 0 || (cp >= 0xd800 && cp <= 0xdfff))

  private[services] def trimmedText(s: String, min: Int, max: Int): Boolean =
    if s == null || s != s.trim || !validText(s) then false
    else
      val count = s.codePointCount(0, s.length)
      count >= min && count <= max

  private[services] def checkedEncoder[A](
    base: Encoder[A], check: A => Either[String, A]
  ): Encoder[A] = Encoder.instance { value =>
    check(value).fold(e => throw new IllegalArgumentException(e), base.apply)
  }

  private[services] def boundedListBody[A: Encoder: Decoder: Schema](limit: Int) =
    def checked(xs: List[A]): Either[String, List[A]] =
      Either.cond(xs.sizeIs <= limit, xs, "Response list exceeds limit")
    given Encoder[List[A]] = checkedEncoder(Encoder.encodeList[A], checked)
    given Decoder[List[A]] = Decoder.decodeList[A].emap(checked)
    jsonBody[List[A]].validate(Validator.maxSize(limit))

  val strictInt: Decoder[Int] = strictLong.emap { value =>
    Either.cond(value.isValidInt, value.toInt, "Integer out of range")
  }

  def safeLong(min: Long): Decoder[Long] =
    strictLong.emap(n => Either.cond(n >= min && n <= maxSafeInteger,
      n, "Integer outside the public range"))

  val serviceKey = new AttributeKey[String]("x-service")
  val brandKey = new AttributeKey[String]("x-brand")
  def named[A](schema: Schema[A], service: String, brand: String): Schema[A] =
    schema.name(Schema.SName(brand))
      .attribute(serviceKey, service)
      .attribute(brandKey, brand)

  val utf16Min = new AttributeKey[Int]("x-utf16-min")
  val utf16Max = new AttributeKey[Int]("x-utf16-max")

  def utf16Bounds[A](schema: Schema[A], min: Int, max: Int): Schema[A] =
    schema.attribute(utf16Min, min).attribute(utf16Max, max)

  val pointsMin = new AttributeKey[Int]("x-codepoints-min")
  val pointsMax = new AttributeKey[Int]("x-codepoints-max")

  def textBounds[A](schema: Schema[A], min: Int, max: Int): Schema[A] =
    schema.attribute(pointsMin, min).attribute(pointsMax, max)
