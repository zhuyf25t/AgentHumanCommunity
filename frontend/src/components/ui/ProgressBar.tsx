type Props = { label: string; value: number; max: number }

export function ProgressBar({ label, value, max }: Props) {
  if (!Number.isFinite(max) || !Number.isFinite(value) || max <= 0) {
    return <span>{label} 暂无读数</span>
  }
  const tint = /HP|生命/i.test(label)
    ? 'accent-hp [&::-moz-progress-bar]:bg-hp [&::-webkit-progress-value]:bg-hp'
    : 'accent-mp [&::-moz-progress-bar]:bg-mp [&::-webkit-progress-value]:bg-mp'
  return <progress aria-label={label}
    className={'block h-2 w-full appearance-none overflow-hidden rounded-[2px] border border-edge bg-raise-2 [&::-webkit-progress-bar]:bg-transparent ' + tint}
    max={max} value={Math.min(max, Math.max(0, value))} />
}
