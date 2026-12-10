---
name: image-people-library
description: "从正文/卡片里提取角色外观并写进 DSH 生图插件的人物库，自己判断谁值得入库、滤掉一次性路人。走工作台 HTTP 接口带 revision 写入，写后 read_character 复核。开局首轮人设生成后、以及 stat_data 的 关系 出现新键时触发。"
metadata:
  tavern:
    purpose: "card"
---

# 人物库自动入库

把值得复用的角色外观沉淀成人物库记录（`人物库` 面板读的就是它），以后每张图复用同一串 tag，不再靠参考图锁脸。

与 `image-prompt` 的分工：那份负责**怎么出图**，这份负责**什么时候入库、谁值得入库、怎么把散文拆成 tag、怎么落盘**。

## 写入通道（只有一条是有效的）

**不要直写 `definitions.json`。** 插件的 `definitionStore` 只在启动时读一次盘，面板与工具读的是内存副本：直写既看不到，还会被插件下一次保存覆盖。

有效通道是**工作台的 HTTP 接口**：

```
GET  /dsh-tavern-gen/api/state
  → { config, characters: { version, characters, settings, props, outfits, revision }, outfits, worldbook, providers }

POST /dsh-tavern-gen/api/save
  新建：{ target: "characters", content: { revision, characters: [全部记录数组] } }
  改已有：{ target: "characters", content: { revision, item: { id, ...字段 } } }
```

要点：

- `revision` 必填，取自 state（CAS）。冲突（409 / REVISION_CONFLICT）时重读 state、合并、再写；**不要去掉 revision 重试**。
- **新建记录必须传整个 `characters` 数组**（读全量 → 追加 → 整组写回）。用 `item` 写不存在的 id 会 404「人物库里没有这条记录」——`item` 只用于修改已有记录。
- 写成功后内存与磁盘同时更新，自动落 `backups/definitions-*.json`，**不需要 reload**。
- 端口不要写死：启动后可能变。先扫本机监听端口，找那个 `GET /dsh-tavern-gen/api/state` 返回含 `characters` 对象且带 `revision` 的。另有端口（如 4310）对所有路径都返回不可解析的加密字节，那是宿主 IPC，不是这个接口。

**验收标准只有一个**：写完后 `read_character`（不传 name）能列出该角色。看不到就是没写成，别反复重写，回报用户。

## 名单从哪来（别去正文里猜）

适用的三张通用设定卡（`神盾市的故事讲述者` / `天幕城的故事讲述者` / `坠星陆的故事讲述者`）的 `stat_data` 里都有 **`关系`**：

```json
"关系": { "$meta": { "extensible": true } }
```

- 动态键值对象：键=剧情里的名字，值=一句现状文字；初始为空，随剧情增长；面板用 `data-rels` 渲染。
- **值只有一句现状，不含外观**。外观必须从正文里该角色的描写拿；没写过就留空，别编。
- MVU 变量清单（如 `tavern_mvu_overview`）**不列空的可扩展对象**，别因为清单里没有就断定变量不存在，直接看 initvar 原文。

外加入口：`主角/外观`、`背景`、`花名`、`变身形象`（神盾市）、`义体`（天幕城）。

## 触发时机（三种）

**① 开局首轮人设生成后（最重要）**

玩家发出第一句之后，讲述者才现场编主要角色。这一轮结束就入库：

- **主角**：`主角/外观`、`背景`、`花名`、`变身形象`、`义体`。`姓名`/`身份` 可能仍是「尚未定下」，此时 `name` 用玩家自述里的称呼或「主角」，`match` 收 `花名`。
- **NPC**：以 `关系` 的键为准，再从首轮正文给每个键找外观。通常只有 1–3 个。
- `关系` 里可能有非人物条目（组织、宠物、物件）；值还是「尚未定下」的占位先跳过。

**② 后续轮次：`关系` 新增键**

每轮比较 `关系` 键集合，新增的键就是新登场具名角色 → 判断是否入库。比"数出场次数"可靠，它已经滤掉了无名路人。

**③ 玩家明说「记住这个角色」**

无条件入库，即使只出场一次。

反例：不要每轮扫描全文抓所有名字，只按上面三种时机增量处理。

## 谁值得入库（你自己判断，不要回头问用户）

用户明确要求：**一次性、不重要的路人由你判断并滤掉**。

入库：主角、玩家角色；`关系` 里有专名且正文给过外观的；玩家明说记住的；有独立外观设定但还没再出场的。

不入库：`关系` 里没有的临时角色（守卫、侍者、司机、摊主、群像）；只出现一次且无外观描写的；只起氛围作用的；同一个人的另一称呼（合并）。

边界：
- 描写矛盾 → 按最近一次入库，`note` 写「外观待定：<冲突点>」；
- 同一角色不同形态（变身、伪装）→ **不新建第二条**，`match` 承接，形态差异写进 `traits.face` 或单独 `outfits`（如「变身」套装）；
- 绰号、方言称呼一并收进 `match`。

## 记录字段

