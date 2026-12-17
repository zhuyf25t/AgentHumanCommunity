package services.profile.api

import cats.data.EitherT
import cats.effect.IO
import services.identity.objects.Handle
import services.profile.objects.{DirectoryPage, DirectorySearchTerm}
import services.profile.tables.PlayerCardTable
import services.system.api.{APIMessage, ArtRuntime, Connection}
import services.system.objects.CommandError

/** 按用户名翻页或搜索校园名片。 */
final case class BrowseDirectoryMessage(after: Option[Handle], q: Option[DirectorySearchTerm])
    (using art: ArtRuntime)
    extends APIMessage[Either[CommandError, DirectoryPage]]:
  override def plan(connection: Connection): IO[Either[CommandError, DirectoryPage]] =
    val limit = DirectoryPage.limit
    (for
      _ <- EitherT(art.pinCards(connection))
      rows <- EitherT.liftF(q match
        case None => PlayerCardTable.directory(connection, after, limit + 1)
        case Some(term) => PlayerCardTable.search(connection, term, after, limit + 1)
      )
      visible = rows.take(limit)
      next = if rows.sizeIs > limit then visible.lastOption.map(_.handle) else None
      page <- EitherT.liftF(IO.fromEither(DirectoryPage.checked(DirectoryPage(visible, next))
        .left.map(reason => new IllegalStateException(reason))))
    yield page).value
