import type { CampusIdentity } from '../../../apis/profile/objects/fields/CampusIdentity'
import { campusLine } from '../campus'

export function CampusLine({ face, className = '' }: {
  face: { college?: string; campusIdentity?: CampusIdentity }
  className?: string
}): React.JSX.Element | null {
  const line = campusLine(face)
  return line ? (
    <p data-testid="campus-line" className={'m-0 truncate text-xs text-muted ' + className}>
      <span aria-hidden="true">🎓 </span>{line}
    </p>
  ) : null
}

export function AboutBlock({ about, open = false }: {
  about?: string | undefined
  open?: boolean
}): React.JSX.Element | null {
  if (!about?.trim()) return null
  return (
    <details data-testid="campus-about" open={open} className="group rounded-control bg-raise/60 px-2.5 py-0.5 text-[13px]">
      <summary className="cursor-pointer py-1.5 select-none text-xs text-muted pointer-coarse:py-3 marker:text-muted">关于 TA 的更多介绍</summary>
      <p className="m-0 pt-0.5 pb-1.5 whitespace-pre-wrap leading-relaxed [overflow-wrap:anywhere]">{about}</p>
    </details>
  )
}
