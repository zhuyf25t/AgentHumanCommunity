package services.system

import com.comcast.ip4s.*
import io.circe.Json
import io.circe.syntax.*
import java.time.Instant
import services.system.api.GetLanInfoMessage
import services.system.objects.*

final class SystemConventionsSpec extends munit.FunSuite:
  test("LAN 入口只能装配本机私有实例，地址不信任外部请求") {
    val local = AppConfig(ipv4"0.0.0.0", port"8765", "http://localhost:8765",
      DbConfig("jdbc:postgresql://127.0.0.1:54321/postgres", "postgres", ""),
      cookieSecure = false, assetRoot = None, rateUnauthPerMin = 10, mode = DeploymentMode.LAN,
      trustProxy = false, serveWeb = true, inviteRequired = false)
    assertEquals(AppConfig.validate(local), Right(local))
    assert(AppConfig.validate(local.copy(trustProxy = true)).isLeft)
    assert(AppConfig.validate(local.copy(db = local.db.copy(url = "jdbc:postgresql://remote/postgres"))).isLeft)
    assert(AppConfig.parse(Map("AHC_MODE" -> "LAN")).isLeft)
    val addresses = Iterator("192.168.1.8", "127.0.0.1", "172.32.0.1", "192.168.1.8",
      "10.1.2.3", "172.31.0.4", "169.254.1.1", "192.168.001.008", "8.8.8.8")
    assertEquals(GetLanInfoMessage.urls(addresses, local.port.value).urls,
      List("http://10.1.2.3:8765", "http://172.31.0.4:8765", "http://192.168.1.8:8765"))
  }

  test("UTC 时间输出固定到毫秒，截断小数并保留顺序") {
    val value = Timestamp.fromInstant(Instant.parse("2026-01-02T03:04:05.123999Z"))
    assertEquals(value.iso, "2026-01-02T03:04:05.123Z")
    assertEquals(Timestamp.parse("2026-01-02T03:04:05Z").map(_.iso), Right("2026-01-02T03:04:05.000Z"))
    assertEquals(value.plusMillis(1000L), value.plusSeconds(1L))
    assert(value.isBefore(value.plusMillis(1L)))
    assert(!value.isBefore(value))
    assertEquals(value.asJson.as[Timestamp], Right(value))
  }

  test("共享解码器拒绝重复键、浮点溢出、数字字符串和超过安全范围的序号") {
    val escaped = "{" + "\"kind\":1,\"k" + "\\" + "u0069nd\":2}"
    assert(JsonConventions.decodeStrict[Json](escaped).isLeft)
    assert(JsonConventions.decodeStrict[Json]("""{"kind":1,"nested":{"kind":2}}""").isRight)
    assert(JsonConventions.strictLong.decodeJson(Json.fromString("7")).isLeft)
    assert(JsonConventions.strictLong.decodeJson(Json.fromDoubleOrNull(7.25)).isLeft)
    assertEquals(JsonConventions.strictLong.decodeJson(Json.fromDoubleOrNull(7.0)), Right(7L))
    assert(JsonConventions.safeLong(0L).decodeJson(Json.fromLong(9007199254740992L)).isLeft)
    assert(JsonConventions.strictDouble.decodeJson(io.circe.parser.parse("1e999").fold(throw _, identity)).isLeft)
    assert(!JsonConventions.validText(new String(Array(0xd800.toChar))))
    assert(!JsonConventions.validText("a" + 0.toChar))
  }

  test("业务错误的 kind、分支字段和枚举取值必须同时匹配") {
    val cases: List[CommandError] = List(CommandError.Unauthenticated,
      CommandError.Forbidden(ForbiddenReason.Pilot), CommandError.Conflict(ConflictReason.StaleWorld),
      CommandError.RateLimited(1L), CommandError.OutOfRange(0.0))
    cases.foreach { value =>
      assertEquals(JsonConventions.decodeStrict[CommandError](value.asJson.noSpaces), Right(value))
    }
    List(
      """{"kind":"Unauthenticated","reason":"pilot"}""",
      """{"kind":"Forbidden","reason":"unknown"}""",
      """{"kind":"RateLimited","retryAfterMs":"1"}""",
      """{"kind":"RateLimited","retryAfterMs":0}""",
      """{"kind":"Paused","blockers":[]}"""
    ).foreach(raw => assert(JsonConventions.decodeStrict[CommandError](raw).isLeft))
  }
