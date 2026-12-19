// 手动扫描：读指定轮次的正文 → 让这局的后台模型（tavern.runTask）挑出值得入库的角色外观 →
// 解析成人物库记录 → 逐条走 saveCharacter 合并写入。

import { TRAIT_KEYS, OUTFIT_KEYS, listCharacters, saveCharacter } from './library-api.js'

export const NOTE_KIND = 'dsh-tavern-people-library/scan-note'

const clean = value => String(value ?? '').trim()
const errText = error => String(error?.message || error || '未知错误')

const normName = value => String(value ?? '').toLowerCase().replace(/\s+/g, '')

async function loadRoster() {
  let listed
  try { listed = await listCharacters({ limit: 80 }) } catch (error) {
    throw new Error('连不上配图工作台：' + errText(error))
  }
  const characters = listed?.characters ?? []
  const text = characters.length
    ? characters.map(item => '- ' + item.name +
      (item.match ? '（别名：' + item.match + '）' : '') +
      '｜已填：' + (item.filledTraits.length ? item.filledTraits.join('/') : '无') +
      '｜服装：' + (item.outfits.length ? item.outfits.join('、') : '无')).join('\n')
    : '（还没有任何记录）'
  return { characters, text }
}

function buildPrompt({ turn, text, roster }) {
  return [
    '你在为 DSH 生图插件的人物库做「角色外观入库」整理。下面是一段已写完的剧情正文（第 ' + turn + ' 轮）。',
    '',
    '任务：找出正文里出现过、且值得收进人物库的角色，为每个角色整理一条人物库记录。',
    '',
    '只收这些角色：',
    '- 主角、玩家角色；',
    '- 有专名、正文写到外貌的主要 NPC；',
    '- 玩家明确要求记住的人。',
    '不收：守卫、侍者、司机、群演这类一次性路人；正文没写外貌、也没法从已有记录延续的角色。',
    '',
    '每条记录只写跨局不变的外观：性别、发色发型、瞳色、五官、体型、印记、惯用服装。',
    '不要写当前穿着、情绪、动作、镜头、画风词，也不要写剧情经过。',
    '正文没写的字段就省略，绝对不要编造。',
    '',
    '性别是必填项，不能漏：每个角色的 traits.face 第一项必须先写性别 tag —— 女性 "1girl"、男性 "1boy"、男娘 "otokonoko"、扶她 "futanari"；按正文和设定判断（正文没直说就看体型、称谓、身体描写），拿不准也按最可能的一种写，不要留空。',
    '性别 tag 之后接着写发色发型、瞳色、五官；和性别相关的体型特征（如 flat chest、medium breasts、slim、muscular）写进 bodySFW / lowerSFW。',
    '已有记录的 traits.face 已经填了内容就不用重写（合并不覆盖已有字段）；但只要本轮是在补全该角色的空字段，就把性别 tag 一并带上。',
    '',
    'traits 只能用这些字段（每个字段是英文小写、逗号分隔的 tag，3–8 个，只写可见事实）：',
    'feature / face / faceBack / bodySFW / bodySFWBack / lowerSFW / lowerSFWBack / bodyNSFW / bodyNSFWBack / lowerNSFW / lowerNSFWBack / negative',
    'outfits 每套可用：name（必填，如 常服、变身、礼服）、upper、upperBack、lower、lowerBack、shoes、accessory、full、back、negative、default',
    '',
    '人物库里已有的记录（名字｜已填字段｜服装）：',
    roster,
    '',
    '输出要求：只输出一个 JSON 数组，每个元素是一条记录；除了 name 其他字段都可省略。示例结构：',
    '[',
    '  {',
    '    "name": "人物库里的名字（已有角色沿用库里的名字；新角色用正文里的常用称呼）",',
    '    "match": "别名，逗号分隔，可选",',
    '    "note": "一句话补充：身份关系、体态习惯等不入 tag 的信息，可选",',
    '    "group": "分组，例如 神盾市，可选",',
    '    "continuity": "不可变项（中文）：发色、瞳色、发长这类每张图都必须一致的设定，可选",',
    '    "formCues": "形态线索（中文）：变身、伪装等形态如何辨认，可选",',
    '    "traits": { "face": "1girl, silver long hair, blue eyes, ...", "bodySFW": "slim, ..." },',
    '    "outfits": [ { "name": "常服", "upper": "...", "lower": "...", "default": true } ]',
    '  }',
    ']',
    '没有符合条件的角色就输出 []。不要输出代码围栏，也不要输出任何解释。',
    '',
    '正文：',
    '"""',
    text,
    '"""',
  ].join('\n')
}

