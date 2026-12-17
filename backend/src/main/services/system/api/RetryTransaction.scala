package services.system.api

/** Only for a known collision on a freshly generated credential.
  * Never raised on ambiguous commit outcomes or on user-selected unique keys.
  */
final case class RetryTransaction(underlying: Throwable)
    extends RuntimeException("Generated credential collided", underlying)
