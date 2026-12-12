# 安装 dsh-tavern-people-library 到 DSH Tavern
# 用法（仓库根目录）：
#   pwsh -File install.ps1 -DataDir "$env:USERPROFILE\.dsh\profile-data\tavern\data"
# 参数：
#   -DataDir   必填。tavern\data 的绝对路径（下面应有 plugins\ 目录）
#   -Force     目标已存在时直接覆盖（默认先备份到 .import-backup\<时间戳>）
#   -WhatIf    只打印将要做什么

param(
  [Parameter(Mandatory = $true)][string]$DataDir,
  [switch]$Force,
  [switch]$WhatIf
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$folder = 'dsh-tavern-people-library'

if (!(Test-Path $DataDir)) { throw "找不到 DataDir：$DataDir" }
$DataDir = (Resolve-Path $DataDir).Path
if (!(Test-Path (Join-Path $DataDir 'plugins'))) { throw "$DataDir 下没有 plugins\，确认这是 tavern\data 目录" }

# dsh home = <data>\..\..\..  （data = <dsh>\.dsh\profile-data\tavern\data）
$dshHome = (Resolve-Path (Join-Path $DataDir '..\..\..')).Path
$hostModule = Join-Path $dshHome 'apps\dsh-tavern\tavern-plugin\lib\domain\user-plugins.js'
if (!(Test-Path $hostModule)) { throw "找不到宿主模块：$hostModule。请确认 DataDir 指向 DSH Tavern 的 profile-data\tavern\data" }
$hostUrl = 'file:///' + ($hostModule -replace '\\', '/')

$target = Join-Path $DataDir ('plugins\' + $folder)
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'

Write-Host "目标：$target"
if ($WhatIf) { Write-Host '[dry] 将复制 lib/、package.json、cordis.patch.yml 并生成 .tavern-entry.mjs'; return }

if ((Test-Path $target) -and (-not $Force)) {
  $backup = Join-Path $DataDir ('.import-backup\' + $stamp + '\plugins\' + $folder)
  New-Item -ItemType Directory -Force -Path (Split-Path $backup -Parent) | Out-Null
  Copy-Item $target $backup -Recurse -Force
  Write-Host "已备份旧版本到：$backup"
}

New-Item -ItemType Directory -Force -Path $target | Out-Null
foreach ($item in @('lib', 'package.json', 'cordis.patch.yml', 'README.md')) {
  $src = Join-Path $root $item
  if (!(Test-Path $src)) { Write-Host "  ! 跳过缺失的 $item"; continue }
  if (Test-Path $src -PathType Container) {
    $dst = Join-Path $target $item
    if (Test-Path $dst) { Remove-Item $dst -Recurse -Force }
    Copy-Item $src $dst -Recurse -Force
  } else {
    Copy-Item $src (Join-Path $target $item) -Force
  }
  Write-Host "  ✓ $item"
}

# 生成 Tavern 插件守卫入口（绝对路径来自本机，不能直接分发，所以在这里生成）
$guard = @"
// Tavern 自动生成，请勿修改：插件加载或启动出错时只记日志，不影响 DSH 启动。
import { rmSync, writeFileSync } from 'node:fs'
import { registerRunningUserPlugin } from "$hostUrl"
const record = status => { try { writeFileSync(new URL("./.tavern-status.json", import.meta.url), JSON.stringify({ ...status, at: new Date().toISOString() })) } catch {} }
const clearRestart = () => { try { rmSync(new URL("./.tavern-restart.json", import.meta.url), { force: true }) } catch {} }
const report = (stage, error) => {
  console.warn("[Tavern 插件] plugins/$folder" + ' ' + stage + '失败：' + (error && error.stack || error))
  record({ ok: false, stage, message: String(error && error.message || error).slice(0, 500) })
}
export const name = "$folder"
export async function apply(ctx, config) {
  let disposed = false
  let child, release
  const mount = async () => {
    let plugin = null
    try {
      const mod = await import(new URL("./lib/index.js", import.meta.url).href)
      const value = typeof mod.apply === 'function' ? mod : mod.default
      plugin = typeof value === 'function' ? { apply: value } : value && typeof value.apply === 'function' ? value : null
      if (!plugin) report('加载', new Error('入口没有导出 apply 函数'))
    } catch (error) { report('加载', error); return }
    if (!plugin || disposed) return
    const runtimeName = typeof plugin.name === 'string' && plugin.name ? plugin.name : name
    try {
      release = registerRunningUserPlugin("$folder", { folder: "$folder", sha256: "", bound: false, origin: "global", cardIds: [], runtimeName })
      ctx.effect?.(() => release)
      child = ctx.plugin({ name: runtimeName, inject: plugin.inject, apply: childContext => plugin.apply(childContext, config) })
      await child.await()
      if (disposed) return
      record({ ok: true })
      clearRestart()
    } catch (error) {
      release?.()
      if (child) await child.dispose()
      if (!disposed) report('启动', error)
    }
  }
  const appReady = ctx.get?.('appReady')
  if (process.env.DSH_TAVERN_EAGER_USER_PLUGINS !== '1' && appReady && typeof appReady.onReady === 'function') {
    let readyNow = false
    let timer = null
    const unsub = appReady.onReady(() => {
      if (disposed) return
      if (readyNow === false) {
        readyNow = 'callback'
        timer = setTimeout(() => { if (!disposed) void mount() }, 50)
        timer.unref?.()
      }
    })
    if (readyNow === false) {
      ctx.effect?.(() => () => { disposed = true; unsub?.(); if (timer) clearTimeout(timer) })
      return
    }
    if (timer) { clearTimeout(timer); timer = null }
  }
  ctx.effect?.(() => () => { disposed = true })
  await mount()
}
"@
Set-Content (Join-Path $target '.tavern-entry.mjs') -Value $guard -Encoding UTF8
Write-Host '  ✓ .tavern-entry.mjs（含本机宿主路径）'

Write-Host ''
Write-Host '安装完成。下一步：'
Write-Host '  1. 重启 DSH Tavern'
Write-Host '  2. 插件面板确认 dsh-tavern-people-library 已启用'
Write-Host '  3. 先打开一次「生图工作台」再玩，工具才能连上人物库接口'
