// 与配图工作台 REST 接口通信：读 revision、合并、CAS 写入。
// 插件不能直接拿到 dsh-tavern-image 的内存 definitionsStore，所以走它自己开放的 HTTP 接口。

import { spawn } from 'node:child_process'

export const TRAIT_KEYS = Object.freeze([
  'feature', 'face', 'faceBack',
  'bodySFW', 'bodySFWBack', 'lowerSFW', 'lowerSFWBack',
  'bodyNSFW', 'bodyNSFWBack', 'lowerNSFW', 'lowerNSFWBack',
  'negative',
])

const OUTFIT_KEYS = Object.freeze(['upper', 'upperBack', 'lower', 'lowerBack', 'shoes', 'accessory', 'full', 'back', 'negative'])

const norm = value => String(value ?? '').toLowerCase().replace(/\s+/g, '')
const clean = value => String(value ?? '').trim()
const aliasList = value => String(value ?? '').split(/[,，\n]/).map(clean).filter(Boolean)

let cachedBase = ''

const STATE_PATH = '/dsh-tavern-gen/api/state'
const SAVE_PATH = '/dsh-tavern-gen/api/save'

async function probeState(base) {
  try {
    const res = await fetch(base + STATE_PATH, { signal: AbortSignal.timeout(1500) })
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

/** 找到工作台接口；端口每次启动会变，失败时重扫。 */
export async function resolveWorkbench(force = false) {
  if (cachedBase && !force) {
    const state = await probeState(cachedBase)
    if (state) return { base: cachedBase, state }
  }
  const ports = await listeningPorts()
  for (const port of ports) {
    const base = 'http://127.0.0.1:' + port
    const state = await probeState(base)
    if (state) { cachedBase = base; return { base, state } }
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
    const { base, state } = await resolveWorkbench(attempt > 0)
    const revision = state.characters.revision
    const list = structuredClone(state.characters.characters ?? [])
    const result = mergeCharacter(list, incoming)
    let res
    try {
      res = await fetch(base + SAVE_PATH, {
        method: 'POST', headers: { 'content-type': 'application/json' },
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
