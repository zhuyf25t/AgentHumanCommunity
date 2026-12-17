package services.identity.utils

import cats.effect.IO
import java.nio.charset.StandardCharsets
import java.security.{MessageDigest, SecureRandom}
import java.util.{Arrays, Base64}
import services.identity.objects.{AgentToken, InviteCode, PairingCode, SessionToken}

private[identity] object CredentialSecrets:
  private lazy val random = new SecureRandom()

  private def token(): IO[String] = IO.blocking {
    val bytes = new Array[Byte](32)
    random.nextBytes(bytes)
    try Base64.getUrlEncoder.withoutPadding().encodeToString(bytes)
    finally Arrays.fill(bytes, 0.toByte)
  }

  private def shortCode[A](alphabet: String, parse: String => Either[String, A]): IO[A] =
    IO.blocking {
      val value = String(Array.fill[Char](8)(alphabet.charAt(random.nextInt(alphabet.length))))
      parse(value).fold(_ => throw new IllegalStateException("Invalid generated code"), identity)
    }

  private[identity] def newSession(): IO[SessionToken] =
    token().map(SessionToken.fromCookie)
  private[identity] def newAgentToken(): IO[AgentToken] =
    token().map(AgentToken.fromBearer)
  private[identity] def newPairingCode(): IO[PairingCode] =
    shortCode("ABCDEFGHIJKLMNOPQRSTUVWXYZ23456789", PairingCode.parse)
  private[identity] def newInviteCode(): IO[InviteCode] =
    shortCode("ABCDEFGHJKMNPQRSTUVWXYZ23456789", InviteCode.parse)

  private[identity] def sessionHash(value: SessionToken): Array[Byte] = sha256(value.value)
  private[identity] def agentHash(value: AgentToken): Array[Byte] = sha256(value.value)
  private[identity] def pairingHash(value: PairingCode): Array[Byte] = sha256(value.value)
  private[identity] def sha256(value: String): Array[Byte] =
    MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8))

  /** The socket retains only the digest of the one authenticated session. */
  private[identity] def sessionMatcher(token: SessionToken): SessionToken => Boolean =
    val saved = sessionHash(token)
    candidate => MessageDigest.isEqual(saved, sessionHash(candidate))
