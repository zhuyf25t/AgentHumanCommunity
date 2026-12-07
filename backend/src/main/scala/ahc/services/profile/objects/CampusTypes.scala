package ahc.services.profile.objects

import ahc.shared.JsonConventions
import ahc.shared.JsonConventions.given
import io.circe.Codec
import io.circe.derivation.ConfiguredEnumCodec
import sttp.tapir.Schema

/** 名片上的校园身份（D-068）：全部可选，只在用户主动填写时出现。
  * 像素形象（Sprite）只是「皮肤」；称号、学院、年级才是「我是谁」。
  */
enum CampusTitle derives ConfiguredEnumCodec:
  case EarlyEight     // 早八战士
  case LibraryNail    // 图书馆钉子户
  case Foodie         // 干饭人
  case LabWorker      // 实验室打工人
  case ClubLead       // 社团团长
  case NightOwl       // 夜猫子
  case Grinder        // 卷王
  case Drifter        // 摸鱼大师
  case ExamBound      // 考研冲刺中
  case Newcomer       // 萌新报到
  case CourtRegular   // 球场常客
  case WeekendTripper // 特种兵旅行家

object CampusTitle:
  given Schema[CampusTitle] = Schema.derivedEnumeration[CampusTitle].defaultStringBased

enum Grade derives ConfiguredEnumCodec:
  case Year1, Year2, Year3, Year4, Master, Doctor, Staff, Alumni

object Grade:
  given Schema[Grade] = Schema.derivedEnumeration[Grade].defaultStringBased

object CampusTypes:

  opaque type College = String // 学院 / 专业，1–20 字
  object College:
    def parse(raw: String): Either[String, College] =
      val trimmed = raw.trim
      Either.cond(trimmed.nonEmpty && trimmed.codePointCount(0, trimmed.length) <= 20, trimmed, "学院 / 专业须为 1–20 字")
    extension (college: College) def value: String = college
    given Codec[College]  = JsonConventions.stringCodec(parse, _.value)
    given Schema[College] = Schema.schemaForString

  opaque type DirectoryQuery = String // 用户列表搜索词：去掉首尾空白后 1–20 字，统一小写
  object DirectoryQuery:
    def parse(raw: String): Either[String, DirectoryQuery] =
      val trimmed = raw.trim
      Either.cond(trimmed.nonEmpty && trimmed.codePointCount(0, trimmed.length) <= 20,
        trimmed.toLowerCase(java.util.Locale.ROOT), "搜索词须为 1–20 字")
    extension (q: DirectoryQuery) def value: String = q
    given sttp.tapir.Codec[String, DirectoryQuery, sttp.tapir.CodecFormat.TextPlain] =
      sttp.tapir.Codec.string.mapDecode(raw => sttp.tapir.DecodeResult.fromEitherString(raw, parse(raw)))(_.value)

  opaque type CardAbout = String // 主页上的长介绍，1–500 字
  object CardAbout:
    val maxLength = 500
    def parse(raw: String): Either[String, CardAbout] =
      val trimmed = raw.trim
      Either.cond(trimmed.nonEmpty && trimmed.codePointCount(0, trimmed.length) <= maxLength, trimmed,
        s"自我介绍须为 1–$maxLength 字")
    extension (about: CardAbout) def value: String = about
    given Codec[CardAbout]  = JsonConventions.stringCodec(parse, _.value)
    given Schema[CardAbout] = Schema.schemaForString
