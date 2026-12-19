// dsh-tavern-people-library：把值得复用的角色外观沉淀进 DSH 生图插件的 人物库。
// 工具内部自己完成「找接口 → 读 revision → 合并 → CAS 写入」，模型只需一次调用。
// 浏览器侧（client.js）在每条写完的消息下方加一个「扫描人物入库」按钮，通过 handle 调用这里的智能扫描。

import { randomBytes } from 'node:crypto'
import { coexistenceNotice, listCharacters, saveCharacter, resolveWorkbench, setWorkbenchLocator, rotateCharacterIds } from './library-api.js'
import { scanTurnCharacters, writeScanNote, writeSyncNote, scanTurnOutfits, writeOutfitNote } from './scan.js'

export const name = 'dsh-tavern-people-library'
export const inject = ['tavern']

// 本插件专属的本机请求头：值每次启动随机生成，只在宿主进程内存里。
const WORKBENCH_HEADER = 'x-dsh-tavern-people-library'
const SCAN_HANDLER = 'dsh-tavern-people-library/scan'
const SYNC_HANDLER = 'dsh-tavern-people-library/sync'
const OUTFIT_HANDLER = 'dsh-tavern-people-library/scan-outfits'

const SAVE_DESCRIPTION = [
  '把这一局出现的角色外观写进生图插件的人物库，跨局复用；以后出图直接引用名字即可。',
  '只写跨局不变的外观（性别、发色发型、瞳色、五官、体型、印记、惯用服装），不写当前穿着、情绪、动作、镜头或画风词。',
  '性别写进 traits.face 的第一项：1girl / 1boy / otokonoko / futanari。',
  '入库对象：主角、玩家角色、有专名且正文给过外貌的主要 NPC、玩家明确要求记住的人。守卫、侍者、司机、群演这类一次性路人不要入库。',
  '同一个人只建一条：命中同名或别名时只补空字段，已有内容不会被覆盖；服装按名字合并。',
  '正文没写的外观留空，不要编。',
].join('\n')

const LIST_DESCRIPTION = '查人物库里已有哪些角色，用来避免重复建档。返回 id、姓名、别名、已填写的字段名与服装名。'

const saveParameters = {
  type: 'object',
  additionalProperties: false,
  required: ['name'],
  properties: {
    name: { type: 'string', description: '人物库里的名字。中文名或惯用称呼。' },
    match: { type: 'string', description: '别名，逗号分隔：花名、绰号、正文里的其他称呼。' },
    note: { type: 'string', description: '给规划模型看的补充（中文一句话）：身份关系、体态习惯等不入 tag 的信息。' },
    group: { type: 'string', description: '可省。分组，如「神盾市」。' },
    continuity: { type: 'string', description: '可省。不可变项（中文）：发色瞳色发长这类每张图都必须一致的设定。' },
    formCues: { type: 'string', description: '可省。形态线索（中文）：变身、伪装等形态如何辨认。' },
    traits: {
      type: 'object',
      additionalProperties: false,
      description: '外观 tag，英文小写逗号分隔。每块 3–8 个，只写可见事实。',
      properties: {
        feature: { type: 'string', description: '标志性特征：印记、义体部位、常戴物。' },
        face: { type: 'string', description: '正面脸：第一项先写性别 tag（1girl / 1boy / otokonoko / futanari），再写发色发型、眼型瞳色、五官。' },
        faceBack: { type: 'string', description: '后脑与颈背。' },
        bodySFW: { type: 'string', description: '上半身体态（衣着状态）。' },
        bodySFWBack: { type: 'string', description: '上半身背面。' },
        lowerSFW: { type: 'string', description: '下半身与腿型（衣着状态）。' },
        lowerSFWBack: { type: 'string', description: '下半身背面。' },
        bodyNSFW: { type: 'string', description: '上半身裸露特征。保留给需要时填写。' },
        bodyNSFWBack: { type: 'string', description: '上半身背面裸露特征。' },
        lowerNSFW: { type: 'string', description: '下半身裸露特征。' },
        lowerNSFWBack: { type: 'string', description: '下半身背面裸露特征。' },
        negative: { type: 'string', description: '这张脸/身体不该出现的特征。' },
      },
    },
    outfits: {
      type: 'array',
      description: '可省。惯用服装，按名字合并；没有就自动建一套「常服」。',
      maxItems: 8,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name'],
        properties: {
          name: { type: 'string', description: '服装名（中文），如「常服」「变身」「礼服」。' },
          upper: { type: 'string', description: '上装 tag。' },
          upperBack: { type: 'string', description: '上装背面。' },
          lower: { type: 'string', description: '下装 tag。' },
          lowerBack: { type: 'string', description: '下装背面。' },
          shoes: { type: 'string', description: '鞋袜 tag。' },
          accessory: { type: 'string', description: '配饰 tag。' },
          full: { type: 'string', description: '整体连身装 tag。' },
          back: { type: 'string', description: '背面整体。' },
          negative: { type: 'string', description: '这套衣服不该出现的特征。' },
          default: { type: 'boolean', description: '是否默认穿着。' },
        },
      },
    },
    dryRun: { type: 'boolean', description: '只检查会新建还是合并、会补哪些字段，不写库。' },
  },
}

