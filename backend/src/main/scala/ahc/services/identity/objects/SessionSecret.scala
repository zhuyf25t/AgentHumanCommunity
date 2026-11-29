package ahc.services.identity.objects

import ahc.services.identity.objects.IdentityTypes.{AgentToken, SessionToken}
import cats.effect.IO

import java.nio.charset.StandardCharsets
import java.security.{MessageDigest, SecureRandom}
import java.util.Base64
import scala.annotation.targetName

object SessionSecret: // [FROZEN]
  private val random = new SecureRandom()

  val generate: IO[SessionToken] = IO.blocking {
    val bytes = new Array[Byte](32)
    random.nextBytes(bytes)
    SessionToken(Base64.getUrlEncoder.withoutPadding().encodeToString(bytes))
  }

  private def sha256(value: String): Array[Byte] =
    MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8))

  def digest(token: SessionToken): Array[Byte] = sha256(token.value)

  @targetName("digestAgentToken")
  def digest(token: AgentToken): Array[Byte] = sha256(token.value)
