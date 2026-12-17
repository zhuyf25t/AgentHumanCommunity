package services.agent.utils

import cats.effect.IO
import services.agent.objects.*
import services.profile.tables.PlayerCardTable
import services.social.objects.Relations
import services.social.tables.CircleTable
import services.system.api.Connection
import services.world.objects.{Controller, GameRules, WorldSight}

private[agent] object AgentObservation:
  /** 所有距离使用本帧实际脚下格，先按精确距离排序，最后才取整显示。 */
  private[agent] def space(
    connection: Connection, sight: Option[WorldSight], rules: GameRules, relations: Relations
  ): IO[AgentView] = sight match
    case None => IO.pure(AgentView(None, Nil, Nil, Nil, Nil, Nil))
    case Some(s) =>
      val me = s.self.avatar
      val here = me.location
      val people = AgentTargets.nearby(s).sortBy { p =>
        (AgentBriefs.distance(here.tile, p.location.tile), p.accountId)
      }.take(AgentView.nearbyLimit)
      for
        cards <- PlayerCardTable.cardsOf(connection, people.map(_.accountId).toSet)
        rows <- CircleTable.inScene(connection, here.scene)
      yield
        val nearby = people.map { p =>
          val card = cards.getOrElse(p.accountId, throw new IllegalStateException("Missing player card"))
          val face = card.face
          NearbyBrief(card.handle, face.displayName, AgentBriefs.controller(p.controller),
            math.round(AgentBriefs.distance(here.tile, p.location.tile)).toInt,
            AgentBriefs.direction(here.tile, p.location.tile), AgentBriefs.tie(p.accountId, relations),
            face.bio, face.tags, face.college, face.campusIdentity)
        }
        val circles = AgentTargets.circles(s, rows).map { c =>
          (c, AgentBriefs.distance(here.tile, c.center.tile))
        }.sortBy((c, d) => (d, c.id.toString))
        val previews = circles.take(AgentView.circleLimit).flatMap { case (c, d) =>
          AgentBriefs.stage(c.phase).map { phase =>
            CircleBrief(c.id, c.name, phase, c.members.size, math.round(d).toInt,
              AgentBriefs.direction(here.tile, c.center.tile),
              Option.when(c.members.contains(me.accountId))(c.conversation))
          }
        }
        val inCircle = circles.collectFirst {
          case (c, d) if d <= rules.circleRadius && c.members.contains(me.accountId) => c.id
        }
        val hp = me.controller match
          case Controller.Agent(value) => Some(value)
          case Controller.Human => None
        val cooldown = s.self.socialCooldownUntil.map(AgentBriefs.seconds(s.at, _)).filter(_ > 0)
        val status = MeBrief(here.scene, here.tile, s.revision, None, s.self.mp,
          hp, cooldown, s.mode, inCircle)
        AgentView(Some(status), s.portals, nearby, previews, Nil, Nil)
