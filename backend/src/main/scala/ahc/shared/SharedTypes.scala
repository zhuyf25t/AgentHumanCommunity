package ahc.shared

import cats.effect.IO
import io.circe.Codec
import sttp.tapir.Schema

import java.time.{Instant, ZoneOffset}
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.UUID
import scala.util.Try

/** 跨模块共享的 opaque 类型（README §7.1）。
  *
  * Scala 3 的 opaque 类型只在其定义所在的包装对象内部透明，伴生对象必须与它定义在同一个包装对象里，
  * 因此每个模块的 opaque 类型集中在一个 `XxxTypes` 对象中。使用处：`import ahc.shared.SharedTypes.*`。
  */
object SharedTypes: // [FROZEN]

  /** 时间戳：毫秒精度、UTC、规范格式 `yyyy-MM-ddTHH:mm:ss.SSSZ`（恰好 3 位毫秒）。
    * 存在理由：消息哈希链要求客户端逐字节复现服务器的 JSON（README §3.1），
    * 而 `Instant` 的默认格式在毫秒为 0 时会省略小数部分、在微秒精度下会多出位数。
    */
  opaque type Timestamp = Instant
  object Timestamp:
    private val format = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'").withZone(ZoneOffset.UTC)
    def fromInstant(instant: Instant): Timestamp = instant.truncatedTo(ChronoUnit.MILLIS)
    val now: IO[Timestamp] = IO.realTimeInstant.map(fromInstant)
    def parse(raw: String): Either[String, Timestamp] =
      Try(Instant.parse(raw)).toEither.left.map(_ => s"不是 ISO-8601 时间：$raw").map(fromInstant)
    extension (t: Timestamp)
      def instant: Instant = t
      def iso: String      = format.format(t)
      def plusSeconds(seconds: Long): Timestamp = t.plusSeconds(seconds)
      def isBefore(other: Timestamp): Boolean   = t.isBefore(other)
    given Codec[Timestamp]    = JsonConventions.stringCodec(parse, _.iso)
    given Schema[Timestamp]   = Schema.schemaForInstant
    given Ordering[Timestamp] = Ordering.by[Timestamp, Long](_.toEpochMilli)

  /** 蓝量（README §2.3）。允许小数：恢复与步行按连续值结算；前端显示向下取整。
    * 存在理由：与 HP、距离、秒数等数值区分，杜绝"把伤害当成花费"一类的混用。
    */
  opaque type Mp = Double
  object Mp:
    def apply(value: Double): Mp = value
    val zero: Mp                 = 0.0
    extension (mp: Mp)
      def value: Double            = mp
      def +(other: Mp): Mp         = mp + other
      def -(other: Mp): Mp         = mp - other
      def *(factor: Double): Mp    = mp * factor
      def >=(other: Mp): Boolean   = mp >= other
      def min(other: Mp): Mp       = math.min(mp, other)
      def max(other: Mp): Mp       = math.max(mp, other)
    given Codec[Mp]  = JsonConventions.doubleCodec(v => Either.cond(v >= 0, v, s"MP 不能为负：$v"), _.value)
    given Schema[Mp] = Schema.schemaForDouble

  /** 幂等键：客户端为"创建类"命令生成（发消息、建圈、发邀请）。超时重试时服务器据此去重（README §7.1）。 */
  opaque type IdempotencyKey = UUID
  object IdempotencyKey:
    def apply(value: UUID): IdempotencyKey = value
    extension (key: IdempotencyKey) def value: UUID = key
    given Codec[IdempotencyKey]  = JsonConventions.uuidCodec(apply, _.value)
    given Schema[IdempotencyKey] = Schema.schemaForUUID
