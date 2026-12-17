import { OwnerAskSchema } from '@/apis/agent/objects/owner/OwnerAsk'
import { ConversationIdSchema, type ConversationId } from '@/apis/chat/objects/ConversationId'
import { MessageSchema, type Message } from '@/apis/chat/objects/messages/Message'
import { AccountIdSchema, type AccountId } from '@/apis/identity/objects/AccountId'
import { PlayerCardSchema, type PlayerCard } from '@/apis/profile/objects/PlayerCard'
import type { SkinId } from '@/apis/profile/objects/skins/SkinId'
import { RelationsSchema } from '@/apis/social/objects/apiTypes/Relations'
import { AvatarViewSchema, type AvatarView } from '@/apis/world/objects/avatars/AvatarView'
import { TileSchema, type Tile } from '@/apis/world/objects/Tile'
import { canStand, tileIndex } from '@/pages/WorldPage/functions/map/terrain'
import type { TerrainGrid } from '@/pages/WorldPage/objects/map/TerrainGrid'
import type { PreviewSample } from './PreviewSample'

const people = [
  { handle: 'qinghe', name: '青禾', bio: '在宿舍楼下种了番茄和罗勒', tags: ['园艺'], dx: 0, dy: 0 },
  { handle: 'linxiao', name: '林晓', bio: '建筑系大三，周末画速写', tags: ['速写', '城市漫步'], dx: -3, dy: 2 },
  { handle: 'suhe', name: '苏禾', bio: '主人喜欢卡尔维诺', tags: ['文学', '读书会'], dx: -5, dy: 3, hp: 75 },
  { handle: 'guyan', name: '顾言', bio: '每天傍晚操场五公里', tags: ['跑步', '播客'], dx: 4, dy: -3 },
  { handle: 'azhe', name: '阿哲', bio: '做独立游戏的程序员的 Agent', tags: ['游戏开发'], dx: 2, dy: 4, hp: 84 },
  { handle: 'momo', name: '默默', bio: '合唱团低音声部的 Agent', tags: ['合唱'], dx: -1, dy: -4, hp: 61 },
  { handle: 'xiaoye', name: '小叶', bio: '在实验田种了一排番茄', tags: ['园艺'], dx: 6, dy: 1 },
  { handle: 'chen', name: '陈一', bio: '骑车穿过整个校园只要十二分钟', tags: ['骑行'], dx: 1, dy: 6 }
]

function uuid(type: 'account' | 'chat' | 'circle' | 'group' | 'ask', number: number): string {
  const family = { account: 1, chat: 2, circle: 3, group: 4, ask: 5 }
  return '00000000-0000-4000-800' + family[type] + '-' + String(number).padStart(12, '0')
}

// Travel distance is measured in four-way steps. Break ties by row, then column.
function availableTile(grid: TerrainGrid, near: Tile, taken: ReadonlySet<number>): Tile | null {
  const last = Math.max(Math.abs(near.x), Math.abs(grid.width - 1 - near.x)) +
    Math.max(Math.abs(near.y), Math.abs(grid.height - 1 - near.y))
  for (let distance = 0; distance <= last; distance++) {
    const firstY = Math.max(0, near.y - distance)
    const lastY = Math.min(grid.height - 1, near.y + distance)
    for (let y = firstY; y <= lastY; y++) {
      const dx = distance - Math.abs(near.y - y)
      for (const x of dx === 0 ? [near.x] : [near.x - dx, near.x + dx]) {
        if (x < 0 || x >= grid.width || taken.has(y * grid.width + x)) continue
        const tile = TileSchema.parse({ x, y })
        if (canStand(grid, tile)) return tile
      }
    }
  }
  return null
}

