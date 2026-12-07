package ahc.services.profile.tables

import ahc.services.identity.objects.IdentityTypes.{AccountId, Handle}
import ahc.services.profile.objects.*
import ahc.services.profile.objects.ProfileTypes.*
import cats.syntax.all.*
import doobie.*
import doobie.implicits.*
import doobie.postgres.implicits.*

import java.util.UUID

private[profile] object ProfileTables:
  private given Get[AccountId] = Get[UUID].map(AccountId.apply)
  private given Get[Handle] = Get[String].temap(Handle.parse)
  private given Get[DisplayName] = Get[String].temap(DisplayName.parse)
  private given Get[Sprite] = Get[String].temap(name =>
    Sprite.values.find(_.toString == name).toRight("未知的名片形象"))
  private given Get[CardBio] = Get[String].temap(CardBio.parse)
  private given cats.Show[Array[String]] = cats.Show.show(_ => "名片标签数组")
  private given Get[List[InterestTag]] = Get[Array[String]].temap(_.toList.traverse(InterestTag.parse))

  private given Get[CampusTitle] = Get[String].temap(name =>
    CampusTitle.values.find(_.toString == name).toRight("未知的校园称号"))
  private given Get[Grade] = Get[String].temap(name =>
    Grade.values.find(_.toString == name).toRight("未知的年级"))
  private given Get[CampusTypes.College] = Get[String].temap(CampusTypes.College.parse)
  private given Get[CampusTypes.CardAbout] = Get[String].temap(CampusTypes.CardAbout.parse)

  private type Base = (Option[DisplayName], Option[Sprite], Option[CardBio], Option[List[InterestTag]])
  private type Campus = (Option[CampusTitle], Option[CampusTypes.College], Option[Grade], Option[CampusTypes.CardAbout])

  // LEFT JOIN：没有名片行时四个基础列都为空，用默认名片；校园列本身可空（D-068）。
  private given Read[PlayerCard] =
    Read[(AccountId, Handle, Base, Campus)].map { case (id, handle, (name, sprite, bio, tags), (title, college, grade, about)) =>
      val face = (name, sprite, bio, tags).mapN((n, s, b, t) => CardFace(n, s, b, t, title, college, grade, about))
      PlayerCard(id, handle, face.getOrElse(CardRules.defaultFace(handle)))
    }

  private val cards =
    fr"""SELECT a.id, a.handle, c.display_name, c.sprite, c.bio, c.tags, c.campus_title, c.college, c.grade, c.about
         FROM accounts a LEFT JOIN player_cards c ON c.account_id = a.id"""

  def cardOf(id: AccountId): ConnectionIO[Option[PlayerCard]] =
    (cards ++ fr"WHERE a.id = ${id.value}").query[PlayerCard].option

  def upsert(id: AccountId, face: CardFace): ConnectionIO[Unit] =
    val tags = face.tags.map(_.value).toArray
    val title = face.title.map(_.toString)
    val college = face.college.map(_.value)
    val grade = face.grade.map(_.toString)
    val about = face.about.map(_.value)
    sql"""INSERT INTO player_cards (account_id, display_name, sprite, bio, tags, campus_title, college, grade, about, updated_at)
          VALUES (${id.value}, ${face.displayName.value}, ${face.sprite.toString}, ${face.bio.value}, $tags,
                  $title, $college, $grade, $about, now())
          ON CONFLICT (account_id) DO UPDATE SET
            display_name = EXCLUDED.display_name, sprite = EXCLUDED.sprite,
            bio = EXCLUDED.bio, tags = EXCLUDED.tags,
            campus_title = EXCLUDED.campus_title, college = EXCLUDED.college,
            grade = EXCLUDED.grade, about = EXCLUDED.about, updated_at = EXCLUDED.updated_at""".update.run.void

  def directory(after: Option[Handle]): ConnectionIO[List[PlayerCard]] =
    val filter = after.fold(Fragment.empty)(handle => fr"""WHERE a.handle COLLATE "C" > ${handle.value}""")
    val order = fr"""ORDER BY a.handle COLLATE "C" ASC LIMIT ${CardRules.pageSize + 1}"""
    (cards ++ filter ++ order).query[PlayerCard].to[List]

  /** 搜索（D-069）：handle、显示名、学院或任一标签包含搜索词（不区分大小写）。用 position 而不是 LIKE，搜索词里的 % 和 _ 不会被当成通配符。 */
  def search(q: CampusTypes.DirectoryQuery, after: Option[Handle]): ConnectionIO[List[PlayerCard]] =
    val term = q.value
    val matches = fr"""(position(${term}::text in lower(a.handle)) > 0
      OR position(${term}::text in lower(coalesce(c.display_name, ''))) > 0
      OR position(${term}::text in lower(coalesce(c.college, ''))) > 0
      OR EXISTS (SELECT 1 FROM unnest(c.tags) t WHERE position(${term}::text in lower(t)) > 0))"""
    val page = after.fold(Fragment.empty)(handle => fr"""AND a.handle COLLATE "C" > ${handle.value}""")
    val order = fr"""ORDER BY a.handle COLLATE "C" ASC LIMIT ${CardRules.pageSize + 1}"""
    (cards ++ fr"WHERE" ++ matches ++ page ++ order).query[PlayerCard].to[List]
