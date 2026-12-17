package services.agent.api

import cats.effect.IO
import services.agent.objects.{AskId, ChoiceIndex}
import services.agent.utils.{AgentRuntime, OwnerQuestions}
import services.identity.objects.{Actor, ActorKind}
import services.realtime.api.RealtimeRuntime
import services.system.api.{APIMessage, Connection, LiveCapable, Transactions}
import services.system.objects.{CommandError, ForbiddenReason}

/** 本人回答只会关闭当前问题并生成 Answered，不替代任何关系审批。 */
final case class AnswerAskMessage(actor: Actor, ask: AskId, choice: ChoiceIndex)(
  using runtime: AgentRuntime, realtime: RealtimeRuntime, tx: Transactions
) extends APIMessage[Either[CommandError, Unit]] with LiveCapable:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    if actor.via != ActorKind.Human then
      IO.pure(Left(CommandError.Forbidden(ForbiddenReason.HumanOnly)))
    else OwnerQuestions.answer(actor.account.id, ask, choice)
