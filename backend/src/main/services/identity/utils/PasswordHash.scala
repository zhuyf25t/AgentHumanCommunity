package services.identity.utils

import cats.effect.IO
import java.security.{MessageDigest, SecureRandom}
import java.util.{Arrays, Base64}
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec
import scala.util.Try
import services.identity.objects.Password

private[identity] object PasswordHash:
  private val iterations = 600000
  private val algorithm = "pbkdf2-sha256"
  private lazy val random = new SecureRandom()

  private[identity] def create(password: Password): IO[String] = IO.blocking {
    val salt = new Array[Byte](16)
    random.nextBytes(salt)
    val computed = derive(password, salt, iterations)
    val encoder = Base64.getEncoder
    try
      List(algorithm, iterations.toString, encoder.encodeToString(salt),
        encoder.encodeToString(computed)).mkString("$")
    finally Arrays.fill(computed, 0.toByte)
  }

  private def binary(value: String, size: Int): Option[Array[Byte]] =
    Try(Base64.getDecoder.decode(value)).toOption.filter { decoded =>
      decoded.length == size && Base64.getEncoder.encodeToString(decoded) == value
    }

  private def parse(raw: String): Option[(Int, Array[Byte], Array[Byte])] =
    if raw.length > 96 then None
    else raw.split("\\$", -1) match
      case Array(name, count, saltText, digestText) if name == algorithm =>
        for
          n <- count.toIntOption.filter(n => n > 0 && n.toString == count)
          salt <- binary(saltText, 16)
          digest <- binary(digestText, 32)
        yield (n, salt, digest)
      case _ => None

  private[identity] def verify(password: Password, stored: Option[String]): IO[Boolean] =
    IO.blocking {
      val decoded = stored.flatMap(parse)
      val (rounds, salt, expected) = decoded.getOrElse(
        (iterations, new Array[Byte](16), new Array[Byte](32)))
      val actual = derive(password, salt, rounds)
      try MessageDigest.isEqual(actual, expected) && decoded.isDefined
      finally
        Arrays.fill(actual, 0.toByte)
        Arrays.fill(expected, 0.toByte)
    }

  private[identity] def derive(password: Password, salt: Array[Byte], rounds: Int): Array[Byte] =
    val input = password.value.toCharArray
    try
      val spec = new PBEKeySpec(input, salt, rounds, 256)
      try SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).getEncoded
      finally spec.clearPassword()
    finally Arrays.fill(input, '\u0000')