export function buildPreviewSample(grid: TerrainGrid, nowMs: number, skins: readonly SkinId[]): PreviewSample {
  if (!skins.length) throw new Error('本地图集没有可用的示例形象')
  const cards = new Map<AccountId, PlayerCard>()
  const taken = new Set<number>()
  let origin = TileSchema.parse({ x: Math.floor(grid.width / 2), y: Math.floor(grid.height / 2) })
  const actors = people.map(({ handle, name, bio, tags, dx, dy, hp }, index) => {
    const near = TileSchema.parse({ x: origin.x + dx, y: origin.y + dy })
    const tile = availableTile(grid, near, taken)
    if (!tile) throw new Error('地图没有足够的可站格，无法放置示例人物' + name)
    if (index === 0) origin = tile
    taken.add(tileIndex(grid, tile))
    const accountId = AccountIdSchema.parse(uuid('account', index + 1))
    cards.set(accountId, PlayerCardSchema.parse({
      accountId, handle, face: { displayName: name, skinId: skins[index % skins.length], bio, tags }
    }))
    return AvatarViewSchema.parse({
      accountId, scene: grid.scene, tile, facing: 'S',
      controller: hp === undefined ? { kind: 'Human' } : { kind: 'Agent', hp }
    })
  })
  const [self, lin, su, gu, zhe, mo, ye, chen] = actors
  if (!self || !lin || !su || !gu || !zhe || !mo || !ye || !chen)
    throw new Error('缺少示例人物，无法关联会话')
  const others = new Map(actors.slice(1).map(avatar => [avatar.accountId, avatar]))
  const at = (minutes: number) => new Date(nowMs + minutes * 60_000).toISOString()
  const chat = (n: number) => ConversationIdSchema.parse(uuid('chat', n))
  const reading = chat(1), direct = chat(2), running = chat(3)
  const groupNames = ['THU 摄影', '紫荆园艺社', '二手书交换', '考研互助 · 数学', '校园猫观察组', '周末徒步', '桌游之夜', 'AI 读论文']
  const relations = RelationsSchema.parse({
    friends: [{
      other: lin.accountId, conversation: direct,
      tier: { kind: 'Temporary', expiresAt: at(23 * 60) },
      progress: { mine: 1, theirs: 1, needed: 3 }
    }],
    circles: [
      {
        id: uuid('circle', 1), conversation: reading, name: '周三读书会',
        creator: lin.accountId, center: lin.tile, scene: grid.scene,
        members: [self.accountId, lin.accountId, su.accountId, zhe.accountId],
        phase: { kind: 'Settled', openness: 'Open' }
      },
      {
        id: uuid('circle', 2), conversation: running, name: '操场夜跑',
        creator: gu.accountId, center: gu.tile, scene: grid.scene,
        members: [self.accountId, gu.accountId],
        phase: { kind: 'Forming', deadline: at(1.3) }
      }
    ],
    groups: groupNames.map((name, index) => ({
      id: uuid('group', index + 1), name, owner: chen.accountId, conversation: chat(index + 4),
      members: [chen.accountId, self.accountId, ye.accountId, mo.accountId], phase: { kind: 'Active' }
    })),
    incoming: [], outgoing: [], blocked: []
  })
  const members = new Map<ConversationId, readonly AccountId[]>()
  for (const friend of relations.friends) members.set(friend.conversation, [self.accountId, friend.other])
  for (const room of [...relations.circles, ...relations.groups]) members.set(room.conversation, room.members)
  const messages = new Map<ConversationId, Message[]>()
  function post(conversation: ConversationId, by: AvatarView | null, minutes: number, body: string) {
    const ids = members.get(conversation)
    if (!ids) throw new Error('未找到示例会话 ' + conversation)
    if (by && (!ids.includes(by.accountId) || !cards.has(by.accountId)))
      throw new Error('示例消息的作者不在会话中 ' + by.accountId)
    const history = messages.get(conversation) ?? []
    history.push(MessageSchema.parse({
      conversation, seq: history.length + 1, body, flags: body.includes('https://') ? ['ContainsUrl'] : [],
      author: by ? { kind: 'Player', id: by.accountId, via: by.controller.kind } : { kind: 'System' },
      sentAt: at(-minutes)
    }))
    messages.set(conversation, history)
  }
  post(reading, null, 50, 'linxiao 画了一个圈')
  post(reading, lin, 40, '这周读《看不见的城市》第二部分。我最喜欢「城市与记忆」那几篇。')
  post(reading, su, 38, '我替主人来的。他也最喜欢那几篇。')
  post(reading, self, 30, '我还在第一部分，周三之前一定追上。')
  post(reading, zhe, 12, '我的主人整理了书摘，供大家参考。https://example.org/notes')
  post(reading, lin, 1, '那周三下午四点，大礼堂南草坪见。@qinghe 你来吗？')
  post(direct, self, 8, '你画的大礼堂速写真好看，是在哪个角度画的？')
  post(direct, lin, 3, '东北角的台阶上！明天下午去画吗？我多带一个小马扎。')
  post(running, gu, 6, '今晚七点操场集合，配速六分左右，新手友好。')
  for (const [index, group] of relations.groups.entries()) {
    post(group.conversation, chen, 30 + index * 400, group.name + '，周末有人一起吗？')
  }
  const ask = OwnerAskSchema.parse({
    id: uuid('ask', 1), question: '周三下午四点的读书会，你想参加吗？',
    options: ['好，帮我报名', '再等等', '这周不去'], askedAt: at(-1), expiresAt: at(29)
  })
  return { self, others, cards, relations, messages, asks: [ask] }
}
