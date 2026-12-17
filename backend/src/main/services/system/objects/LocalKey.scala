package services.system.objects

import cats.{Applicative, Eval}
import cats.effect.{Deferred, IO}
import cats.effect.kernel.Unique
import org.typelevel.vault.Key

/** A typed identity token. Its resources live exclusively in the owning plan's Vault. */
final class LocalKey[A] private (
    private[system] val token: Key[Deferred[IO, Either[Throwable, A]]]
)

object LocalKey:
  private given Unique[Eval] with
    def applicative: Applicative[Eval] = summon[Applicative[Eval]]
    def unique: Eval[Unique.Token] = Eval.later(new Unique.Token())

  def fresh[A](): LocalKey[A] =
    new LocalKey(Key.newKey[Eval, Deferred[IO, Either[Throwable, A]]].value)
