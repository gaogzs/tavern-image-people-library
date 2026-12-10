# image-people-library

给 **DSH Tavern** 的 `dsh-tavern-image` 插件用的 Skill：让 Agent 在开局生成人设、或剧情里出现新角色时，**自动把角色外观写进人物库**，之后每张图复用同一串 tag —— 不用参考图锁脸，也不会有 IPAdapter 那种条纹伪影。

## 它解决什么问题

DSH 生图插件的人物库（`人物库` 面板）可以存角色的英文 tag，出图时通过人物宏复用。但填入一直靠手动。这个 Skill 把判断和落盘都交给 Agent：

- **谁值得入库**：Agent 自己读正文判断——主角、有专名且复现的 NPC、玩家明说记住的；守卫、侍者、司机、围观群众这类一次性路人**由 Agent 自己滤掉**；
- **什么时候入库**：① 三张通用设定卡开局首轮生成主要角色人设后；② `stat_data.关系` 出现新键；③ 玩家明说「记住这个角色」；
- **怎么写**：把中文散文拆成 `traits` 的 12 个英文 tag 块（`face` / `bodySFW` / `lowerSFW` / `negative` …）与 `outfits` 套装，只写可见事实，不写镜头、画风词和情绪。

## 关键实现细节（踩过的坑）

**不要直写 `definitions.json`。** 插件的 `definitionStore` 只在启动时读一次盘，面板和工具读的是内存副本：直写既看不到，又会被下一次保存覆盖。

正确通道是工作台的 HTTP 接口，带 `revision` 做 compare-and-set：

```
GET  /dsh-tavern-gen/api/state
POST /dsh-tavern-gen/api/save
```

- 新建记录要传**整个 `characters` 数组**（读全量 → 追加 → 整组写回）；`item` 只用于修改已有记录，写不存在的 id 会 404。
- 端口不固定，Skill 里教的是**扫本地监听端口**找到返回 `characters.revision` 的那个。某些端口（如 4310）对所有路径都返回加密字节，那是宿主 IPC，不是这个接口。
- 写完后用 `read_character` 复核——这是唯一算数的验收标准。

## 安装

Skill 就是一个 Markdown 目录，复制到 DSH Tavern 的 skills 目录即可。

**Windows（PowerShell）**

```powershell
.\install.ps1
```

**macOS / Linux**

```bash
./install.sh
```

**手动**：把 `image-people-library/` 整个目录复制到

```
<profile-data>/tavern/data/skills/image-people-library/
```

Windows 默认路径通常是：

```
C:\Users\<你>\.dsh\profile-data\tavern\data\skills\
```

放好后重启 Tavern（或刷新设置），在 Skill 列表里应能看到 `image-people-library`。

## 依赖

- **DSH Tavern** + `dsh-tavern-image` 插件（人物库、`read_character`、工作台接口都来自它）；
- Skill 里提到的「三张通用设定卡」是作者自制的设定卡（神盾市 / 天幕城 / 坠星陆）。**用别的卡也能用**，只是触发时机里「`stat_data.关系` 新增键」这条要换成你自己卡的变量名；没有关系变量时退化为从正文里挑具名且有外观描写的角色。

## 用法

装好后照常游玩即可。想手动触发时说一句：

> 把这个角色存进人物库
> 把正文里出现的那几个人入库

Agent 会按 Skill 判断、拆 tag、走接口写入，并报告「新增了谁 / 合并了谁 / 跳过了谁（附理由）」。

## 文件

```
image-people-library/SKILL.md    Skill 本体（含字段模板、tag 规范、脚本骨架）
install.ps1                      Windows 安装脚本
install.sh                       macOS / Linux 安装脚本
```

## 许可

未附许可文件。要开源给别人用，建议自行补一个（MIT 最省事）。
