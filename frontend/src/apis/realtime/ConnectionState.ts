export type Offline = Readonly<
  | {kind: 'idle'}
  | {kind: 'connecting'; attempt: number}
  | {kind: 'lost'; retryInMs: number}
  | {kind: 'stopped'; reason: 'protocol' | 'policy'}
>

export type ConnectionState = Offline
  | Readonly<{kind: 'live'; view: 'home'; role: 'Monitor'}>
  | Readonly<{kind: 'live'; view: 'world'; role: 'Monitor'}>
  | Readonly<{kind: 'live'; view: 'world'; role: 'Occupied'}>
  | Readonly<{kind: 'live'; view: 'world'; role: 'Pilot'}>
