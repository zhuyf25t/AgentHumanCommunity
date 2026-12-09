package ahc.services.agent.api

import ahc.services.agent.objects.{CardProposal, CardProposalDecision, CardProposalRequest}
import ahc.services.identity.objects.Actor
import ahc.services.profile.api.ProfileApi
import ahc.services.profile.objects.CardFace
import ahc.shared.CommandError
import ahc.shared.SharedTypes.Timestamp
import cats.effect.IO
import cats.syntax.all.*
import doobie.*
import doobie.implicits.*
import doobie.postgres.implicits.*
import io.circe.parser.decode
import io.circe.syntax.*

import java.time.{OffsetDateTime, ZoneOffset}
import java.util.UUID

/** M6.2：名片修改建议。Agent 提交（每天最多 1 次），主人在网页同意后才真正写进名片。 */
trait CardProposalApi:
  def propose(actor: Actor, request: CardProposalRequest): IO[Either[CommandError, CardProposal]]
  def pending(actor: Actor): IO[List[CardProposal]]
  def decide(actor: Actor, decision: CardProposalDecision): IO[Either[CommandError, Unit]]

object CardProposalApi:
  private val missing: CommandError = CommandError.NotFound("cardProposals")

  private def validNote(note: String): Either[CommandError, String] =
    val clean = note.strip
    Either.cond(clean.nonEmpty && clean.codePointCount(0, clean.length) <= CardProposal.noteLimit, clean,
      CommandError.Invalid("note", s"请用 1–${CardProposal.noteLimit} 字说明为什么这样改"))

  def live(xa: Transactor[IO], profiles: ProfileApi, clock: IO[Timestamp] = Timestamp.now): CardProposalApi = new CardProposalApi:
    private given Get[Timestamp] = Get[OffsetDateTime].map(at => Timestamp.fromInstant(at.toInstant))
    private def at(t: Timestamp): OffsetDateTime = t.instant.atOffset(ZoneOffset.UTC)

    def propose(actor: Actor, request: CardProposalRequest): IO[Either[CommandError, CardProposal]] =
      validNote(request.note) match
        case Left(error) => IO.pure(Left(error))
        case Right(note) =>
          clock.flatMap { now =>
            val id = UUID.randomUUID()
            val since = at(now.plusSeconds(-86400))
            val account = actor.account.id.value
            (for
              // 同一账号的建议串行处理，避免并发请求都通过每日上限。
              _ <- sql"SELECT id FROM accounts WHERE id = $account FOR UPDATE".query[UUID].unique
              recent <- sql"SELECT count(*) FROM card_proposals WHERE account_id = $account AND created_at > $since"
                .query[Int].unique
              saved <- if recent >= CardProposal.perDay then FC.pure(false)
                else sql"""INSERT INTO card_proposals (id, account_id, card, note, created_at)
                           VALUES ($id, $account, ${request.card.asJson.noSpaces}::jsonb, $note, ${at(now)})""".update.run.map(_ => true)
            yield saved).transact(xa).map { saved =>
              if saved then Right(CardProposal(id, request.card, note, now))
              else Left(CommandError.Conflict("proposalDailyLimit"))
            }
          }

    def pending(actor: Actor): IO[List[CardProposal]] =
      sql"""SELECT id, card::text, note, created_at FROM card_proposals
            WHERE account_id = ${actor.account.id.value} AND decided_at IS NULL ORDER BY created_at DESC"""
        .query[(UUID, String, String, Timestamp)].to[List].transact(xa).flatMap(_.traverse { (id, card, note, created) =>
          IO.fromEither(decode[CardFace](card)).map(face => CardProposal(id, face, note, created))
        })

    def decide(actor: Actor, decision: CardProposalDecision): IO[Either[CommandError, Unit]] =
      val account = actor.account.id.value
      sql"""SELECT card::text FROM card_proposals
            WHERE id = ${decision.id} AND account_id = $account AND decided_at IS NULL"""
        .query[String].option.transact(xa).flatMap {
          case None => IO.pure(Left(CommandError.NotFound("proposal")))
          case Some(raw) =>
            val apply: IO[Either[CommandError, Unit]] =
              if !decision.accept then IO.pure(Right(()))
              else IO.fromEither(decode[CardFace](raw)).flatMap(face => profiles.putCard(actor, face)).map(_.map(_ => ()))
            apply.flatMap {
              case Left(error) => IO.pure(Left(error))
              case Right(_) => clock.flatMap { now =>
                sql"""UPDATE card_proposals SET decided_at = ${at(now)}, accepted = ${decision.accept}
                      WHERE id = ${decision.id} AND decided_at IS NULL""".update.run.transact(xa).as(Right(()))
              }
            }
        }

  /** 没接线时（旧测试夹具）：一律 NotFound。 */
  val unavailable: CardProposalApi = new CardProposalApi:
    def propose(actor: Actor, request: CardProposalRequest) = IO.pure(Left(missing))
    def pending(actor: Actor) = IO.pure(Nil)
    def decide(actor: Actor, decision: CardProposalDecision) = IO.pure(Left(missing))
