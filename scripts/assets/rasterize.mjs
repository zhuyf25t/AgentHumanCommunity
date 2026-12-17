import { ensure, integer, list } from './files.mts'
import { flood } from './geometry.mts'
import { sample } from './geography.mts'

export { project, segmentDistance } from './geography.mts'

/** @param {readonly unknown[]} elements */
export function rasterize(elements) {
  return sample(elements)
}

/** 在最大四邻连通区内优先选择可容纳半径四格圆盘的位置。狭小场景逐级缩小半径。
 * @param {readonly number[]} gids @param {number} width @param {number} height */
export function chooseReference(gids, width, height) {
  integer(width,'width',1)
  integer(height,'height',1)
  ensure(width*height <= 1048576,'地图面积超出上限')
  const cells = list(gids,'gids',width*height,width*height).map((gid,i) => integer(gid,'gids[' + i + ']',1,3))
  const seen = new Uint8Array(cells.length)
  let max = 0
  const sizes = new Uint32Array(cells.length)
  for (const [i,gid] of cells.entries()) {
    if (gid !== 1 || seen[i]) continue
    const region = flood(cells,width,height,i)
    max = Math.max(max,region.size)
    for (const at of region) {
      seen[at] = 1
      sizes[at] = region.size
    }
  }
  ensure(max > 0,'没有可站立的参考格')
  for (let radius = 4; radius >= 0; radius--) {
    let best = null, distance = Infinity
    for (let y = radius; y < height-radius; y++) for (let x = radius; x < width-radius; x++) {
      if (sizes[y*width+x] !== max) continue
      const d = (x-Math.floor(width/2))**2 + (y-Math.floor(height/2))**2
      if (d >= distance) continue
      let fits = true
      for (let dy = -radius; dy <= radius && fits; dy++) for (let dx = -radius; dx <= radius; dx++) {
        if (dx*dx+dy*dy <= radius*radius && cells[(y+dy)*width+x+dx] !== 1) {
          fits = false
          break
        }
      }
      if (fits) { best = {x,y}; distance = d }
    }
    if (best) return best
  }
  throw new Error('没有可达的参考格')
}
