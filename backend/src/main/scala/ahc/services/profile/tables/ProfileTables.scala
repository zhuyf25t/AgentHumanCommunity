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

  private given Read[CardFace] =
    Read[(DisplayName, Sprite, CardBio, List[InterestTag])].map(CardFace.apply.tupled)
  private given Read[PlayerCard] =
    Read[(AccountId, Handle, Option[CardFace])].map { (id, handle, face) =>
      PlayerCard(id, handle, face.getOrElse(CardRules.defaultFace(handle)))
    }

  private val cards =
    fr"""SELECT a.id, a.handle, c.display_name, c.sprite, c.bio, c.tags
         FROM accounts a LEFT JOIN player_cards c ON c.account_id = a.id"""

  def cardOf(id: AccountId): ConnectionIO[Option[PlayerCard]] =
    (cards ++ fr"WHERE a.id = ${id.value}").query[PlayerCard].option

  def upsert(id: AccountId, face: CardFace): ConnectionIO[Unit] =
    val tags = face.tags.map(_.value).toArray
    sql"""INSERT INTO player_cards (account_id, display_name, sprite, bio, tags, updated_at)
          VALUES (${id.value}, ${face.displayName.value}, ${face.sprite.toString}, ${face.bio.value}, $tags, now())
          ON CONFLICT (account_id) DO UPDATE SET
            display_name = EXCLUDED.display_name, sprite = EXCLUDED.sprite,
            bio = EXCLUDED.bio, tags = EXCLUDED.tags, updated_at = EXCLUDED.updated_at""".update.run.void

  def directory(after: Option[Handle]): ConnectionIO[List[PlayerCard]] =
    val filter = after.fold(Fragment.empty)(handle => fr"""WHERE a.handle COLLATE "C" > ${handle.value}""")
    val order = fr"""ORDER BY a.handle COLLATE "C" ASC LIMIT ${CardRules.pageSize + 1}"""
    (cards ++ filter ++ order).query[PlayerCard].to[List]
