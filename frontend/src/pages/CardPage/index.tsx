import { useEffect } from "react"
import type { AccountId } from "../../objects/identity/AccountId"
import { HubContent } from "../components/navigation/HubContent"
import { HubLayout } from "../components/navigation/HubLayout"
import { NeedLogin } from "../components/navigation/NeedLogin"
import { getSessionVersion, useSession } from "../../system/session/sessionStore"
import { PixelButton } from "../../components/ui/PixelButton"
import { describeFailure } from "../../system/api/describeFailure"
import { CardEditor } from "./components/CardEditor"
import { CardConflict } from "./components/CardConflict"
import { CardPreview } from "./components/CardPreview"
import { CardProposals } from "./components/CardProposals"
import { cardDraft, hasCardEdits, projectCard, sameFace } from "./functions/cardForm"
import { useCardPage } from "./hooks/useCardPage"

export default function CardPage() {
  const s = useSession()
  if (s.kind !== "signedIn" || s.actor.via !== "Human") {
    return <NeedLogin title="登录后写名片" reason="名片是别人认识你的第一眼：换个形象，写两句介绍，贴几个标签。" />
  }
  const accountId = s.actor.account.id
  return <HubLayout active="card">
    <OwnCard key={accountId + "/" + getSessionVersion()} accountId={accountId} />
  </HubLayout>
}

function OwnCard({ accountId }: { accountId: AccountId }) {
  const page = useCardPage(accountId)
  const unsaved = page.edit !== null
  useEffect(() => {
    if (!unsaved) return
    function warn(event: BeforeUnloadEvent) { event.preventDefault() }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [unsaved])
  if (page.card.kind !== "ready") {
    return <HubContent title="我的名片">
      {page.write.kind === "decision" && page.write.state.kind === "succeeded" &&
        <p role="status">{page.write.accept ? "已同意" : "已拒绝建议"}{page.card.kind === "failed" && "，重新读取失败"}</p>}
      {page.card.kind === "failed" || page.card.kind === "empty" ? <div role="alert">
        {page.card.kind === "failed" ? describeFailure(page.card.failure) : "名片为空"}
        <PixelButton onClick={page.reloadCard}>重读名片</PixelButton>
      </div> : <p role="status">正在读取名片…</p>}
    </HubContent>
  }
  const { handle, face } = page.card.data
  const original = page.before ?? face
  const draft = page.edit ?? cardDraft(face)
  const preview = projectCard(draft, original)
  const dirty = hasCardEdits(draft, original)
  const conflicted = page.before !== null && !sameFace(original, face)
  return <HubContent title="我的名片" subtitle="别人在园子里点到你，看到的就是这一张。">
    <CardProposals current={face} proposals={page.proposals}
      dirty={dirty} write={page.write} retry={page.reloadProposals} decide={page.decide} />
    {conflicted && <CardConflict handle={handle} before={original} latest={face} draft={draft}
      skins={page.skins.kind === "ready" ? page.skins.data : []} busy={page.write.state.kind === "submitting"}
      carryOver={page.carryOver} discard={page.discard} />}
    {page.restored && !conflicted && <p role="status" data-testid="card-draft-restored"
      className="rounded-control border-2 border-edge/40 bg-gold/25 px-3 py-2 text-sm">上次没保存的修改还在，可以接着写。</p>}
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
      <CardEditor original={original} conflicted={conflicted} skins={page.skins}
        reloadCard={page.reloadCard} draft={draft} preview={preview}
        write={page.write} change={page.change} save={page.save} discard={page.discard} />
      <div className="min-w-0 lg:sticky lg:top-6"><CardPreview handle={handle} face={preview} /></div>
    </div>
  </HubContent>
}
