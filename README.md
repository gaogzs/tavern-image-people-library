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

- **端口发现**：工作台端口每次启动都变（实测 10962 → 11367）。插件先解析 `netstat`/`ss` 的监听端口，逐个探测 `GET /dsh-tavern-gen/api/state` 直到命中，结果缓存；任何一次写失败就重扫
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
