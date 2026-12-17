package services.social.objects

enum InviteScope:
  case Acquaint, CircleInvite, AgentAct

object InviteScope:
  def toString(value: InviteScope): String = value match
    case InviteScope.Acquaint     => "acquaint"
    case InviteScope.CircleInvite => "circle/invite"
    case InviteScope.AgentAct     => "agent.act"

  def fromString(raw: String): Either[String, InviteScope] =
    values.find(toString(_) == raw).toRight("Invalid invitation scope")
