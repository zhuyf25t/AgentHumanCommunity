export type ChatAccess =
  | { kind: 'unavailable'; reason: 'checking' | 'denied' | 'voting' }
  | { kind: 'readOnly'; reason: 'expiredFriend' | 'outOfCircle' | 'circleGone'
      | 'groupGone' | 'agentAway' | 'cooldown' }
  | { kind: 'writable' }
