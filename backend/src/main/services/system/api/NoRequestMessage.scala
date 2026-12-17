package services.system.api

/** No request body. Trusted identity, when needed, is still a constructor field. */
trait NoRequestMessage[A] extends APIMessage[A]
