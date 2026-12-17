#!/bin/sh
# The release builder pins these values to the adjacent, tested tarball.
set -eu
name='@PACKAGE_NAME@'
filename='@PACKAGE_FILE@'
expected='@SHA256@'
home=${DSH_HOME:-"$HOME/.dsh"}
fail() { printf '%s\n' "$1" >&2; exit 1; }

cd "$(dirname "$0")"
case "$(uname -s):$filename" in
  Linux:*-Linux.tgz) [ "$#" -gt 0 ] || set -- web ;;
  Darwin:*-macOS.tgz) ;;
  *) fail '安装包与当前系统不匹配。请下载对应系统的 ZIP。' ;;
esac
case "$(uname -m)" in
  arm64|aarch64) arch=arm64 ;;
  x86_64|amd64) arch=x64 ;;
  *) fail '该安装包仅支持 ARM64 和 x64。' ;;
esac
action='install'
target='desktop'
case "${1:-install}" in
  install) action='install'; target='desktop' ;;
  remove) action='remove'; target='desktop' ;;
  web) action='install'; target='web' ;;
  remove-web) action='remove'; target='web' ;;
  *) fail '参数只能是 install、remove、web 或 remove-web。' ;;
esac

profile="$home/profiles/$target"
if [ "$target" = 'desktop' ]; then
  if [ -n "${DSH_APP:-}" ]; then
    app="$DSH_APP"
  else
    app="/Applications/DeepSeek Harness.app"
    if [ ! -d "$app" ]; then app="$HOME/Applications/DeepSeek Harness.app"; fi
  fi
  cli="$app/Contents/Resources/runtime/cli/bin/dsh"
  [ -x "$cli" ] || fail '未找到 DeepSeek Harness 的内置命令。请确认桌面版安装在“应用程序”中，或通过 DSH_APP 指定路径。'
  [ -f "$profile/package.json" ] || fail '请先启动一次 DeepSeek Harness，完成初始化后按 ⌘Q 完全退出，再重新运行。'
  if [ -t 0 ] && [ -x /usr/bin/pgrep ] && /usr/bin/pgrep -x "DeepSeek Harness" >/dev/null 2>&1; then
    fail '请先保存工作，按 ⌘Q 完全退出 DeepSeek Harness，再重新运行。'
  fi
else
  cli=${DSH_BIN:-dsh}
  if [ "${cli#*/}" != "$cli" ]; then
    [ -x "$cli" ] || fail "未找到指定的 dsh 命令：$cli"
  else
    command -v "$cli" >/dev/null 2>&1 || fail '未找到 dsh 命令。请确认已安装 DeepSeek Harness CLI 后再重新运行。'
  fi
  if [ "$action" = 'install' ] && [ ! -f "$profile/package.json" ]; then
    "$cli" web --help >/dev/null
  fi
fi

if [ "$action" = 'remove' ]; then
  "$cli" plugin --profile "$target" remove "$name"
  if [ "$target" = 'desktop' ]; then
    printf '%s\n' '大云屋工作台已从桌面版移除。原有会话与独立安装的 Skill 保留。'
  else
    printf '%s\n' '大云屋工作台已从 DSH Web 移除。原有会话与独立安装的 Skill 保留。'
  fi
  exit 0
fi

[ -f "$filename" ] || fail '找不到插件包。请先完整解压，再从解压后的目录运行。'
digest() {
  if [ -x /usr/bin/shasum ]; then
    /usr/bin/shasum -a 256 "$1" | /usr/bin/awk '{print $1}'
  elif command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print $1}'
  else
    fail '未找到 SHA-256 校验工具（shasum 或 sha256sum）。'
  fi
}
[ "$(digest "$filename")" = "$expected" ] || fail '插件包校验失败，请重新获取完整安装包。'

# pnpm records a file: reference, so it must outlive the extracted ZIP folder.
cache="$home/plugin-packages/$name/$expected"
mkdir -p "$cache"
if [ ! -e "$cache/$filename" ]; then cp -n "$filename" "$cache/$filename"; fi
[ "$(digest "$cache/$filename")" = "$expected" ] || fail '本地安装包缓存校验失败，已停止。'
if [ "$target" = 'desktop' ]; then
  printf '%s\n' '正在为 DeepSeek Harness 桌面版安装大云屋工作台…'
else
  printf '%s\n' '正在为 DeepSeek Harness Web 安装大云屋工作台…'
fi
"$cli" plugin --profile "$target" add "$cache/$filename"
dir="$profile/node_modules/$name"
[ -f "$dir/dist/client.js" ] && [ -f "$dir/dist/skills.json" ] || fail '未能加载完整的插件文件，请检查安装输出。'
for skill in reimbursement-submit attendance-push wiki-standards dev-readme; do
  [ -f "$dir/skills/cloudhouse-$skill/SKILL.md" ] || fail "缺少技能 cloudhouse-$skill。"
done
bundled="$dir/dist/lark/$arch/lark-cli"
[ -f "$bundled" ] || fail '安装包缺少飞书 CLI，请下载当前系统的完整 ZIP。'
[ -x "$bundled" ] || chmod u+x "$bundled"
"$bundled" --version || fail '内置飞书 CLI 无法启动，请检查系统权限。'
printf '%s\n' '飞书 CLI 已就绪。首次使用请在工作台「环境与账号」中完成授权。'
if [ "$target" = 'desktop' ]; then
  printf '%s\n' '安装完成。重新打开 DeepSeek Harness，点击侧栏「大云屋工作台」。'
else
  printf '%s\n' '安装完成。运行 dsh web 启动服务后，点击侧栏「大云屋工作台」。'
fi
