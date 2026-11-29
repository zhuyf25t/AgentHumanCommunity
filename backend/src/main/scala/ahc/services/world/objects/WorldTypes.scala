package ahc.services.world.objects

import ahc.shared.JsonConventions
import io.circe.Codec
import sttp.tapir.Schema

/** world 模块的 opaque 类型（README §7.4）。 */
object WorldTypes: // [FROZEN]

  /** Agent 托管角色的血量，0..GameRules.hpMax。只出现在 `Controller.Agent` 中——人类操控的角色在类型上没有 HP。 */
  opaque type Hp = Int
  object Hp:
    def apply(value: Int): Hp = math.max(0, value)
    extension (hp: Hp)
      def value: Int            = hp
      def -(damage: Hp): Hp     = math.max(0, hp - damage)
      def +(amount: Hp): Hp     = hp + amount
      def min(other: Hp): Hp    = math.min(hp, other)
      def isDepleted: Boolean   = hp == 0
    given Codec[Hp]  = JsonConventions.intCodec(v => Either.cond(v >= 0, v, s"HP 不能为负：$v"), _.value)
    given Schema[Hp] = Schema.schemaForInt

  /** 遭遇记录的序号，每个账号内单调递增。Agent 用它确认已读，重试不会丢失遭遇（README §12.4）。 */
  opaque type EncounterSeq = Long
  object EncounterSeq:
    def apply(value: Long): EncounterSeq = value
    extension (seq: EncounterSeq)
      def value: Long          = seq
      def next: EncounterSeq   = seq + 1
    given Codec[EncounterSeq]  = JsonConventions.longCodec(v => Either.cond(v >= 0, v, s"序号不能为负：$v"), _.value)
    given Schema[EncounterSeq] = Schema.schemaForLong
    given sttp.tapir.Codec[String, EncounterSeq, sttp.tapir.CodecFormat.TextPlain] = sttp.tapir.Codec.long
    given Ordering[EncounterSeq] = Ordering.Long
