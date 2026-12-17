import type { Facing } from '@/apis/world/objects/movement/Facing'

export function editing(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  if (target.closest('input, textarea, select')) return true
  const host = target.closest('[contenteditable]')
  return (target instanceof HTMLElement && target.isContentEditable)
    || (host !== null && host.getAttribute('contenteditable')?.toLowerCase() !== 'false')
}

export function worldKey(event: KeyboardEvent): Facing | 'map' | 'close' | null {
  if (event.defaultPrevented || event.isComposing || event.repeat ||
      event.altKey || event.metaKey || event.ctrlKey) return null
  if (event.code === 'Escape' || event.key === 'Escape') return 'close'
  if (editing(event.target)) return null
  switch (event.code) {
    case 'KeyW': case 'ArrowUp': return 'N'
    case 'KeyA': case 'ArrowLeft': return 'W'
    case 'KeyS': case 'ArrowDown': return 'S'
    case 'KeyD': case 'ArrowRight': return 'E'
    case 'KeyM': return 'map'
    default: return null
  }
}
