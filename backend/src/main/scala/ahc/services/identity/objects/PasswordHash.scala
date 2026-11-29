package ahc.services.identity.objects

import ahc.services.identity.objects.IdentityTypes.Password
import cats.effect.IO

import java.security.{MessageDigest, SecureRandom}
import java.util.{Arrays, Base64}
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec
import scala.util.Try

object PasswordHash: // [FROZEN]
  val iterations: Int = 600_000
  private val algorithm = "pbkdf2-sha256"
  private val saltSize = 16
  private val hashSize = 32
  private val random = new SecureRandom()

  private def derive(password: Password, salt: Array[Byte], rounds: Int): Array[Byte] =
    val chars = password.reveal.toCharArray
    val spec = new PBEKeySpec(chars, salt, rounds, hashSize * 8)
    Arrays.fill(chars, '\u0000')
    try SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).getEncoded
    finally spec.clearPassword()

  def hash(password: Password, salt: Array[Byte], iterations: Int = PasswordHash.iterations): String =
    require(salt.length == saltSize, "invalid salt length")
    val encoder = Base64.getEncoder
    List(algorithm, iterations.toString, encoder.encodeToString(salt),
      encoder.encodeToString(derive(password, salt, iterations))).mkString("$")

  def create(password: Password): IO[String] = IO.blocking {
    val salt = new Array[Byte](saltSize)
    random.nextBytes(salt)
    hash(password, salt)
  }

  /** Require the padded, canonical base64 format emitted by hash. */
  private def decode(text: String, size: Int): Option[Array[Byte]] =
    Try(Base64.getDecoder.decode(text)).toOption.filter { bytes =>
      bytes.length == size && Base64.getEncoder.encodeToString(bytes) == text
    }

  def verify(password: Password, stored: String): Boolean =
    Option(stored).exists { record =>
      record.split("\\$", -1) match
        case Array(`algorithm`, count, saltText, hashText) =>
          val result = for
            rounds <- count.toIntOption.filter(n => n > 0 && n.toString == count)
            salt <- decode(saltText, saltSize)
            expected <- decode(hashText, hashSize)
          yield MessageDigest.isEqual(derive(password, salt, rounds), expected)
          result.contains(true)
        case _ => false
    }
