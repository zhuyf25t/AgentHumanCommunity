package services.profile.api

import cats.effect.IO
import services.identity.objects.Handle
import services.profile.objects.{DirectoryPage, DirectorySearchTerm}
import services.profile.tables.PlayerCardTable
import services.system.api.{APIMessage, Connection}
import services.system.objects.CommandError

/** 按用户名翻页或搜索校园名片。 */
final case class BrowseDirectoryMessage(after: Option[Handle], q: Option[DirectorySearchTerm])
    extends APIMessage[Either[CommandError, DirectoryPage]]:
  override def plan(connection: Connection): IO[Either[CommandError, DirectoryPage]] =
    val limit = DirectoryPage.limit
    val rows = q match
      case None => PlayerCardTable.directory(connection, after, limit + 1)
      case Some(term) => PlayerCardTable.search(connection, term, after, limit + 1)
    rows.flatMap { found =>
      val visible = found.take(limit)
      val next = if found.sizeIs > limit then visible.lastOption.map(_.handle) else None
      IO.fromEither(DirectoryPage.checked(DirectoryPage(visible, next))
        .left.map(reason => new IllegalStateException(reason))).map(Right(_))
    }
