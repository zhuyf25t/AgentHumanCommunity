import type { WorldFrame } from './objects/WorldFrame'

export function ScreenReaderList({ frame }: { frame: WorldFrame }) {
  return <>
    <ul className="sr-only" data-testid="visible-avatars" aria-label="视野内的角色">
      {[frame.self, ...frame.others].map(({ accountId, controller, name }) => (
        <li key={accountId} data-testid="visible-avatar" data-account={accountId}
          data-controller={controller.kind} data-hp={controller.kind === 'Agent' ? controller.hp : ''}
          data-self={accountId === frame.self.accountId}>
          {accountId === frame.self.accountId ? '你' : name} · {controller.kind === 'Human' ? '人类' : 'Agent · HP ' + controller.hp}
        </li>
      ))}
    </ul>
    <ul className="sr-only" data-testid="visible-circles" aria-label="视野内的圈">
      {frame.circles.map(circle => (
        <li key={circle.id} data-testid="visible-circle" data-circle={circle.id}>{circle.label}</li>
      ))}
    </ul>
  </>
}
