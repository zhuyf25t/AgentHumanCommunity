import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rename, rm, rmdir } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { atomic, directory, ensure, exists, isObject, json, label, list, readJson, record, releasePattern, safePath, syncDirectory, writeNew } from './files.mts'
import { type Files } from './manifest.mts'
import { loadBundle, loadVerified, readReady } from './verify.mts'

type Package = Readonly<{ files: Files, release: string }>
type Slot = 'a' | 'b'
type Control = { slot: Slot, release: string }
type Source = { kind: 'ready' } | { kind: 'retry', pointer: Control }
type Decision = 'staged' | 'active' | 'submitted'

async function pointer(root: string, kind: 'active' | 'candidate' | 'rejected'): Promise<Control | undefined> {
  const name = kind + '.json'
  if (!await exists(join(root,name))) return
  const raw = record(await readJson(root,name), name, kind === 'active'
    ? ['slot','release','zones','pending'] : ['slot','release'])
  ensure(raw.slot === 'a' || raw.slot === 'b', name + ' 非法槽名')
  if (kind === 'active') {
    record(raw.zones, name + '.zones')
    ensure(list(raw.pending, name + '.pending').length === 0, '当前有待完成的恢复，暂不提交新候选')
  }
  return { slot: raw.slot, release: label(raw.release, name + '.release', releasePattern) }
}

// 与 ArtControl 共用互斥目录。仅在锁内决定槽、变更目录和提交指针，不长时间持锁解码。
async function locked<T>(root: string, action: () => Promise<T>): Promise<T> {
  const lock = join(root,'.publish-lock'), pid = join(lock,'pid')
  for (let attempt = 0; ; attempt++) {
    try {
      await mkdir(lock)
      break
    } catch (error) {
      if (!isObject(error) || error.code !== 'EEXIST' || attempt >= 200) throw error
      await sleep(25)
    }
  }
  try {
    await writeNew(pid, String(process.pid))
    return await action()
  } finally {
    await rm(pid,{ force: true })
    await rmdir(lock)
  }
}

async function writePrepared(root: string, data: Package) {
  const directories = new Set([root])
  for (const [name, bytes] of data.files) {
    const path = join(root,safePath(name))
    const parent = dirname(path)
    await mkdir(parent,{ recursive: true })
    for (let folder = parent; folder !== root; folder = dirname(folder)) {
      ensure(folder !== dirname(folder), '暂存目录越界')
      directories.add(folder)
    }
    await writeNew(path,bytes)
  }
  for (const folder of [...directories].sort((a,b) => b.length-a.length)) await syncDirectory(folder)
  await loadVerified(root, data.release)
}

async function freeSlot(root: string, release: string): Promise<Slot | 'active'> {
  const active = await pointer(root,'active')
  const candidate = await pointer(root,'candidate')
  ensure(!candidate, '已有待安装候选，请在本轮处理完成后重试')
  if (active?.release === release) return 'active'
  const slots: Slot[] = ['a','b']
  for (const slot of slots) {
    if (active?.slot !== slot && !await exists(join(root,'.reading-' + slot))) return slot
  }
  throw new Error('空闲槽仍被读取，请稍后重试')
}

async function checkOrigin(root: string, source: Source, release: string) {
  if (source.kind === 'ready') {
    ensure(await readReady(root) === release, '交付标志已变化，请重新校验')
  } else {
    const retry = await pointer(root,'rejected')
    ensure(retry?.slot === source.pointer.slot && retry.release === release, '被拒候选已变化，请重新校验')
  }
}

export async function publish(data: Package, path: string, submit: boolean, source?: Source): Promise<Decision> {
  const root = resolve(path)
  await mkdir(root,{ recursive: true })
  await directory(root)
  const prepared = await mkdtemp(join(root,'.prepare-'))
  const old = join(root,'.previous-' + randomUUID())
  let replaced = false
  try {
    await writePrepared(prepared,data)
    const result = await locked<Decision>(root, async () => {
      if (source) await checkOrigin(root,source,data.release)
      const target = submit ? await freeSlot(root,data.release) : 'staging'
      if (target === 'active') return 'active'
      const destination = join(root,target)
      if (await exists(destination)) {
        await directory(destination)
        ensure(await exists(join(destination,'manifest.json')), '拒绝覆盖未知目录 ' + destination)
        await rename(destination,old)
        replaced = true
      }
      try {
        await rename(prepared,destination)
      } catch (error) {
        if (replaced) await rename(old,destination)
        throw error
      }
      await syncDirectory(root)
      if (target === 'staging') {
        await atomic(join(root,'ready.json'), json({ release: data.release }))
        return 'staged'
      }
      await atomic(join(root,'candidate.json'), json({ slot: target, release: data.release }))
      return 'submitted'
    })
    if (replaced) {
      // 不递归删除含未知文件或损坏的旧目录，保留原物供运维检查。
      try {
        const previous = record(await readJson(old,'manifest.json'), 'manifest.json')
        await loadVerified(old,label(previous.release,'manifest.json.release',releasePattern))
        await rm(old,{ recursive: true, force: true })
      } catch (error) {
        console.warn('旧目录未清除，请检查 ' + old, String(error))
      }
    }
    return result
  } finally {
    await rm(prepared,{ recursive: true, force: true })
  }
}

export async function submitStored(root: string) {
  if (await exists(join(root,'ready.json'))) {
    const data = await loadBundle(root)
    return { result: await publish(data,root,true,{ kind: 'ready' }), release: data.release }
  }
  const retry = await pointer(root,'rejected')
  ensure(retry, '缺少就绪标志或可重试的候选')
  const data = await loadVerified(join(root,retry.slot),retry.release)
  return { result: await publish(data,root,true,{ kind: 'retry', pointer: retry }), release: data.release }
}