```json
{
  "id": "c_xxxxxxxx",
  "name": "中文名",
  "match": "别名1, 别名2",
  "group": "",
  "enabled": true,
  "formCues": "",
  "continuity": "发色瞳色发长不可变（中文写）",
  "note": "给规划模型看的补充",
  "inject": {},
  "cards": [],
  "outfitRefs": [],
  "traits": {
    "feature": "", "face": "", "faceBack": "",
    "bodySFW": "", "bodySFWBack": "",
    "lowerSFW": "", "lowerSFWBack": "",
    "bodyNSFW": "", "bodyNSFWBack": "",
    "lowerNSFW": "", "lowerNSFWBack": "",
    "negative": ""
  },
  "outfits": [
    {"id": "o_xxxxxxxx", "name": "常服", "upper": "", "lower": "", "shoes": "", "accessory": "", "full": "", "back": "", "negative": "", "enabled": true, "default": true}
  ]
}
```

- `traits` 那 12 个键是白名单，**多一个键插件就报 `INVALID_ARGUMENT`**（硬拒绝）。
- `id` 用 `c_` / `o_` 加 8–10 位小写字母数字；`enabled` 默认 `true`；至少一套 `outfits` 带 `default: true`。

## tag 规范

- 只写**可见事实**：发色发型、眼型瞳色、体型、服装材质版型、配饰。
- 不写镜头构图（`wide shot`、`close-up` 属场景层）；不写画风词（`masterpiece`、`anime style` 属工作流锚点）；不写情绪与动作。
- 每块 3–8 个 tag，逗号分隔，顺序「部位→特征」：`blue eyes, thin pale brows, small nose`。
- 材质要具体：`translucent plastic raincoat` 优于 `raincoat`；`patent leather shorts` 优于 `black shorts`。
- 中文只出现在 `continuity`、`note`、`outfits[].name`。
- `变身形象` 的武器/法器/服装拆进 outfit；`义体` 拆成具体部位与货色写进 `feature` / `bodySFW`，不写百分比。
- `关系` 里那句现状是关系与处境，不是外观，不要从中提炼 tag。

## 合并而不是覆盖

1. 读 state 取 `revision` 与现有 `characters` 数组。
2. 用 `name` 或 `match` 任一别名匹配（忽略大小写与空格）。
3. 命中：**只补空字段**，已有值不动；`outfits` 按 `name` 合并，同名不覆盖。
4. 未命中：新建，带一套 `default: true` 的 outfit。
5. 整组写回 → `read_character` 复核。

## 脚本骨架

用 `pwsh` 起 `node`，别用正则改 JSON。

```js
// 1) 找接口端口
const ports = [/* 从 netstat / Get-NetTCPConnection 得到的本机监听端口 */]
let BASE = ''
for (const p of ports) {
  try {
    const r = await fetch(`http://127.0.0.1:${p}/dsh-tavern-gen/api/state`, { signal: AbortSignal.timeout(2000) })
    const j = await r.json()
    if (j?.characters?.revision) { BASE = `http://127.0.0.1:${p}`; break }
  } catch { }
}
if (!BASE) throw new Error('找不到人物库接口')

// 2) 读 → 合并 → 整组写回
const state = await (await fetch(BASE + '/dsh-tavern-gen/api/state')).json()
const revision = state.characters.revision
const list = state.characters.characters || []
const k = s => String(s || '').toLowerCase().replace(/\s+/g, '')
const aliases = c => String(c.match || '').split(',').map(k).filter(Boolean)

for (const incoming of /* 本次判定要入库的角色 */ []) {
  const i = list.findIndex(c => k(c.name) === k(incoming.name) || aliases(c).some(a => aliases(incoming).includes(a)))
  if (i < 0) list.push(incoming)
  else {
    const old = list[i]
    old.traits ||= {}
    for (const [key, v] of Object.entries(incoming.traits || {})) if (!String(old.traits[key] ?? '').trim()) old.traits[key] = v
    old.match = [...new Set([...String(old.match || '').split(',').map(s => s.trim()).filter(Boolean), ...String(incoming.match || '').split(',').map(s => s.trim()).filter(Boolean)])].join(', ')
    old.outfits ||= []
    for (const o of incoming.outfits || []) if (!old.outfits.some(x => x.name === o.name)) old.outfits.push(o)
  }
}

const res = await fetch(BASE + '/dsh-tavern-gen/api/save', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ target: 'characters', content: { revision, characters: list } }),
})
console.log(res.status, (await res.text()).slice(0, 300))
```

写完再用 `read_character` 复核一次。

## 兜底：接口完全不可用时

写 `data/plugins/dsh-tavern-image/definitions.json`（形状 `{"version":4,"characters":[],"settings":[],"props":[],"outfits":[]}`），落盘后**必须**让插件重新载入（设置页的「重新载入」，或重启 Tavern），否则不生效且会被覆盖。这是下策，先试接口。

## 与讲述模型的分工

出图时插件会从正文抽**当前穿着**（`characterAutoUpdate` 的时间线快照），那是临时事实、不写库。你只沉淀**跨局不变的外观**。服装的季节性、剧情性变化不进 `traits`，要留就留一套常用 outfit。
