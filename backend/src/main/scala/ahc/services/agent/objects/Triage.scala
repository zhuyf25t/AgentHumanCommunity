package ahc.services.agent.objects

import ahc.services.chat.objects.{Author, ChatEvent}
import ahc.services.identity.objects.IdentityTypes.{AccountId, Handle}
import ahc.services.realtime.objects.Event
import ahc.services.social.objects.{CirclePhase, Openness, SocialEvent}
import ahc.services.world.objects.ShortRef

enum Wake:
  case Now(event: AgentEvent)
  case Batch(ref: ShortRef, place: ChatPlace, line: Line)
  case Ignore

final case class TriageContext(place: Option[ChatPlace] = None, author: Option[Handle] = None,
                               invite: Option[InviteBrief] = None, visibleCircle: Boolean = false,
                               previousCirclePhase: Option[CirclePhase] = None)

object Triage:
  private val mention = "@([a-z0-9_]+)".r

  def stage(phase: CirclePhase): Option[CircleStage] = phase match
    case CirclePhase.Proposed(_) => Some(CircleStage.Proposed)
    case CirclePhase.Forming(_) => Some(CircleStage.Forming)
    case CirclePhase.Settled(Openness.Open) => Some(CircleStage.Open)
    case CirclePhase.Settled(Openness.Closed) => Some(CircleStage.Closed)
    case CirclePhase.Dissolved => None

  def classify(me: AccountId, handle: Handle, e: Event, ctx: TriageContext): Wake = e match // [FROZEN]
    case Event.Chat(ChatEvent.Posted(message, audience)) if audience.contains(me) =>
      (message.author, ctx.place, ctx.author) match
        case (Author.Player(sender, via), Some(place), Some(author)) if sender != me =>
          val ref = ShortRef.from(message.conversation.value)
          val line = Line(message.seq, Some(author), Some(via), message.body, message.flags)
          val mentioned = mention.findAllMatchIn(message.body.value).exists(_.group(1) == handle.value)
          place match
            case ChatPlace.Dm(_) => Wake.Now(AgentEvent.Said(ref, place, line))
            case _ if mentioned => Wake.Now(AgentEvent.Said(ref, place, line))
            case _ => Wake.Batch(ref, place, line)
        case _ => Wake.Ignore
    case Event.Social(SocialEvent.InvitationSent(i)) if i.to == me =>
      ctx.invite.fold[Wake](Wake.Ignore)(invite => Wake.Now(AgentEvent.Invited(invite)))
    case Event.Social(SocialEvent.CircleChanged(c)) if (c.members.contains(me) || ctx.visibleCircle) &&
        !ctx.previousCirclePhase.exists(p => stage(p) == stage(c.phase)) =>
      Wake.Now(AgentEvent.CircleChanged(ShortRef.from(c.id.value), c.name, stage(c.phase)))
    case _ => Wake.Ignore
