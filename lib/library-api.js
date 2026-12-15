// 与配图工作台 REST 接口通信：读 revision、合并、CAS 写入。
// 插件不能直接拿到 dsh-tavern-image 的内存 definitionsStore，所以走它自己开放的 HTTP 接口。
//
// 工作台接口挂在 DSH 的 WebServer 上，且是 auth: 'required' 路由：匿名请求会 401。
// 现在的做法是：由 index.js 在宿主进程里注册一个只认本插件随机请求头的认证器，
// 再把 WebServer 的 origin 交给这里直接请求；不再扫监听端口。
// 只有在拿不到宿主 origin 的老宿主上，才退回旧版的「扫端口」探测。

import { spawn } from 'node:child_process'
import { readFileSync as fsReadFileSync, statSync as fsStatSync } from 'node:fs'

export const TRAIT_KEYS = Object.freeze([
  'feature', 'face', 'faceBack',
  'bodySFW', 'bodySFWBack', 'lowerSFW', 'lowerSFWBack',
  'bodyNSFW', 'bodyNSFWBack', 'lowerNSFW', 'lowerNSFWBack',
  'negative',
])

export const OUTFIT_KEYS = Object.freeze(['upper', 'upperBack', 'lower', 'lowerBack', 'shoes', 'accessory', 'full', 'back', 'negative'])

const norm = value => String(value ?? '').toLowerCase().replace(/\s+/g, '')
const clean = value => String(value ?? '').trim()
const aliasList = value => String(value ?? '').split(/[,，\n]/).map(clean).filter(Boolean)

let cachedBase = ''
let cachedHeaders = {}
let preferredLocator = null

/**
 * 设置首选的工作台地址来源（index.js 在宿主侧调用）。
 * @param {(() => ({ base?: string, headers?: Record<string, string> } | null)) | null} locator
 */
export function setWorkbenchLocator(locator) {
  preferredLocator = typeof locator === 'function' ? locator : null
  cachedBase = ''
  cachedHeaders = {}
}

const STATE_PATH = '/dsh-tavern-gen/api/state'
const SAVE_PATH = '/dsh-tavern-gen/api/save'

async function probeState(base, headers = {}) {
  try {
    const res = await fetch(base + STATE_PATH, { headers, signal: AbortSignal.timeout(1500) })
    if (!res.ok) return null
    const json = await res.json()
    return json?.characters?.revision ? json : null
  } catch { return null }
}

function listeningPorts() {
  return new Promise(resolve => {
    const ports = new Set()
    let child
    try {
      const isWin = process.platform === 'win32'
      child = spawn(isWin ? 'netstat' : 'ss', isWin ? ['-ano', '-p', 'tcp'] : ['-ltnp'], { windowsHide: true })
    } catch { resolve([]); return }
    let buffer = ''
    child.stdout?.on('data', chunk => { buffer += chunk })
    child.on('error', () => resolve([]))
    child.on('close', () => {
      for (const line of buffer.split(/\r?\n/)) {
        if (!/LISTEN/i.test(line)) continue
        const hit = /(?:127\.0\.0\.1|0\.0\.0\.0|\[::1?\]|::):(\d+)/.exec(line)
        if (hit) ports.add(Number(hit[1]))
      }
      resolve([...ports])
    })
  })
}

/** 找到工作台接口；优先宿主给的 origin，拿不到才回退旧版扫端口。 */
export async function resolveWorkbench(force = false) {
  if (preferredLocator) {
    let target = null
    try { target = await preferredLocator() } catch { target = null }
    if (target?.base) {
      const headers = target.headers || {}
      const state = await probeState(target.base, headers)
      if (state) {
        cachedBase = target.base
        cachedHeaders = headers
        return { base: target.base, state, headers }
      }
      throw new Error('已找到配图工作台（' + target.base + '），但接口没有接受本插件的请求（认证未通过）。请确认 DSH Tavern 已完整重启，且 dsh-tavern-image 已启用。')
    }
  }
  if (cachedBase && !force) {
    const state = await probeState(cachedBase, cachedHeaders)
    if (state) return { base: cachedBase, state, headers: cachedHeaders }
  }
  const ports = await listeningPorts()
  for (const port of ports) {
    const base = 'http://127.0.0.1:' + port
    const state = await probeState(base, cachedHeaders)
    if (state) { cachedBase = base; return { base, state, headers: cachedHeaders } }
  }
  cachedBase = ''
  throw new Error('找不到配图工作台接口：确认 DSH 生图插件（dsh-tavern-image）已启用、界面打开过')
}

