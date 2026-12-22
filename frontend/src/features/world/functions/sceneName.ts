import type { SceneId } from '@/apis/world/objects/campus/SceneId'

// 地图数据只有场景代号，没有中文名。这里只收录已开放片区，其余仍显示代号。
const names: Readonly<Record<string, string>> = {
  // 大礼堂区
  'auditorium-outdoor': '大礼堂外', 'library-road': '图书馆前', shuimu: '水木清华', 'academy-road': '清华学堂外',
  'library-north': '北馆外', foyer: '门厅', stage: '舞台', wings: '后台', academy: '清华学堂', gongzi: '工字厅',
  reading: '老馆阅览室', stacks: '北馆书库', optics: '科学馆', tongfang: '同方部',
  // 近春园区
  'jinchunyuan-garden': '近春园', 'north-bank': '荷塘北岸', 'south-bank': '荷塘南岸', linyixie: '临漪榭', boathouse: '船坞',
  tide: '水下书房', 'lotus-tea': '荷塘茶室', 'bio-hall': '生物标本馆', nocturne: '赏月亭',
  // 二校门
  'old-gate-outdoor': '二校门', 'old-college': '一教外', 'old-east': '机械馆外', zhaolan: '照澜院', 'zhaolan-west': '照澜院西',
  'zhaolan-east': '照澜院东', post: '邮局', darkroom: '暗房', study: '一教教室', mechanics: '机械馆', salon: '花房咖啡',
  // 桃李园
  'taoli-outdoor': '桃李园', 'north-dorm': '北宿舍区', 'south-dorm': '南宿舍区', dingxiang: '丁香园外', canteen: '夜宵厅',
  bakery: '面包坊', patio: '阳光房', repair: '修车铺', clove: '丁香园', waves: '听涛园', rain: '雨水花园',
  // 东操
  'east-sports-outdoor': '东操', courts: '篮排球场', 'arena-plaza': '综合体育馆外', 'north-court': '北馆球场',
  'canal-road': '广播台外', 'east-turf': '棒球场', grove: '世纪林', vehicle: '车辆实验室', 'east-labs': '科研楼外',
  clubhouse: '队员休息厅', relay: '接力训练室', radio: '播音室', arena: '综合体育馆', 'court-north': '冰壶馆', broadcast: '广播台',
  swimming: '游泳馆', circuits: '电路实验室', aero: '风洞实验室'
}

export function sceneName(scene: SceneId): string {
  return Object.hasOwn(names, scene) ? names[scene] ?? scene : scene
}
