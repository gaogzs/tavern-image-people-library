#!/usr/bin/env sh
# image-people-library 安装脚本（macOS / Linux）
# 用法：在仓库根目录执行 sh install.sh
# 可用环境变量指定目标目录：
#   SKILLS_DIR=/path/to/tavern/data/skills sh install.sh

set -eu

NAME="image-people-library"
SRC_DIR="$(cd "$(dirname "$0")" && pwd)/$NAME"
SKILLS_DIR="${SKILLS_DIR:-$HOME/.dsh/profile-data/tavern/data/skills}"

if [ ! -f "$SRC_DIR/SKILL.md" ]; then
  echo "找不到 $NAME/SKILL.md，请在仓库根目录运行本脚本" >&2
  exit 1
fi

if [ ! -d "$SKILLS_DIR" ]; then
  echo "目标目录不存在，正在创建：$SKILLS_DIR"
  mkdir -p "$SKILLS_DIR"
fi

TARGET="$SKILLS_DIR/$NAME"
if [ -e "$TARGET" ]; then
  BACKUP="$TARGET.bak-$(date +%Y%m%d-%H%M%S)"
  echo "已存在同名 Skill，先备份到：$BACKUP"
  cp -R "$TARGET" "$BACKUP"
  rm -rf "$TARGET"
fi

cp -R "$SRC_DIR" "$TARGET"

echo ""
echo "安装完成：$TARGET"
echo "重启 Tavern（或刷新设置）后应在 Skill 列表里看到 $NAME"
