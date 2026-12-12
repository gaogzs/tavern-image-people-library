// dsh-tavern-people-library：把值得复用的角色外观沉淀进 DSH 生图插件的 人物库。
// 工具内部自己完成「找接口 → 读 revision → 合并 → CAS 写入」，模型只需一次调用。

import { coexistenceNotice, listCharacters, saveCharacter, resolveWorkbench } from './library-api.js'

export const name = 'dsh-tavern-people-library'
export const inject = ['tavern']

const SAVE_DESCRIPTION = [
  '把这一局出现的角色外观写进生图插件的人物库，跨局复用；以后出图直接引用名字即可。',
  '只写跨局不变的外观（发色发型、瞳色、五官、体型、印记、惯用服装），不写当前穿着、情绪、动作、镜头或画风词。',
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
        face: { type: 'string', description: '正面脸：发色发型、眼型瞳色、五官。' },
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

export function apply(ctx) {
  const tavern = ctx?.tavern
  if (!tavern || typeof tavern.registerTool !== 'function') {
    console.warn('[人物库插件] 当前 Tavern 不支持 registerTool，插件未注册任何工具')
    return
  }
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
    execute: async input => summarize(await saveCharacter(input ?? {})),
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

  // 启动时静默探一次接口，方便面板显示「已连上 / 未连上」。
  void resolveWorkbench().then(
    () => console.info('[人物库插件] 已连上配图工作台接口'),
    error => console.warn('[人物库插件] 暂未连上配图工作台：' + (error?.message || error)),
  )

  ctx.effect?.(() => () => { for (const dispose of disposers) { try { dispose?.() } catch {} } })
}
