package services.agent.utils

import services.agent.objects.AgentTarget
import services.chat.objects.ConversationId
import services.identity.objects.{AccountId, Handle}
import services.social.objects.*
import services.system.objects.{CommandError, ConflictReason, ForbiddenReason, Timestamp}
import services.world.objects.{AvatarView, WorldSight}

private[agent] object AgentTargets:
  private[agent] def byHandle(
    handle: Handle, candidates: Set[AccountId], names: Map[AccountId, Handle]
  ): Either[CommandError, AccountId] =
    candidates.find(id => names.get(id).contains(handle)).toRight(CommandError.NotFound("handle"))

  private[agent] def nearby(sight: WorldSight): List[AvatarView] =
    val me = sight.self.avatar
    sight.nearby.filter { peer =>
      peer.accountId != me.accountId && peer.location.scene == me.location.scene &&
        sight.visible.contains(peer.location.tile)
    }.distinctBy(_.accountId)

  private[agent] def circles(sight: WorldSight, inScene: List[Circle]): List[Circle] =
    val me = sight.self.avatar
    inScene.filter { c =>
      c.center.scene == me.location.scene && c.phase != CirclePhase.Dissolved &&
        (sight.visible.contains(c.center.tile) || c.members.contains(me.accountId))
    }.distinctBy(_.id)

  private[agent] def acquaintances(relations: Relations): Set[AccountId] =
    relations.friends.iterator.map(_.other).toSet ++
      relations.incoming.iterator.map(_.from) ++ relations.outgoing.iterator.map(_.to)

  private[agent] def room(
    to: AgentTarget[ConversationId], relations: Relations,
    names: Map[AccountId, Handle]
  ): Either[CommandError, ConversationId] = to match
    case AgentTarget.Id(id) => Right(id)
    case AgentTarget.Person(handle) =>
      val pending = (relations.incoming ++ relations.outgoing).exists { i =>
        i.subject == InvitationSubject.Acquaint &&
          (names.get(i.from).contains(handle) || names.get(i.to).contains(handle))
      }
      relations.friends.find(f => names.get(f.other).contains(handle)).map(_.conversation)
        .toRight(if pending then CommandError.Conflict(ConflictReason.PendingAcquaint)
          else CommandError.Forbidden(ForbiddenReason.NotFriends))

  private[agent] def invitation(
    to: AgentTarget[AgentTarget.Invited], incoming: List[Invitation],
    names: Map[AccountId, Handle], at: Timestamp
  ): Either[CommandError, Invitation] =
    val matches = incoming.filter { i =>
      i.expiresAt.forall(at.isBefore) && (to match
        case AgentTarget.Person(handle) =>
          (i.subject == InvitationSubject.Acquaint || i.subject == InvitationSubject.Promote) &&
            i.expiresAt.isDefined && names.get(i.from).contains(handle)
        case AgentTarget.Id(subject) => i.subject == subject)
    }
    matches match
      case one :: Nil => Right(one)
      case _ => Left(CommandError.NotFound("invitation"))
