package services.identity.utils

import cats.effect.IO
import org.postgresql.util.PSQLException
import services.system.api.RetryTransaction

/** Only a collision on a generated digest is safe to retry, after rollback. */
private[identity] object CredentialCollision:
  private val digests = Set(
    "human_sessions" -> "human_sessions_pkey",
    "agent_links" -> "agent_links_token_hash_key",
    "pairing_codes" -> "pairing_codes_pkey"
  )

  private[identity] def retry[A](write: IO[A]): IO[A] =
    write.recoverWith {
      case error: PSQLException
          if error.getSQLState == "23505" && Option(error.getServerErrorMessage)
            .exists(e => digests.contains(e.getTable -> e.getConstraint)) =>
        // Never carry PostgreSQL's detail (including the hash) into retry diagnostics.
        IO.raiseError(RetryTransaction(new IllegalStateException("Credential collision")))
    }
