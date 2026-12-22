// 站名：agent 与 human 共用中间的 THU。
export function Wordmark({ className = 'text-[26px]' }: { className?: string }) {
  return <p className={'leading-none font-bold tracking-tight ' + className}>agen<span className="text-human">THU</span>man</p>
}
