package services.agent.api

import cats.data.EitherT
import cats.effect.IO
import cats.syntax.all.*
import services.agent.objects.{AgentView, ChatBrief}
import services.agent.utils.{AgentBriefs, AgentObservation}
import services.chat.api.{GetHistoryMessage, GetInboxMessage}
import services.identity.objects.{Actor, ActorKind}
import services.identity.tables.AccountTable
import services.social.api.GetRelationsMessage
import services.system.api.{ArtRuntime, Connection, NoRequestMessage}
import services.system.objects.{CommandError, ConflictReason, ForbiddenReason, Timestamp}
import services.world.api.{GetWorldInfoMessage, GetWorldSightMessage, WorldRuntime}
import services.world.objects.WorldSight

/** 调用者已通过闸门。用一次空间采样投影视野，再在本连接中按个人资格读取未读消息。 */
final case class LookMessage(actor: Actor)(using world: WorldRuntime, art: ArtRuntime)
    extends NoRequestMessage[Either[CommandError, AgentView]]:
  override def plan(connection: Connection): IO[Either[CommandError, AgentView]] =
    val account = actor.account.id
    def sample: EitherT[IO, CommandError, Option[WorldSight]] =
      EitherT(GetWorldSightMessage(account).plan(connection).map {
        case Left(CommandError.Conflict(ConflictReason.NotInWorld)) => Right(None)
        case result => result.map(Some(_))
      })
    if actor.via != ActorKind.Agent then IO.pure(Left(CommandError.Forbidden(ForbiddenReason.AgentOnly)))
    else (for
      _ <- EitherT(art.pinCards(connection))
      info <- EitherT(GetWorldInfoMessage().plan(connection))
      sight <- sample
      at <- EitherT.liftF(sight.fold(IO.realTimeInstant.map(Timestamp.fromInstant))(s => IO.pure(s.at)))
      relations <- EitherT(GetRelationsMessage(account).plan(connection))
      space <- EitherT.liftF(AgentObservation.space(connection, sight, info.rules, relations))
      inbox <- EitherT(GetInboxMessage(account).plan(connection))
      unread = inbox.filter(_.unread > 0).take(AgentView.chatLimit)
      pages <- unread.traverse { e =>
        val limit = math.min(ChatBrief.lineLimit, e.unread)
        EitherT(GetHistoryMessage(actor, e.conversation, None, limit).plan(connection))
          .map(history => (e, history.reverse))
      }
      names <- EitherT.liftF(AccountTable.handles(connection,
        relations.incoming.map(_.from).toSet ++ relations.friends.map(_.other) ++
          pages.flatMap(_._2.flatMap(AgentBriefs.author))))
      invites = relations.incoming.filter(_.to == account).flatMap(AgentBriefs.invite(_, names, at))
      chats = pages.flatMap { case (entry, rows) =>
        AgentBriefs.place(entry.conversation, relations, names).filter(_ => rows.nonEmpty).map { place =>
          ChatBrief(entry.conversation, place, entry.unread, rows.map(AgentBriefs.line(_, names)))
        }
      }
      view <- EitherT.liftF(IO.fromEither(AgentView.checked(space.copy(invites = invites, chats = chats))
        .left.map(new IllegalStateException(_))))
    yield view).value