const listParameters = {
  type: 'object',
  additionalProperties: false,
  properties: {
    query: { type: 'string', description: '可省。按名字或别名过滤。' },
    limit: { type: 'integer', minimum: 1, maximum: 80, description: '可省。最多返回几条，默认 40。' },
  },
}

const render = (args, text) => [{ type: 'text', text: String(text || '') }]

function summarize(result) {
  if (!result?.ok) {
    const lines = ['失败' + (result?.stage ? '（' + result.stage + '）' : '') + '：']
    for (const error of result?.errors ?? ['未知原因']) lines.push('- ' + error)
    return lines.join('\n')
  }
  const head = result.dryRun ? '（试运行，未写库）' : '已写入人物库'
  const lines = [head + '：' + (result.action === 'created' ? '新建记录' : '合并到已有记录') + '（id ' + result.id + '）']
  if (result.filled?.length) lines.push('已填写：' + result.filled.join('、'))
  if (result.outfitsAdded?.length) lines.push('新增服装：' + result.outfitsAdded.join('、'))
  if (result.skipped?.length) lines.push('已有内容未覆盖：' + result.skipped.join('、'))
  const notice = coexistenceNotice()
  if (notice) lines.push('', notice)
  return lines.join('\n')
}

function summarizeList(result) {
  if (!result?.ok) return '查询失败：' + (result?.errors?.join('；') || '未知原因')
  if (!result.matched) return '人物库里没有匹配的记录（共 ' + result.total + ' 条）。'
  const lines = ['人物库共 ' + result.total + ' 条，匹配 ' + result.matched + ' 条：']
  for (const item of result.characters) {
    lines.push('- ' + item.name + (item.match ? '（别名：' + item.match + '）' : '') +
      '｜已填：' + (item.filledTraits.length ? item.filledTraits.join('/') : '无') +
      '｜服装：' + (item.outfits.length ? item.outfits.join('、') : '无'))
  }
  return lines.join('\n')
}

function headerValue(headers, name) {
  if (!headers) return undefined
  if (typeof headers.get === 'function') return headers.get(name) ?? undefined
  const direct = headers[name] ?? headers[name.toLowerCase()]
  if (Array.isArray(direct)) return direct.length === 1 ? String(direct[0]) : undefined
  return typeof direct === 'string' ? direct : undefined
}

/**
 * 让本插件能匿名以外的身份访问 DSH WebServer 上 auth:'required' 的生图工作台接口：
 * 注册一个只认随机请求头的认证器，并把自己的工作台地址指到 WebServer 的 origin。
 * 宿主缺少 connection / webServer 时返回 false，此时 library-api 退回旧版扫端口探测。
 */
function wireWorkbenchAccess(ctx) {
  const secret = randomBytes(24).toString('base64url')
  const webServer = ctx.get?.('webServer')
  const connection = ctx.get?.('connection')
  const authentication = ctx.get?.('connection.authentication')
  let peer = null
  if (connection && authentication && typeof authentication.register === 'function' && typeof connection.createPeer === 'function') {
    try {
      peer = connection.createPeer({ principal: { kind: 'owner' } })
      const dispose = authentication.register({
        authenticate(request) {
          if (headerValue(request?.headers, WORKBENCH_HEADER) !== secret) return undefined
          return peer && !peer.signal?.aborted ? peer : undefined
        },
      })
      ctx.effect?.(() => () => { try { dispose?.() } catch {} })
    } catch (error) {
      console.warn('[人物库插件] 注册本机认证器失败：' + (error?.message || error))
      peer = null
    }
  }
  const readOrigin = () => {
    try {
      const origin = typeof webServer?.getOrigin === 'function' ? webServer.getOrigin() : ''
      return typeof origin === 'string' ? origin.replace(/\/+$/u, '') : ''
    } catch { return '' }
  }
  setWorkbenchLocator(() => {
    const base = readOrigin()
    if (!base || !peer) return null
    return { base, headers: { [WORKBENCH_HEADER]: secret } }
  })
  return Boolean(peer)
}