/** 从模型回复里抠出 JSON 数组；容忍代码围栏、前后说明文字。 */
export function parseRecords(output) {
  let raw = clean(output)
  if (!raw) return []
  raw = raw.replace(/^```[a-zA-Z]*\s*/u, '').replace(/```\s*$/u, '').trim()
  let value
  try { value = JSON.parse(raw) } catch { value = undefined }
  if (value === undefined) {
    const start = raw.search(/[[{]/u)
    if (start >= 0) {
      const end = raw[start] === '[' ? raw.lastIndexOf(']') : raw.lastIndexOf('}')
      if (end > start) { try { value = JSON.parse(raw.slice(start, end + 1)) } catch { value = undefined } }
    }
  }
  if (value === undefined) return []
  const list = Array.isArray(value) ? value : (value && Array.isArray(value.characters) ? value.characters : [value])
  return list.filter(item => item && typeof item === 'object' && !Array.isArray(item) && clean(item.name))
}

/** 只保留白名单字段，多出来的键直接丢掉，免得模型多写一个键就整条被拒。 */
function sanitizeRecord(raw) {
  const record = { name: clean(raw.name) }
  for (const key of ['note', 'group', 'continuity', 'formCues']) if (typeof raw[key] === 'string') record[key] = raw[key]
  if (typeof raw.match === 'string') record.match = raw.match
  else if (Array.isArray(raw.match)) record.match = raw.match.map(clean).filter(Boolean).join(', ')
  if (raw.traits && typeof raw.traits === 'object' && !Array.isArray(raw.traits)) {
    const traits = {}
    for (const key of TRAIT_KEYS) if (typeof raw.traits[key] === 'string' && clean(raw.traits[key])) traits[key] = raw.traits[key]
    record.traits = traits
  }
  if (Array.isArray(raw.outfits)) {
    const outfits = []
    for (const item of raw.outfits) {
      if (!item || typeof item !== 'object' || Array.isArray(item) || !clean(item.name)) continue
      if (item.enabled === false) continue
      const outfit = { name: clean(item.name) }
      for (const key of OUTFIT_KEYS) if (typeof item[key] === 'string' && clean(item[key])) outfit[key] = item[key]
      if (item.default === true) outfit.default = true
      outfits.push(outfit)
    }
    if (outfits.length) record.outfits = outfits
  }
  return record
}

/**
 * 扫描一轮正文里的角色并写入人物库。
 * @param {object} tavern ctx.tavern
 * @param {{ gameId: string, turn: number }} input
 */
export async function scanTurnCharacters(tavern, { gameId, turn }) {
  const current = await tavern.getTurn({ gameId, turn })
  if (!current) throw new Error('这一轮的正文还没写完或还没结算完，等它写完再点，或换下一轮。')
  const text = clean(current.text)
  if (!text) throw new Error('这一轮没有正文，没什么可扫的。')
  if (typeof tavern.runTask !== 'function') throw new Error('当前 Tavern 版本不支持 runTask，无法做智能扫描。')

  const roster = (await loadRoster()).text
  const prompt = buildPrompt({ turn, text, roster })
  const output = await tavern.runTask({ gameId, prompt, title: '人物库扫描', turn })
  const records = parseRecords(typeof output === 'string' ? output : output?.text)

  const summary = {
    ok: true, gameId, turn: Number(turn), textVersion: current.textVersion,
    scanned: records.length, created: [], merged: [], failed: [],
  }
  const useless = record => !Object.keys(record.traits ?? {}).length && !(record.outfits ?? []).length
    && !record.note && !record.continuity && !record.formCues
  for (const raw of records) {
    const record = sanitizeRecord(raw)
    if (!record.name || useless(record)) continue
    let result
    try { result = await saveCharacter(record) } catch (error) { result = { ok: false, errors: [errText(error)] } }
    if (!result?.ok) { summary.failed.push({ name: record.name, errors: result?.errors ?? ['未知原因'] }); continue }
    const entry = {
      name: record.name, id: result.id,
      filled: result.filled ?? [], skipped: result.skipped ?? [], outfits: result.outfitsAdded ?? [],
    }
    if (result.action === 'created') summary.created.push(entry)
    else summary.merged.push(entry)
  }
  return summary
}

/** 把扫描结果挂到这一轮下面显示（同轮只留最新一条）；失败不影响扫描本身。 */
export async function writeScanNote(tavern, summary) {
  try {
    const items = await tavern.list({ gameId: summary.gameId, turn: summary.turn })
    for (const item of items ?? []) {
      if (item?.kind === NOTE_KIND) { try { await tavern.remove(item.id) } catch {} }
    }
    await tavern.attach({
      gameId: summary.gameId, turn: summary.turn, textVersion: summary.textVersion,
      item: { kind: NOTE_KIND, status: 'ready', data: compactSummary(summary) },
    })
  } catch (error) {
    console.warn('[人物库插件] 写入扫描结果提示失败：' + errText(error))
  }
}

export const SYNC_NOTE_KIND = 'dsh-tavern-people-library/sync-note'

/** 把「人物库 → 本局」同步结果挂到这一轮下面（同轮只留最新一条）；失败不影响同步本身。 */
export async function writeSyncNote(tavern, { gameId, turn }, result) {
  try {
    const current = await tavern.getTurn({ gameId, turn })
    if (!current?.textVersion) return
    const items = await tavern.list({ gameId, turn })
    for (const item of items ?? []) {
      if (item?.kind === SYNC_NOTE_KIND) { try { await tavern.remove(item.id) } catch {} }
    }
    await tavern.attach({
      gameId, turn, textVersion: current.textVersion,
      item: {
        kind: SYNC_NOTE_KIND, status: 'ready',
        data: {
          ok: result?.ok !== false,
          count: (result?.rotated ?? []).length,
          names: (result?.rotated ?? []).map(item => item.name).slice(0, 40),
          errors: result?.errors ?? [],
        },
      },
    })
  } catch (error) {
    console.warn('[人物库插件] 写入同步结果提示失败：' + errText(error))
  }
}

export const OUTFIT_NOTE_KIND = 'dsh-tavern-people-library/outfit-note'

function buildOutfitPrompt({ turn, text, roster }) {
  return [
    '你在为 DSH 生图插件的人物库做「新衣装入库」整理。下面是一段已写完的剧情正文（第 ' + turn + ' 轮）。',
    '',
    '任务：只针对下面「人物库里已有的角色」，找出这段正文里出现的新衣装（换装、礼服、制服、泳装、睡衣等正文明确描写了外观的穿着），整理成服装条目。',
    '',
    '规则：',
    '- 只收已有角色在这段里真正穿上的新衣装；列表里已经有的服装名不要重复输出。',
    '- 只说了"换了衣服"却没写具体什么样子的，不收。',
    '- 每套服装只写正文可确认的可见 tag：upper、upperBack、lower、lowerBack、shoes、accessory、full、back、negative；没有的字段省略，不要编。',
    '- 服装名用中文短名（如 晚礼服、校服、泳装、睡衣）。',
    '- 不要写 default（默认穿搭不在这里改）。',
    '- 不要输出 traits 或其他字段，这个人物已经存在。',
    '- name 必须原样使用下面列表里的名字（或别名）。',
    '',
    '人物库里已有的角色（名字｜别名｜已有服装）：',
    roster,
    '',
    '输出要求：只输出一个 JSON 数组，每个元素一条：',
    '[',
    '  { "name": "人物库里的名字", "outfits": [ { "name": "晚礼服", "full": "black evening dress", "accessory": "silver necklace", "shoes": "high heels" } ] }',
    ']',
    '没有新衣装就输出 []。不要输出代码围栏，也不要输出任何解释。',
    '',
    '正文：',
    '"""',
    text,
    '"""',
  ].join('\n')
}

/** 衣装扫描：只给人物库里已有的角色补新衣装，不新建角色、不动 traits。 */
export async function scanTurnOutfits(tavern, { gameId, turn }) {
  const current = await tavern.getTurn({ gameId, turn })
  if (!current) throw new Error('这一轮的正文还没写完或还没结算完，等它写完再点，或换下一轮。')
  const text = clean(current.text)
  if (!text) throw new Error('这一轮没有正文，没什么可扫的。')
  if (typeof tavern.runTask !== 'function') throw new Error('当前 Tavern 版本不支持 runTask，无法做智能扫描。')

  const { characters, text: roster } = await loadRoster()
  if (!characters.length) throw new Error('人物库还是空的：先用「扫描人物入库」把角色收进来。')

  const prompt = buildOutfitPrompt({ turn, text, roster })
  const output = await tavern.runTask({ gameId, prompt, title: '人物库新衣装', turn })
  const records = parseRecords(typeof output === 'string' ? output : output?.text)

  // 人物库里的名字与别名 → 规范名；库里没有的名字直接跳过，不新建角色
  const known = new Map()
  for (const item of characters) {
    known.set(normName(item.name), item.name)
    for (const alias of String(item.match ?? '').split(/[,，\n]/)) {
      const key = normName(alias)
      if (key && !known.has(key)) known.set(key, item.name)
    }
  }

  const summary = {
    ok: true, gameId, turn: Number(turn), textVersion: current.textVersion,
    scanned: records.length, added: [], skipped: [], failed: [],
  }
  for (const raw of records) {
    const record = sanitizeRecord(raw)
    const name = known.get(normName(record.name))
    if (!name || !(record.outfits ?? []).length) continue
    const outfits = record.outfits.map(outfit => {
      const copy = { ...outfit }
      delete copy.default // 新衣装不抢默认穿搭
      return copy
    })
    let result
    try { result = await saveCharacter({ name, outfits }) } catch (error) { result = { ok: false, errors: [errText(error)] } }
    if (!result?.ok) { summary.failed.push({ name, errors: result?.errors ?? ['未知原因'] }); continue }
    const added = result.outfitsAdded ?? []
    if (result.action === 'created') { summary.skipped.push(name); continue } // 已按库内名字过滤，不应发生；兜底丢弃
    if (added.length) summary.added.push({ name, outfits: added })
    else summary.skipped.push(name)
  }
  return summary
}

/** 把衣装扫描结果挂到这一轮下面（同轮只留最新一条）；失败不影响扫描本身。 */
export async function writeOutfitNote(tavern, summary) {
  try {
    const items = await tavern.list({ gameId: summary.gameId, turn: summary.turn })
    for (const item of items ?? []) {
      if (item?.kind === OUTFIT_NOTE_KIND) { try { await tavern.remove(item.id) } catch {} }
    }
    await tavern.attach({
      gameId: summary.gameId, turn: summary.turn, textVersion: summary.textVersion,
      item: {
        kind: OUTFIT_NOTE_KIND, status: 'ready',
        data: {
          scanned: summary.scanned,
          added: (summary.added ?? []).map(item => ({ name: item.name, outfits: item.outfits })),
          skipped: (summary.skipped ?? []).slice(0, 40),
          failed: summary.failed ?? [],
        },
      },
    })
  } catch (error) {
    console.warn('[人物库插件] 写入衣装扫描提示失败：' + errText(error))
  }
}

/** 挂到媒体项 data 里的精简版结果（≤ 64 KB）。 */
export function compactSummary(summary) {
  return {
    scanned: summary.scanned,
    created: summary.created.map(item => item.name),
    merged: summary.merged.map(item => ({
      name: item.name,
      filled: [...(item.filled ?? []), ...(item.outfits ?? []).map(name => '服装:' + name)],
    })),
    failed: summary.failed.map(item => ({ name: item.name, errors: item.errors })),
  }
}
