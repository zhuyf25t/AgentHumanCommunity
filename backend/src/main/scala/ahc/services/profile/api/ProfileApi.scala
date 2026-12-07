package ahc.services.profile.api

import ahc.services.identity.objects.Actor
import ahc.services.identity.objects.IdentityTypes.{AccountId, Handle}
import ahc.services.profile.objects.*
import ahc.services.profile.tables.ProfileTables
import ahc.shared.CommandError
import cats.effect.IO
import doobie.Transactor
import doobie.implicits.*

trait ProfileApi: // [FROZEN]
  def cardOf(id: AccountId): IO[Either[CommandError, PlayerCard]]
  def putCard(actor: Actor, face: CardFace): IO[Either[CommandError, PlayerCard]]
  def directory(after: Option[Handle]): IO[DirectoryPage]
  /** D-069（只增）：按搜索词筛选的用户列表，分页方式与 directory 相同。 */
  def search(q: CampusTypes.DirectoryQuery, after: Option[Handle]): IO[DirectoryPage]

object ProfileApi:
  def live(xa: Transactor[IO]): ProfileApi = new ProfileApi: // [FROZEN]
    def cardOf(id: AccountId): IO[Either[CommandError, PlayerCard]] =
      ProfileTables.cardOf(id).transact(xa).map(_.toRight(CommandError.NotFound("account")))

    def putCard(actor: Actor, face: CardFace): IO[Either[CommandError, PlayerCard]] =
      CardRules.validate(face) match
        case Left(error) => IO.pure(Left(error))
        case Right(valid) =>
          val account = actor.account
          ProfileTables.upsert(account.id, valid).transact(xa)
            .as(Right(PlayerCard(account.id, account.handle, valid)))

    def directory(after: Option[Handle]): IO[DirectoryPage] =
      ProfileTables.directory(after).transact(xa).map(paged)

    def search(q: CampusTypes.DirectoryQuery, after: Option[Handle]): IO[DirectoryPage] =
      ProfileTables.search(q, after).transact(xa).map(paged)

    private def paged(rows: List[PlayerCard]): DirectoryPage =
      val page = rows.take(CardRules.pageSize)
      val next = if rows.size > CardRules.pageSize then page.lastOption.map(_.handle) else None
      DirectoryPage(page, next)
