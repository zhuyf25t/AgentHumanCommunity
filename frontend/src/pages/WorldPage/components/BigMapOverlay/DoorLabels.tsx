import { useMemo } from 'react'
import type { Tile } from '@/apis/world/objects/Tile'
import { doorLabels, LABEL_GAP, LABEL_HEIGHT } from '../../functions/map/doorLabels'
import type { TerrainGrid } from '../../objects/map/TerrainGrid'

// 每扇门通向哪里。点名牌就把门口选作落点，过门仍要自己走过去。
export function DoorLabels({ grid, width, height, disabled, onPick }: {
  grid: TerrainGrid
  width: number
  height: number
  disabled: boolean
  onPick: (door: Tile) => void
}) {
  const doors = useMemo(() => doorLabels(grid, width, height), [grid, width, height])
  return <>{doors.map(({ tile, name, shown, below }) => {
    const fx = (tile.x + 0.5) / grid.width * 100, fy = (tile.y + 0.5) / grid.height * 100
    return <button key={tile.x + ',' + tile.y} type="button" data-testid="big-map-door" data-shown={shown} disabled={disabled}
      title={'通往' + name + '，点一下选门口为目的地'} aria-label={'通往' + name}
      className={'absolute cursor-pointer border-edge pointer-coarse:before:absolute pointer-coarse:before:-inset-x-1 pointer-coarse:before:-inset-y-2.5 '
        + 'focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-gold ' + (shown
        ? 'rounded-[3px] border bg-panel-solid/90 px-1.5 text-[11px] leading-4 whitespace-nowrap text-text hover:bg-gold'
        : 'size-2 -translate-x-1/2 -translate-y-1/2 rounded-full border bg-gold')}
      style={shown
        ? { left: fx + '%', top: `calc(${fy}% ${below ? '+' : '-'} ${below ? LABEL_GAP : LABEL_GAP + LABEL_HEIGHT}px)`, height: LABEL_HEIGHT, transform: `translateX(-${fx}%)` }
        : { left: fx + '%', top: fy + '%' }}
      onPointerDown={event => event.stopPropagation()}
      onClick={event => { event.stopPropagation(); onPick(tile) }}>{shown && name}</button>
  })}</>
}
