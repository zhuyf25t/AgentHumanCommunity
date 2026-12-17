import type { ReactNode } from 'react'

type Props = {
  title: string
  subtitle?: ReactNode
  aside?: ReactNode
  children: ReactNode
  wide?: boolean
  testId?: string
}

export function HubContent({ title, subtitle, aside, children, testId, wide = false }: Props) {
  return (
    <main data-testid={testId} className={'mx-auto grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-5 px-6 py-7 max-md:px-4 max-md:py-5 ' + (wide ? 'max-w-6xl' : 'max-w-4xl')}>
      <header className="flex min-w-0 flex-wrap items-end justify-between gap-3 [overflow-wrap:anywhere]">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold">{title}</h1>
          {subtitle && <div className="mt-1 text-sm text-muted">{subtitle}</div>}
        </div>
        {aside}
      </header>
      {children}
    </main>
  )
}
