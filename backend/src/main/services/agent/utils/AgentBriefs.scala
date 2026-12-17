package services.agent.utils

import services.agent.objects.*
import services.chat.objects.{Author, ConversationId, Message}
import services.identity.objects.{AccountId, ActorKind, Handle}
import services.social.objects.*
import services.system.objects.Timestamp
import services.world.objects.{Controller, Tile}

private[agent] object AgentBriefs:
  private[agent] def seconds(at: Timestamp, until: Timestamp): Int =
    val diff = java.time.Duration.between(at.toInstant, until.toInstant)
    if diff.isNegative then 0
    else math.min(Int.MaxValue.toLong, diff.getSeconds + (if diff.getNano > 0 then 1L else 0L)).toInt

  private[agent] def direction(from: Tile, to: Tile): Dir8 =
    if from == to then Dir8.Here
    else
      val angle = math.atan2(to.x.toDouble - from.x, from.y.toDouble - to.y)
      Dir8.fromOrdinal(Math.floorMod(math.round(angle * 4.0 / math.Pi).toInt, 8))

  private[agent] def distance(from: Tile, to: Tile): Double =
    math.hypot(to.x.toDouble - from.x, to.y.toDouble - from.y)

  private[agent] def controller(via: Controller): ActorKind = via match
    case Controller.Human => ActorKind.Human
    case Controller.Agent(_) => ActorKind.Agent

  private[agent] def tie(peer: AccountId, relations: Relations): Tie =
    def pending(i: Invitation) = i.subject match
      case InvitationSubject.Acquaint | InvitationSubject.Promote => true
      case InvitationSubject.ToCircle(_) | InvitationSubject.ToGroup(_) => false
    if relations.blocked.contains(peer) then Tie.Blocked
    else if relations.incoming.exists(i => i.from == peer && pending(i)) ||
        relations.outgoing.exists(i => i.to == peer && pending(i)) then Tie.Pending
    else relations.friends.find(_.other == peer).map(_.tier) match
      case Some(FriendTier.Permanent) => Tie.Friend
      case Some(FriendTier.Temporary(_)) => Tie.TempFriend
      case None => Tie.Stranger

  private[agent] def stage(phase: CirclePhase): Option[CircleStage] = phase match
    case CirclePhase.Proposed(_) => Some(CircleStage.Proposed)
    case CirclePhase.Forming(_) => Some(CircleStage.Forming)
    case CirclePhase.Settled(Openness.Open) => Some(CircleStage.Open)
    case CirclePhase.Settled(Openness.Closed) => Some(CircleStage.Closed)
    case CirclePhase.Dissolved => None

  private[agent] def invite(
    item: Invitation, names: Map[AccountId, Handle], at: Timestamp
  ): Option[InviteBrief] =
    val expires = item.expiresAt.map(seconds(at, _))
    def required = expires.getOrElse(throw new IllegalStateException("Missing invitation expiry"))
    if expires.contains(0) then None
    else names.get(item.from).map { from =>
      item.subject match
        case InvitationSubject.Acquaint => InviteBrief.Acquaint(from, required)
        case InvitationSubject.Promote => InviteBrief.Promote(from, required)
        case InvitationSubject.ToCircle(id) => InviteBrief.ToCircle(from, id)
        case InvitationSubject.ToGroup(id) => InviteBrief.ToGroup(from, id, expires)
    }

  private[agent] def place(
    room: ConversationId, relations: Relations, names: Map[AccountId, Handle]
  ): Option[ChatPlace] =
    relations.friends.find(_.conversation == room).flatMap(f => names.get(f.other).map(ChatPlace.Dm(_)))
      .orElse(relations.circles.find(_.conversation == room).map(c => ChatPlace.InCircle(c.name)))
      .orElse(relations.groups.find(g => g.conversation == room && (g.phase match
        case GroupPhase.Voting(_, _) => false
        case GroupPhase.Active | GroupPhase.Dissolved => true)).map(g => ChatPlace.InGroup(g.name)))

  private[agent] def author(message: Message): Option[AccountId] = message.author match
    case Author.Player(id, _) => Some(id)
    case Author.System => None

  private[agent] def line(message: Message, names: Map[AccountId, Handle]): Line =
    val writer = message.author match
      case Author.Player(id, via) =>
        Some((names.getOrElse(id, throw new IllegalStateException("Missing player handle")), via))
      case Author.System => None
    Line(message.seq, writer, message.body, message.flags)
