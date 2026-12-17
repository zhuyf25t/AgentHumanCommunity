package services.identity

import cats.effect.IO
import cats.syntax.all.*
import io.circe.Json
import io.circe.syntax.*
import java.util.Base64
import scala.compiletime.testing.typeChecks
import scala.concurrent.duration.*
import scala.deriving.Mirror
import scala.util.Try
import services.identity.objects.*
import services.identity.utils.{CredentialSecrets, PasswordHash}
import services.system.objects.JsonConventions
import sttp.tapir.Schema

final class CredentialSpec extends munit.CatsEffectSuite:
  override val munitIOTimeout: Duration = 120.seconds

  private def valid[A](parsed: Either[String, A]): A = parsed.fold(msg => fail(msg), identity)

  private def rejectByMirror[A](raw: String)(using mirror: Mirror.ProductOf[A]): Unit =
    val invalid = Try(mirror.fromProduct(Tuple1(raw))).failed.toOption
    assert(invalid.exists(e => !e.getMessage.contains(raw)))

  test("email, handle and password preserve their distinct text rules") {
    val email = valid(Email.parse("   Lin@Example.Org   "))
    assertEquals(email.value, "lin@example.org")
    assert(Email.parse("a" * 250 + "@x.y").isRight)
    assert(Email.parse("a" * 251 + "@x.y").isLeft)
    List("a@@b.c", "abc", "a@.x", "a@x..y", "lin @x.org", "\u0000a@x.org")
      .foreach(raw => assert(Email.parse(raw).isLeft))
    assert(Handle.parse("tea_2").isRight)
    List("Tea_2", " a_2", "ab", "a" * 21).foreach(s => assert(Handle.parse(s).isLeft))
    assert(Password.parse("🍵" * 4).isRight)
    assert(Password.parse(" " * 128).isRight)
    assert(Password.parse(" " * 129).isLeft)
    assert(Password.parse("1234567").isLeft)
    val password = valid(Password.parse(" Secret  "))
    assert(password.value == " Secret  ")
    assertEquals(password.asJson, Json.fromString(""))
    assert(!password.toString.contains(password.value))
    assert(!email.toString.contains(email.value))
    rejectByMirror[Password]("short")
    rejectByMirror[Email]("LIN@example.org")
  }

  test("one-time pairing codes and invitations have distinct canonical forms") {
    assertEquals(valid(PairingCode.parse(" abcd2345 ")).value, "ABCD2345")
    List("abcd1234", "abc0defg", "ab-cd2345", "ABCDE23", "ABCDEFG23")
      .foreach(s => assert(PairingCode.parse(s).isLeft))
    assertEquals(valid(InviteCode.parse(" ab-cd 2345 ")).value, "ABCD2345")
    assert(InviteCode.parse("000111").isRight)
    assert(InviteCode.parse("A" * 16).isRight)
    assert(InviteCode.parse("A" * 17).isLeft)
    assert(InviteCode.parse("AAAAA").isLeft)
    rejectByMirror[PairingCode]("abcd2345")
    rejectByMirror[InviteCode]("abcd-2345")
  }

  test("registration rejects duplicate, null and invented identity fields") {
    val fields = """"email":"u@x.org","handle":"tea","password":"test-only""""
    def decode(extra: String) = JsonConventions.decodeStrict[RegisterRequest]("{" + fields + extra + "}")
    val valid = decode("").toOption.getOrElse(fail("Expected a valid registration"))
    assertEquals(valid.invite, None)
    assert(valid.asJson.hcursor.downField("invite").failed)
    assert(!valid.asJson.noSpaces.contains("test-only"))
    assert(decode(""","invite":"ab-cd 2345"""").isRight)
    List(""","invite":null""", ""","handle":"tin"""", ""","kind":"RegisterRequest"""",
      ""","userId":1""").foreach(extra => assert(decode(extra).isLeft))
  }

  test("the contract preserves semantic names and UTF-16 bounds") {
    val password = summon[Schema[Password]]
    val email = summon[Schema[Email]]
    val pairing = summon[Schema[PairingCode]]
    assertEquals(password.attribute(JsonConventions.brandKey), Some("Password"))
    assertEquals(email.attribute(JsonConventions.brandKey), Some("Email"))
    assertEquals(pairing.attribute(JsonConventions.brandKey), Some("PairingCode"))
    assertEquals(password.attribute(JsonConventions.utf16Min), Some(8))
    assertEquals(password.attribute(JsonConventions.utf16Max), Some(128))
    assertEquals(email.attribute(JsonConventions.utf16Max), Some(254))
  }

  test("PBKDF2 SHA-256 known vector and canonical padded encoding") {
    val password = valid(Password.parse("password"))
    val vector = "dGBRjrF0HXvnspFIKLlwEavbAfLm6U/5VEkKXHS+VVQ="
    val record = "pbkdf2-sha256$1000$AAAAAAAAAAAAAAAAAAAAAA==$" + vector
    val bytes = PasswordHash.derive(password, new Array[Byte](16), 1000)
    assert(Base64.getEncoder.encodeToString(bytes) == vector)
    for
      _ <- assertIO(PasswordHash.verify(password, Some(record)), true)
      _ <- assertIO(PasswordHash.verify(password, Some(record.dropRight(1))), false)
      _ <- assertIO(PasswordHash.verify(password, None), false)
      _ <- assertIO(PasswordHash.verify(password, Some(record.replace("$1000$", "$0$"))), false)
      first <- PasswordHash.create(password)
      second <- PasswordHash.create(password)
      _ <- IO(assert(first != second && first.startsWith("pbkdf2-sha256$600000$")))
      _ <- assertIO(PasswordHash.verify(password, Some(first)), true)
      _ <- assertIO(PasswordHash.verify(password, Some(second)), true)
    yield ()
  }

  test("credential issuance is fresh per execution and credentials are redacted") {
    val sessions = CredentialSecrets.newSession()
    for
      a <- sessions
      b <- sessions
      bearer <- CredentialSecrets.newAgentToken()
      code <- CredentialSecrets.newPairingCode()
      invite <- CredentialSecrets.newInviteCode()
      _ <- IO {
        val raw = SessionToken.forCookie(a)
        assert(a != b && raw != bearer.value)
        assert(List(raw, bearer.value).forall(s =>
          s.matches("[a-zA-Z0-9_-]{43}") && Base64.getUrlDecoder.decode(s).length == 32))
        assert(code.value.matches("[A-Z2-9]{8}"))
        assert(invite.value.matches("[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}"))
        assertEquals(a.asJson, Json.fromString(""))
        assert(CredentialSecrets.sessionHash(a).sameElements(CredentialSecrets.sha256(raw)))
        assert(CredentialSecrets.agentHash(bearer).length == 32)
        assert(CredentialSecrets.pairingHash(code).length == 32)
        assert(!a.toString.contains(raw))
        assert(!AgentCredential(bearer).toString.contains(bearer.value))
        assert(!PairRequest(code).toString.contains(code.value))
        assert(!invite.toString.contains(invite.value))
      }
    yield ()
  }

  test("credential and account parameters do not accept raw digests or other credentials") {
    assert(!typeChecks("""
      import services.identity.tables.*
      import services.system.api.Connection
      (c: Connection) => HumanSessionTable.sessionAccount(c, new Array[Byte](32))
    """))
    assert(!typeChecks("""
      import services.identity.objects.*
      import services.identity.tables.*
      import services.system.api.Connection
      (c: Connection, s: SessionToken) => AgentLinkTable.agentAccount(c, s)
    """))
    assert(!typeChecks("""
      import services.identity.objects.*
      import services.identity.tables.*
      import services.system.api.Connection
      (c: Connection, a: AgentToken) => PairingCodeTable.owner(c, a)
    """))
    assert(!typeChecks("""
      import services.identity.objects.*
      import services.identity.tables.*
      import services.system.api.Connection
      (c: Connection, p: PairingCode) => HumanSessionTable.sessionAccount(c, p)
    """))
    assert(!typeChecks("""
      import services.identity.objects.*
      val untrusted: AccountId = java.util.UUID.randomUUID()
    """))
    assert(typeChecks("""
      import services.identity.objects.*
      import services.identity.tables.*
      import services.system.api.Connection
      (c: Connection, s: SessionToken) => HumanSessionTable.sessionAccount(c, s)
    """))
  }