export function validateIncoming(input) {
  const errors = []
  if (!input || typeof input !== 'object' || Array.isArray(input)) return ['入参必须是对象']
  const name = clean(input.name)
  if (!name) errors.push('name 必填')
  if (input.match !== undefined && typeof input.match !== 'string' && !Array.isArray(input.match)) errors.push('match 只能是字符串或字符串数组')
  const traits = input.traits
  if (traits !== undefined) {
    if (!traits || typeof traits !== 'object' || Array.isArray(traits)) errors.push('traits 必须是对象')
    else {
      for (const key of Object.keys(traits)) {
        if (!TRAIT_KEYS.includes(key)) errors.push('traits 里不允许的键「' + key + '」，只接受：' + TRAIT_KEYS.join('、'))
        else if (typeof traits[key] !== 'string') errors.push('traits.' + key + ' 必须是字符串')
      }
    }
  }
  const outfits = input.outfits
  if (outfits !== undefined) {
    if (!Array.isArray(outfits)) errors.push('outfits 必须是数组')
    else outfits.forEach((outfit, index) => {
      if (!outfit || typeof outfit !== 'object' || Array.isArray(outfit)) { errors.push('outfits[' + index + '] 必须是对象'); return }
      if (!clean(outfit.name)) errors.push('outfits[' + index + '].name 必填')
      for (const key of Object.keys(outfit)) {
        if (key === 'name' || key === 'default' || key === 'enabled' || key === 'id') continue
        if (!OUTFIT_KEYS.includes(key)) errors.push('outfits[' + index + '] 里不允许的键「' + key + '」')
        else if (typeof outfit[key] !== 'string') errors.push('outfits[' + index + '].' + key + ' 必须是字符串')
      }
    })
  }
  return errors
}

const newId = prefix => prefix + Math.random().toString(36).slice(2, 10).padEnd(8, '0')

function normalizeOutfit(outfit) {
  const out = { id: clean(outfit.id) || newId('o_'), name: clean(outfit.name), enabled: outfit.enabled !== false }
  for (const key of OUTFIT_KEYS) if (typeof outfit[key] === 'string') out[key] = clean(outfit[key])
  if (outfit.default === true) out.default = true
  return out
}

export function normalizeIncoming(input) {
  const traits = {}
  for (const key of TRAIT_KEYS) if (typeof input.traits?.[key] === 'string' && clean(input.traits[key])) traits[key] = clean(input.traits[key])
  const outfits = Array.isArray(input.outfits) ? input.outfits.map(normalizeOutfit) : []
  return {
    name: clean(input.name),
    match: aliasList(input.match).join(', '),
    note: clean(input.note),
    group: clean(input.group),
    continuity: clean(input.continuity),
    formCues: clean(input.formCues),
    traits,
    outfits,
  }
}

