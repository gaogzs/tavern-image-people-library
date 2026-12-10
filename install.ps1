# image-people-library 安装脚本（Windows PowerShell）
# 用法：在仓库根目录执行 .\install.ps1
# 可用 -SkillsDir 指定目标目录，例如：
#   .\install.ps1 -SkillsDir 'D:\my-profile\tavern\data\skills'

param(
  [string]$SkillsDir = (Join-Path $HOME '.dsh\profile-data\tavern\data\skills')
)

$ErrorActionPreference = 'Stop'
$name = 'image-people-library'
$source = Join-Path $PSScriptRoot $name

if (-not (Test-Path (Join-Path $source 'SKILL.md'))) {
  throw "找不到 $name\SKILL.md，请在仓库根目录运行本脚本"
}

if (-not (Test-Path $SkillsDir)) {
  Write-Host "目标目录不存在，正在创建：$SkillsDir"
  New-Item -ItemType Directory -Path $SkillsDir -Force | Out-Null
}

$target = Join-Path $SkillsDir $name
if (Test-Path $target) {
  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
  $backup = "$target.bak-$stamp"
  Write-Host "已存在同名 Skill，先备份到：$backup"
  Copy-Item $target $backup -Recurse -Force
  Remove-Item $target -Recurse -Force
}

Copy-Item $source $target -Recurse -Force
Write-Host ""
Write-Host "安装完成：$target"
Write-Host "重启 Tavern（或刷新设置）后应在 Skill 列表里看到 $name"
