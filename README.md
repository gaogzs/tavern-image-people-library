> **本仓库已从 Skill 改为插件。** 原 `image-people-library` Skill 已删除：它要求讲述模型自己扫端口、拼 JSON、处理 409 冲突，实际跑起来不可靠。现在是 Tavern 插件 `dsh-tavern-people-library`，注册两个工具，读写逻辑全在代码里。
>
> 仓库名沿用了旧的（`tavern-skill-image-people-library`），内容与名称不符时以本文为准。

# dsh-tavern-people-library

DSH Tavern 插件：把正文里值得复用的角色外观写进 **DSH 生图插件**（`dsh-tavern-image`）的人物库，跨局复用同一串外观 tag。

以前这是一份 Skill，要模型自己扫端口、读 revision、拼 JSON、处理 409 冲突。现在是插件里的两个工具，那些事都在代码里做完了。

## 工具

| 工具 | 作用 |
|---|---|
| `save_image_character` | 写入/合并一条人物记录。命中同名或别名时**只补空字段**，已有内容不覆盖；服装按名字合并 |
| `list_image_characters` | 查人物库现有记录（id、姓名、别名、已填字段、服装名），用来查重 |

两个工具都在 `play` / `card` / `story` 模式下可见。

## 消息操作栏里的三颗图标按钮（浏览器侧）

`client.js` 用 `tavernUi.registerMessageAction` 注册「扫描人物入库」「扫描新衣装」「同步人物库到本局」。宿主把它们渲染成消息下方的一排插件按钮；`client.js` 再注入一段样式和一段摆位脚本，改造成 24px 的小图标，挪进酒馆自带的正文操作栏那一排图标的**右边**（生图图标之后、用量/时间之前），悬停显隐、最新一条常显，和其他图标一致。

- 定位方式：按按钮的 `title`/文字认领本插件的按钮（宿主没有给插件专属类名），再测下方 `dsh-tavern-story-row-actions` 最后一个图标的坐标，用 `transform` 平移过去；同时给末尾的用量/时间留出图标组的位置。
- 同一排里如果还混有别的插件的消息按钮，就不移出文档流（避免连带搬走别的按钮），只缩成小图标留在原处。
- 这套摆位依赖酒馆当前的 DOM 类名（`.dsh-tavern-story-row-actions` 等），不是公开接口，酒馆大改版后可能要跟着调。

「扫描人物入库」：读这一轮的正文 → 用这局的后台模型（`tavern.runTask`）挑出正文里有专名、写到外貌的角色 → 整理成人物库记录 → 逐条走 `saveCharacter` 合并写入（只补空字段）。扫完会在该轮下面挂一条结果提示（自定义媒体项 `dsh-tavern-people-library/scan-note`），同轮只留最新一条。

「扫描新衣装」：同一套流程，但**只针对人物库里已有的角色**，让模型找出这段正文里出现的新衣装（换装、礼服、制服、泳装等），按服装名合并进那个角色的 `outfits`；库里没有的名字直接跳过，不新建角色，也不动 `traits`；新衣装不设 `default`。结果提示挂在 `dsh-tavern-people-library/outfit-note`。

- 需要这局配置了后台模型，否则按钮会报错（错误会显示在酒馆的错误提示里）。
- 扫描用的是同一套入库标准：只收主角/玩家角色/有专名且写到外貌的主要 NPC/玩家要求记住的人，只写跨局不变的外观，正文没写的不编。
- 模型回复解析容忍代码围栏和前后说明文字；多出来的字段会被丢掉，不会因为模型多写一个键就整条失败。
- 修改 `client.js` 刷新页面即生效；修改宿主侧 `lib/*.js` 需要完整重启 DSH。

## 「同步人物库到本局」图标按钮（反向同步）

生图插件第一次收到某个角色的局内更新时，会把当时的 `traits` 冻成 `baseTraits`、按**角色 id** 存进本局的 turn data；之后在人物库里手动改的内容不会自动进这一局（同局里旧覆盖一直盖在人物库上面）。turn data 按插件隔离，外插件写不了，所以这里的做法是：

- 给人物库里每个启用角色**换一个新 id**（只动 `id`，其它字段原样保留），用同一套 HTTP 写回人物库。旧覆盖是按旧 id 记的，换 id 后不再命中，本局接下来出图就按人物库当前保存项走（`applyCharacterSnapshot` 找不到该 id 的覆盖）。
- 点完在那一轮下面挂一条结果提示（`dsh-tavern-people-library/sync-note`）。

按钮位于「扫描人物入库」右边，同样是 24px 图标（两个循环箭头），调用宿主侧 `dsh-tavern-people-library/sync`。

副作用（同步就等于「人物库覆盖本局」）：

- 本局这几个角色被自动记录下来的「永久外貌变化」（留疤、剪发等）与「当前穿着」会被清掉，回到人物库当前保存项 / 默认服装，之后随正文重新追踪。
- 生图插件「角色历史」里旧 id 的条目恢复时会报找不到角色（只是一次报错，不动数据）。
- 需要本局有已结算的轮次可挂提示；`getTurn` 拿不到时只是不挂提示，同步照常完成。

## 与生图插件自带「角色自动更新」的分工

生图插件自己有个 `characterAutoUpdate`（默认开启）。两条通路写的是**不同地方**，不会互相覆盖：

```
characterAutoUpdate           本插件
person 库 definitions.json      ← 不碰
turn data（局内快照，挂在楼层）  ← 不碰
```

