package services.system.routes

enum Access:
  case Public
  case Human
  case Agent(policy: GatePolicy)
  case Actor(policy: GatePolicy)

  def gated: Boolean = this match
    case Agent(policy) => policy == GatePolicy.RequireOpen
    case Actor(policy) => policy == GatePolicy.RequireOpen
    case Public | Human => false
