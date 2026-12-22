import type { ReactElement } from "react"
import { PixelButton } from "../../../components/ui/PixelButton"
import { PixelIcon } from "../../../components/ui/PixelIcon"
import { describeFailure } from "../../../platform/http/describeFailure"
import { directoryStatus, searchTerm } from "../functions/directorySearch"
import type { DirectoryState } from "../objects/DirectoryState"

type Props = {
  raw: string
  state: DirectoryState
  edit: (text: string) => void
  first: () => void
  next: () => void
  retry: () => void
}

export function DirectorySearch({ raw, state, edit, first, next, retry }: Props): ReactElement {
  const status = directoryStatus(raw, state)
  const query = searchTerm(raw)
  const { page } = state
  return <>
    <label className="flex items-center gap-2 rounded-panel border-2 border-edge/30 bg-field px-3 py-2 focus-within:border-edge">
      <PixelIcon name="search" className="size-3.5 text-muted" />
      <input data-testid="directory-search" type="search" value={raw} aria-label="搜索同学"
        onChange={event => edit(event.currentTarget.value)} placeholder="搜名字、@handle、学院或标签"
        aria-invalid={status === "invalid"} aria-describedby={status === "invalid" ? "query-error" : undefined}
        className="min-h-6 min-w-0 flex-1 bg-transparent text-sm text-text outline-none placeholder:text-muted [&::-webkit-search-cancel-button]:hidden" />
      {raw && <button type="button" onClick={() => edit("")}
        className="-my-1 min-h-8 shrink-0 cursor-pointer rounded-[3px] px-2 text-xs text-muted hover:bg-raise hover:text-text focus-visible:outline-2 focus-visible:outline-gold">清空</button>}
    </label>
    {query.kind === "invalid" && <p role="alert" id="query-error" className="text-sm text-danger">
      {query.reason === "tooLong" ? "搜索词最多 20 个字。" : "搜索词中有无效字符，请重新输入。"}
    </p>}
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
      <p aria-live="polite" className="break-all text-sm text-muted">
        {page && <>{page.q ? "「" + page.q + "」" : "全部玩家"} · 第 {page.number} 页 · 本页 {page.data.cards.length} 位</>}
        {status === "waiting" && " · 等待搜索…"}
        {status === "loading" && (page ? " · 加载中…" : "正在加载名片…")}
      </p>
      <nav aria-label="名片分页" className="flex gap-2">
        <PixelButton data-testid="directory-first" disabled={state.kind !== "ready" || state.page.number <= 1}
          onClick={first}>回到第一页</PixelButton>
        <PixelButton data-testid="directory-next" disabled={state.kind !== "ready" || !state.page.data.next}
          onClick={next}>下一页 →</PixelButton>
      </nav>
    </div>
    {state.kind === "failed" && <div className="flex flex-wrap items-center gap-3 text-sm" role="alert">
      名片加载失败，{describeFailure(state.failure)}
      <PixelButton onClick={retry}>重试</PixelButton>
    </div>}
    {status === "empty" && <p role="status" data-testid="directory-empty"
      className="rounded-panel border-2 border-dashed border-edge/25 bg-panel-solid p-4 text-sm text-muted">
      {page?.q ? "没有找到和「" + page.q + "」相关的人。换个关键词试试，比如学院或兴趣标签。" : "这一页还没有玩家名片。"}
    </p>}
  </>
}