| | `characterAutoUpdate` | 本插件 |
|---|---|---|
| 写哪儿 | 每一轮的 **turn data**（局内快照） | **人物库** `definitions.json` |
| 管什么 | 已入库角色的永久变化（留疤、剪发）与**当前穿着** | 跨局的外观底稿 |
| 生命周期 | 跟着聊天记录，换局清零 | 永久 |
| 能不能建新人物 | **不能**，`id` 查不到直接抛错 | 就是为这个做的 |

它补不了的缺口，正是本插件存在的理由：

- 库外新角色只能写进单张图的 `appearance`，下一张长相就漂
- 新角色没有 `current.outfit` 记录，每张图得重述穿着
- 一条非法更新会连累整轮（同轮主角的换衣记录一起作废）

### 唯一的摩擦：局内覆盖优先

人物库的写入**不会立刻改变进行中的局**。原因在生图插件：第一次收到角色更新时会把当时的 `traits` 冻成 `baseTraits`，之后 `overlay.traits` 覆盖在上层，不再跟库同步。

所以工具回执里会附一句提示（只在检测到 `characterAutoUpdate` 开启时出现）：

> 注意：生图插件仍开着 characterAutoUpdate，本局的人物穿着与永久变化由它写进局内快照（turn data）。本插件写的是人物库底稿；若该角色本局已有覆盖字段，这里的改动要等下一局才在画面里体现。

想让改动立刻进现有局，唯一办法是让正文明确写一次变化（例如「她染了头发」），模型会发一条 `permanent` 更新覆盖上去。

### 为什么不做「自动禁用 characterAutoUpdate」

做不到，而且不该做：

- 生图插件的工作台接口只接受 `target: 'characters'` / `'outfits'`，没有配置写入通道；`/api/state` 返回的 `config` 也不含这个键，连读都读不到
- 插件工具里拿不到 `gameId`，没法读 turn data 做冲突检测
- 禁用它等于丢掉「当前穿着」追踪 —— 那是本插件明确不做的部分，每张图都得重新描述衣着，出图反而更不稳

本插件对它的唯一动作是**只读**：启动后读一次 `../dsh-tavern-image/config.json` 的 `characterAutoUpdate`（带 mtime 缓存），仅用于回执提示，绝不写回。

## 安装

1. 把整个目录放到

   ```
   <profile-data>/tavern/data/plugins/dsh-tavern-people-library/
   ```

2. 重启 DSH Tavern
3. 插件面板里确认 `dsh-tavern-people-library` 已启用

也可以直接跑仓库里的 `install.ps1`：

```powershell
git clone https://github.com/gaogzs/tavern-skill-image-people-library.git
cd tavern-skill-image-people-library
pwsh -File install.ps1 -DataDir "$env:USERPROFILE\.dsh\profile-data\tavern\data"
```

## 卸载

1. 删掉 `<profile-data>/tavern/data/plugins/dsh-tavern-people-library/\` 整个目录
2. 重启 DSH Tavern

人物库里的记录仍然留在 `dsh-tavern-image/definitions.json`，卸载插件不会删数据。

## 依赖

- `dsh-tavern-image` 已启用，且界面至少打开过一次（它自己起 HTTP 接口，插件靠它读写人物库）
- 插件**不直写** `definitions.json`：那个文件只在生图插件启动时被读一次，直写既看不到也会被覆盖

## 它自己处理掉的事

- **工作台地址与认证**：工作台接口挂在 DSH 的 WebServer 上（`/dsh-tavern-gen/api/*`），且是 `auth: 'required'` 路由——匿名请求会 401。插件启动时用 `connection.authentication.register()` 注册一个**只认本插件专属随机请求头**的认证器（把 `connection.createPeer({ principal: { kind: 'owner' } })` 作为承认的 Peer），再用 `webServer.getOrigin()` 拿到地址直接请求；随机串每次启动新生成、只在内存里，不落盘。宿主没有 `connection`/`webServer` 的老版本才退回旧版「扫监听端口」的探测
- **revision 冲突**：`409` 或 `REVISION/CONFLICT` 时重读、重合并、重写，最多三次
- **字段白名单**：`traits` 只接受 12 个键（`feature / face / faceBack / bodySFW / bodySFWBack / lowerSFW / lowerSFWBack / bodyNSFW / bodyNSFWBack / lowerNSFW / lowerNSFWBack / negative`），多一个键直接返回可读错误，而不是让模型撞 `INVALID_ARGUMENT`
- **自动补默认服装**：新建记录时若没给 `outfits`，自动建一套 `default: true` 的「常服」

## 写入什么

只写**跨局不变**的外观：发色发型、瞳色、五官、体型、印记、惯用服装。

不写：当前穿着（那是 MVU 的 `主角/当前穿着` 和生图插件的 `current.outfit` 管的）、情绪、动作、镜头、画风词。

主体范围：主角、玩家角色、有专名且正文给过外貌的主要 NPC、玩家明确要求记住的人。守卫、侍者、司机、群演这类一次性路人不要入库。

## 与配图插件的关系

```
本插件 save_image_character
      ↓ HTTP（读 state → 合并 → 带 revision 写回）
dsh-tavern-image 的内存 definitionsStore + definitions.json + backups/
      ↓
人物库面板 / 出图时的外貌宏
```

生图插件也把自己的人物库注册成只读 provider（`tavern.registerImageLibrary`），但那是给别人**读**的，写入没有跨插件通道，所以只能走它的 HTTP 接口。

## 已知限制

- 生图插件没启动、或没打开过工作台界面时，工具会报「找不到配图工作台接口」
- 同一角色不同形态（变身、伪装）不新建第二条：把差异写进 `traits.face` 或单独建一套 `outfits`

## 许可

MIT
