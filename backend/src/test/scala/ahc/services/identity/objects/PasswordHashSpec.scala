package ahc.services.identity.objects

import ahc.services.identity.objects.IdentityTypes.Password
import munit.CatsEffectSuite

class PasswordHashSpec extends CatsEffectSuite:
  private val password = Password.parse("password123").toOption.get
  private val other = Password.parse("different123").toOption.get
  private val vector = "pbkdf2-sha256$1000$AAAAAAAAAAAAAAAAAAAAAA==$g+c461eoj1iDsrJmTtH0ISefUjFqzYO+I37kBxNHYjs="

  test("I13: PBKDF2-SHA256 matches the 1000-round zero-salt vector") {
    assertEquals(PasswordHash.hash(password, new Array[Byte](16), iterations = 1000), vector)
    assert(PasswordHash.verify(password, vector))
    assert(!PasswordHash.verify(other, vector))
  }

  test("I13: create uses fresh salts and the configured 600000 rounds") {
    for
      first <- PasswordHash.create(password)
      second <- PasswordHash.create(password)
    yield
      assert(first.startsWith("pbkdf2-sha256$600000$"))
      assert(first != second)
      assert(PasswordHash.verify(password, first))
      assert(PasswordHash.verify(password, second))
  }

  test("I13: malformed password records fail verification") {
    val malformed = List("", vector + "$", vector.replace("sha256", "sha1"),
      vector.replace("1000", "0"), vector.replace("1000", "rounds"),
      vector.replace("AA==", "AA"), vector.dropRight(4), vector.replace("+", "!"))
    assert(malformed.forall(record => !PasswordHash.verify(password, record)))
  }
