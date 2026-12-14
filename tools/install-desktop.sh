#!/bin/sh
# The release builder pins these values to the adjacent, tested tarball.
set -eu
name='@PACKAGE_NAME@'
filename='@PACKAGE_FILE@'
expected='@SHA256@'
app="/Applications/DeepSeek Harness.app"
if [ ! -d "$app" ]; then app="$HOME/Applications/DeepSeek Harness.app"; fi
cli="$app/Contents/Resources/runtime/cli/bin/dsh"
home=${DSH_HOME:-"$HOME/.dsh"}
profile="$home/profiles/desktop"
fail() { printf '%s\n' "$1" >&2; exit 1; }

cd "$(dirname "$0")"
[ -x "$cli" ] || fail '未找到 DeepSeek Harness 的内置命令。请确认桌面版安装在“应用程序”中。'
[ -f "$profile/package.json" ] || fail '请先启动一次 DeepSeek Harness，完成初始化后按 ⌘Q 完全退出，再重新运行。'
if [ -t 0 ] && /usr/bin/pgrep -x "DeepSeek Harness" >/dev/null 2>&1; then
  fail '请先保存工作，按 ⌘Q 完全退出 DeepSeek Harness，再重新运行。'
fi
case "${1:-install}" in
  remove)
    "$cli" plugin --profile desktop remove "$name"
    printf '%s\n' '大云屋工作台已从桌面版移除。原有会话与独立安装的 Skill 保留。'
    exit 0
    ;;
  install) ;;
  *) fail '参数只能是 install 或 remove。' ;;
esac

[ -f "$filename" ] || fail '找不到插件包。请先完整解压，再从解压后的目录运行。'
digest() { /usr/bin/shasum -a 256 "$1" | /usr/bin/awk '{print $1}'; }
[ "$(digest "$filename")" = "$expected" ] || fail '插件包校验失败，请重新获取完整安装包。'

# pnpm records a file: reference, so it must outlive the extracted ZIP folder.
cache="$home/plugin-packages/$name/$expected"
mkdir -p "$cache"
if [ ! -e "$cache/$filename" ]; then cp -n "$filename" "$cache/$filename"; fi
[ "$(digest "$cache/$filename")" = "$expected" ] || fail '本地安装包缓存校验失败，已停止。'
printf '%s\n' '正在为 DeepSeek Harness 桌面版安装大云屋工作台…'
"$cli" plugin --profile desktop add "$cache/$filename"
dir="$profile/node_modules/$name"
[ -f "$dir/dist/client.js" ] && [ -f "$dir/dist/skills.json" ] || fail '桌面版未能加载完整的插件文件，请检查安装输出。'
for skill in reimbursement-submit attendance-push wiki-standards dev-readme; do
  [ -f "$dir/skills/cloudhouse-$skill/SKILL.md" ] || fail "缺少技能 cloudhouse-$skill。"
done
printf '%s\n' '安装完成。重新打开 DeepSeek Harness，点击侧栏「大云屋工作台」。'