/** 把一条记录并进现有数组：命中只补空字段，服装按名字合并。 */
export function mergeCharacter(list, raw) {
  const incoming = raw?.traits || raw?.outfits ? raw : normalizeIncoming(raw || {})
  const traits = incoming.traits ?? {}
  const outfits = incoming.outfits ?? []
  const nameKey = norm(incoming.name)
  const incomingAliases = aliasList(incoming.match).map(norm)
  const index = list.findIndex(existing => norm(existing.name) === nameKey ||
    aliasList(existing.match).map(norm).some(alias => alias && (alias === nameKey || incomingAliases.includes(alias))))
  const filled = []
  const skipped = []
  const outfitsAdded = []

  if (index < 0) {
    const record = {
      id: newId('c_'), name: incoming.name, match: incoming.match, group: incoming.group, enabled: true,
      formCues: incoming.formCues, continuity: incoming.continuity, note: incoming.note,
      inject: {}, cards: [], outfitRefs: [], traits: { ...traits },
      outfits: outfits.length ? outfits : [{ id: newId('o_'), name: '常服', default: true, enabled: true }],
    }
    if (!record.outfits.some(outfit => outfit.default === true)) record.outfits[0].default = true
    list.push(record)
    return { action: 'created', id: record.id, filled: Object.keys(record.traits), skipped, outfitsAdded: record.outfits.map(outfit => outfit.name) }
  }

  const existing = list[index]
  existing.traits ||= {}
  for (const [key, value] of Object.entries(traits)) {
    if (!clean(existing.traits[key])) { existing.traits[key] = value; filled.push(key) }
    else if (clean(existing.traits[key]) !== value) skipped.push(key)
  }
  for (const [field, incomingValue] of [['note', incoming.note], ['group', incoming.group], ['continuity', incoming.continuity], ['formCues', incoming.formCues]]) {
    if (!clean(existing[field]) && incomingValue) { existing[field] = incomingValue; filled.push(field) }
  }
  const merged = [...new Set([...aliasList(existing.match), ...aliasList(incoming.match)])]
  existing.match = merged.join(', ')
  existing.outfits ||= []
  for (const outfit of outfits) {
    if (existing.outfits.some(item => item.name === outfit.name)) continue
    const isFirst = existing.outfits.length === 0
    existing.outfits.push({ ...outfit, default: outfit.default === true || isFirst })
    outfitsAdded.push(outfit.name)
  }
  if (existing.outfits.length && !existing.outfits.some(outfit => outfit.default === true)) existing.outfits[0].default = true
  return { action: 'merged', id: existing.id, filled, skipped, outfitsAdded }
}

/** 读 → 合并 → 整组写回，revision 冲突时重读重试。 */
export async function saveCharacter(input) {
  const errors = validateIncoming(input)
  if (errors.length) return { ok: false, stage: 'validate', errors }
  const incoming = normalizeIncoming(input)
  if (input.dryRun === true) {
    const { state } = await resolveWorkbench()
    const probe = structuredClone(state.characters.characters ?? [])
    const result = mergeCharacter(probe, incoming)
    return { ok: true, dryRun: true, ...result }
  }
  let lastError = ''
  for (let attempt = 0; attempt < 3; attempt++) {
    const { base, state, headers } = await resolveWorkbench(attempt > 0)
    const revision = state.characters.revision
    const list = structuredClone(state.characters.characters ?? [])
    const result = mergeCharacter(list, incoming)
    let res
    try {
      res = await fetch(base + SAVE_PATH, {
        method: 'POST', headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ target: 'characters', content: { revision, characters: list } }),
        signal: AbortSignal.timeout(15000),
      })
    } catch (error) { lastError = String(error?.message || error); cachedBase = ''; continue }
    const text = await res.text()
    if (res.ok) return { ok: true, ...result, revision: revision }
    if (res.status === 409 || /REVISION|CONFLICT/i.test(text)) { lastError = 'revision 冲突'; cachedBase = ''; continue }
    return { ok: false, stage: 'save', status: res.status, errors: [text.slice(0, 400)] }
  }
  return { ok: false, stage: 'save', errors: ['连续三次写入失败：' + (lastError || '未知原因')] }
}

/**
 * 反向同步：给人物库里每个角色换一批新 id。
 * 生图插件把「这一局里角色的永久外貌覆盖 / 当前穿着」按角色 id 存在本局的 turn data 里
 * （applyCharacterSnapshot 用 id 找覆盖），换 id 之后旧覆盖不再命中，本局接下来出图就按人物库当前保存项走。
 * 只动 id，其它字段原样保留。
 */