export function apply(ctx) {
  const tavern = ctx?.tavern
  if (!tavern || typeof tavern.registerTool !== 'function') {
    console.warn('[人物库插件] 当前 Tavern 不支持 registerTool，插件未注册任何工具')
    return
  }

  const wired = wireWorkbenchAccess(ctx)
  if (!wired) console.warn('[人物库插件] 没有拿到 DSH connection.authentication / webServer，工作台访问退回旧版扫端口方式')

  const disposers = []
  const register = definition => {
    try { disposers.push(tavern.registerTool(definition)) }
    catch (error) { console.warn('[人物库插件] 注册工具「' + definition.name + '」失败：' + (error?.message || error)) }
  }

  register({
    name: 'save_image_character',
    description: SAVE_DESCRIPTION,
    parameters: saveParameters,
    output: { schema: { type: 'string' }, render },
    modes: ['play', 'card', 'story'],
    timeoutMs: 30000,
    execute: async input => summarize(await saveCharacter(input ?? {}).catch(error => ({ ok: false, errors: [String(error?.message || error)] }))),
  })

  register({
    name: 'list_image_characters',
    description: LIST_DESCRIPTION,
    parameters: listParameters,
    output: { schema: { type: 'string' }, render },
    modes: ['play', 'card', 'story'],
    timeoutMs: 15000,
    execute: async input => summarizeList(await listCharacters(input ?? {}).catch(error => ({ ok: false, errors: [String(error?.message || error)] }))),
  })

  // 浏览器侧「扫描人物入库」按钮：读这一轮正文 → 后台模型挑角色 → 写入人物库 → 挂一条结果提示。
  if (typeof tavern.handle === 'function') {
    try {
      tavern.handle(SCAN_HANDLER, async args => {
        const gameId = String(args?.gameId ?? '')
        const turn = Number(args?.turn)
        if (!gameId || !Number.isSafeInteger(turn) || turn < 1) throw new Error('扫描需要有效的 gameId 和轮次')
        const summary = await scanTurnCharacters(tavern, { gameId, turn })
        await writeScanNote(tavern, summary)
        return summary
      })
    } catch (error) {
      console.warn('[人物库插件] 注册扫描处理函数失败：' + (error?.message || error))
    }
    // 浏览器侧「同步人物库到本局」按钮：把人物库当前保存项同步进这一局（清掉本局旧的角色覆盖）。
    try {
      tavern.handle(SYNC_HANDLER, async args => {
        const gameId = String(args?.gameId ?? '')
        const turn = Number(args?.turn)
        if (!gameId || !Number.isSafeInteger(turn) || turn < 1) throw new Error('同步需要有效的 gameId 和轮次')
        const result = await rotateCharacterIds()
        await writeSyncNote(tavern, { gameId, turn }, result)
        if (result?.ok === false) throw new Error('同步失败：' + (result.errors ?? ['未知原因']).join('；'))
        return result
      })
    } catch (error) {
      console.warn('[人物库插件] 注册同步处理函数失败：' + (error?.message || error))
    }
    // 浏览器侧「扫描新衣装」按钮：只给人物库里已有的角色补这段正文里出现的新衣装。
    try {
      tavern.handle(OUTFIT_HANDLER, async args => {
        const gameId = String(args?.gameId ?? '')
        const turn = Number(args?.turn)
        if (!gameId || !Number.isSafeInteger(turn) || turn < 1) throw new Error('衣装扫描需要有效的 gameId 和轮次')
        const summary = await scanTurnOutfits(tavern, { gameId, turn })
        await writeOutfitNote(tavern, summary)
        return summary
      })
    } catch (error) {
      console.warn('[人物库插件] 注册衣装扫描处理函数失败：' + (error?.message || error))
    }
  }

  // 启动时静默探一次接口，方便面板显示「已连上 / 未连上」。
  void resolveWorkbench().then(
    () => console.info('[人物库插件] 已连上配图工作台接口'),
    error => console.warn('[人物库插件] 暂未连上配图工作台：' + (error?.message || error)),
  )

  ctx.effect?.(() => () => { for (const dispose of disposers) { try { dispose?.() } catch {} } })
}
