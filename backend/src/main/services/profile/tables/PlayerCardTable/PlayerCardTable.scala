package services.profile.tables

import cats.effect.IO
import cats.syntax.all.*
import doobie.{Query, Update}
import doobie.postgres.implicits.*
import services.identity.objects.{AccountId, Handle}
import services.profile.objects.*
import services.profile.utils.CardRules
import services.system.api.Connection

object PlayerCardTable:
  private type CardRow = (
    AccountId, Handle, Option[AccountId], Option[String], Option[String], Option[String],
    Option[Array[String]], Option[String], Option[String], Option[String]
  )

  private def decode(row: CardRow): PlayerCard =
    readCard(row).fold(
      reason => throw new IllegalStateException("Invalid stored card: " + reason), identity)

  private def checkWrite(count: Int): IO[Unit] =
    IO.raiseUnless(count == 1)(new IllegalStateException("Expected a single card write"))

  private val cardOfSql: String =
    """SELECT a.id, a.handle, c.account_id, c.display_name, c.skin_id, c.bio,
              c.tags, c.college, c.campus_identity, c.about
       FROM accounts a LEFT JOIN player_cards c ON c.account_id = a.id
       WHERE a.id = ?"""
  def cardOf(connection: Connection, id: AccountId): IO[Option[PlayerCard]] =
    connection.run(Query[AccountId, CardRow](cardOfSql).option(id)).map(_.map(decode))

  private val cardsOfSql: String =
    """SELECT a.id, a.handle, c.account_id, c.display_name, c.skin_id, c.bio,
              c.tags, c.college, c.campus_identity, c.about
       FROM accounts a LEFT JOIN player_cards c ON c.account_id = a.id
       WHERE a.id = ANY(?::uuid[])"""
  def cardsOf(connection: Connection, ids: Set[AccountId]): IO[Map[AccountId, PlayerCard]] =
    if ids.isEmpty then IO.pure(Map.empty)
    else connection.run(Query[List[AccountId], CardRow](cardsOfSql).to[List](ids.toList))
      .map(_.iterator.map(decode).map(c => c.accountId -> c).toMap)

  private val upsertSql: String =
    """INSERT INTO player_cards (
         account_id, display_name, skin_id, bio, tags, college, campus_identity, about, updated_at
       ) VALUES (?, ?, ?, ?, ?::text[], ?, ?, ?, statement_timestamp())
       ON CONFLICT (account_id) DO UPDATE SET
         display_name = EXCLUDED.display_name, skin_id = EXCLUDED.skin_id,
         bio = EXCLUDED.bio, tags = EXCLUDED.tags,
         college = EXCLUDED.college,
         campus_identity = EXCLUDED.campus_identity, about = EXCLUDED.about, updated_at = EXCLUDED.updated_at"""
  def upsert(connection: Connection, id: AccountId, face: CardFace): IO[Unit] =
    val values = (id, face.displayName, face.skinId, face.bio, face.tags, face.college,
      face.campusIdentity.map(CampusIdentity.toString), face.about)
    connection.run(Update[(AccountId, DisplayName, SkinId, CardBio, List[InterestTag],
      Option[College], Option[String], Option[CardAbout])](upsertSql).run(values))
      .flatMap(checkWrite)

  private val directorySql: String =
    """SELECT a.id, a.handle, c.account_id, c.display_name, c.skin_id, c.bio,
              c.tags, c.college, c.campus_identity, c.about
       FROM accounts a LEFT JOIN player_cards c ON c.account_id = a.id
       WHERE a.handle COLLATE "C" > COALESCE(?::text, '')
       ORDER BY a.handle COLLATE "C" LIMIT ?"""
  def directory(connection: Connection, after: Option[Handle], limit: Int): IO[List[PlayerCard]] =
    connection.run(Query[(Option[Handle], Int), CardRow](directorySql)
      .to[List]((after, limit))).map(_.map(decode))

  private val searchSql: String =
    """WITH input AS (SELECT ?::text AS term)
       SELECT a.id, a.handle, c.account_id, c.display_name, c.skin_id, c.bio,
              c.tags, c.college, c.campus_identity, c.about
       FROM accounts a LEFT JOIN player_cards c ON c.account_id = a.id
       CROSS JOIN input i
       WHERE a.handle COLLATE "C" > COALESCE(?::text, '')
         AND (position(i.term in lower(a.handle)) > 0
           OR position(i.term in lower(c.display_name)) > 0
           OR position(i.term in lower(c.college)) > 0
           OR EXISTS (SELECT 1 FROM unnest(c.tags) AS t(tag)
                      WHERE position(i.term in lower(t.tag)) > 0))
       ORDER BY a.handle COLLATE "C" LIMIT ?"""
  def search(
      connection: Connection,
      q: DirectorySearchTerm,
      after: Option[Handle],
      limit: Int
  ): IO[List[PlayerCard]] =
    connection.run(Query[(DirectorySearchTerm, Option[Handle], Int), CardRow](searchSql)
      .to[List]((q, after, limit))).map(_.map(decode))

  private def readCard(row: CardRow): Either[String, PlayerCard] =
    val (id, handle, stored, name, skin, bio, tags, college, role, about) = row
    stored match
      case None => Right(PlayerCard(id, handle, CardRules.defaultFace(handle)))
      case Some(owner) =>
        for
          _ <- Either.cond(owner == id, (), "Mismatched card owner")
          display <- name.toRight("Missing display_name").flatMap(DisplayName.parse)
          skinId <- skin.toRight("Missing skin_id").flatMap(SkinId.parse)
          short <- bio.toRight("Missing bio").flatMap(CardBio.parse)
          rawTags <- tags.toRight("Missing tags")
          interests <- rawTags.toList.traverse(InterestTag.parse)
          school <- college.traverse(College.parse)
          campus <- role.traverse(CampusIdentity.fromString)
          long <- about.traverse(CardAbout.parse)
          face <- CardRules.validate(CardFace(display, skinId, short, interests, school, campus, long))
            .left.map(_ => "Invalid tags")
        yield PlayerCard(id, handle, face)

  private val updateSkinSql: String =
    """INSERT INTO player_cards
         (account_id, display_name, skin_id, bio, tags, updated_at)
       VALUES (?, ?, ?, '', ARRAY[]::text[], statement_timestamp())
       ON CONFLICT (account_id) DO UPDATE SET
         skin_id = EXCLUDED.skin_id, updated_at = EXCLUDED.updated_at"""
  def updateSkin(connection: Connection, accountId: AccountId, skinId: SkinId): IO[Unit] =
    cardOf(connection, accountId).flatMap {
      case None => IO.raiseError(new IllegalStateException("Missing locked account"))
      case Some(card) =>
        connection.run(Update[(AccountId, DisplayName, SkinId)](updateSkinSql)
          .run((accountId, card.face.displayName, skinId))).flatMap(checkWrite)
    }

  private val resetUnlicensedSql: String =
    """UPDATE player_cards AS c
       SET skin_id = 'default', updated_at = statement_timestamp()
       WHERE c.skin_id = ? AND c.skin_id <> 'default'
         AND NOT EXISTS (
           SELECT 1 FROM skin_grants AS g
           WHERE g.account_id = c.account_id AND g.skin_id = c.skin_id
         )"""
  def resetUnlicensed(connection: Connection, skin: SkinId): IO[Int] =
    connection.run(Update[SkinId](resetUnlicensedSql).run(skin))

  private val resetSkinIfWornSql: String =
    """UPDATE player_cards SET skin_id = 'default', updated_at = statement_timestamp()
       WHERE account_id = ? AND skin_id = ? AND skin_id <> 'default'"""
  def resetSkinIfWorn(
    connection: Connection, account: AccountId, skinId: SkinId
  ): IO[Boolean] =
    connection.run(Update[(AccountId, SkinId)](resetSkinIfWornSql)
      .run((account, skinId))).map(_ == 1)