export async function rotateCharacterIds() {
  let lastError = ''
  for (let attempt = 0; attempt < 3; attempt++) {
    const { base, state, headers } = await resolveWorkbench(attempt > 0)
    const revision = state.characters.revision
    const list = structuredClone(state.characters.characters ?? [])
    const taken = new Set(list.map(item => String(item?.id ?? '')))
    const rotated = []
    for (const item of list) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue
      if (item.enabled === false || !clean(item.name)) continue
      let nextId = newId('c_')
      while (taken.has(nextId)) nextId = newId('c_')
      taken.add(nextId)
      rotated.push({ name: clean(item.name), from: String(item.id ?? ''), to: nextId })
      item.id = nextId
    }
    if (!rotated.length) return { ok: true, rotated: [], revision }
    let res
    try {
      res = await fetch(base + SAVE_PATH, {
        method: 'POST', headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ target: 'characters', content: { revision, characters: list } }),
        signal: AbortSignal.timeout(15000),
      })
    } catch (error) { lastError = String(error?.message || error); cachedBase = ''; continue }
    const text = await res.text()
    if (res.ok) return { ok: true, rotated, revision }
    if (res.status === 409 || /REVISION|CONFLICT/i.test(text)) { lastError = 'revision 冲突'; cachedBase = ''; continue }
    return { ok: false, stage: 'save', status: res.status, errors: [text.slice(0, 400)] }
  }
  return { ok: false, stage: 'save', errors: ['连续三次写入失败：' + (lastError || '未知原因')] }
}

/** 精简列表，给工具调用者查重用。 */
export async function listCharacters({ query = '', limit = 40 } = {}) {
  const { state } = await resolveWorkbench()
  const keyword = norm(query)
  const all = state.characters?.characters ?? []
  const matched = keyword
    ? all.filter(item => norm(item.name).includes(keyword) || aliasList(item.match).some(alias => norm(alias).includes(keyword)))
    : all
  return {
    ok: true,
    total: all.length,
    matched: matched.length,
    characters: matched.slice(0, Math.max(1, Math.min(80, Number(limit) || 40))).map(item => ({
      id: item.id,
      name: item.name,
      match: item.match || '',
      filledTraits: Object.entries(item.traits ?? {}).filter(([, value]) => clean(value)).map(([key]) => key),
      outfits: (item.outfits ?? []).filter(outfit => outfit.enabled !== false).map(outfit => outfit.name),
    })),
  }
}

// ---- 与生图插件自带 characterAutoUpdate 的共存提示 --------------------------------------------
// 工具里拿不到 gameId，也读不到它的内存配置（/api/state 的 config 不含这个键），所以只读磁盘上的
// config.json，用来在回执里说明「本局仍在用局内快照追踪穿着与永久变化」。只读，绝不写。
const IMAGE_CONFIG = new URL('../../dsh-tavern-image/config.json', import.meta.url)
let autoUpdateCache = { stamp: 0, value: null }

export function characterAutoUpdateEnabled() {
  try {
    const info = fsStatSync(IMAGE_CONFIG)
    if (autoUpdateCache.stamp === info.mtimeMs) return autoUpdateCache.value
    const json = JSON.parse(fsReadFileSync(IMAGE_CONFIG, 'utf8'))
    const value = json?.characterAutoUpdate !== false
    autoUpdateCache = { stamp: info.mtimeMs, value }
    return value
  } catch { return null }
}

export function coexistenceNotice() {
  if (characterAutoUpdateEnabled() !== true) return ''
  return '注意：生图插件仍开着 characterAutoUpdate，本局的人物穿着与永久变化由它写进局内快照（turn data）。' +
    '本插件写的是人物库底稿；若该角色本局已有覆盖字段，这里的改动要等下一局才在画面里体现。'
}
