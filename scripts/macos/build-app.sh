#!/bin/bash
# 只构建和安装独立窗口。用法：build-app.sh [--dev 网址] [输出目录]
# --dev 构建名为 TeXlate Dev 的开发版：标识不同，可与正式版并存，打开所给的网址。
set -euo pipefail
src=$(cd "$(dirname "$0")" && pwd)
name=TeXlate
id=local.texlate.reader
home=http://127.0.0.1:8765/
if [[ ${1:-} == --dev ]]; then
  name="TeXlate Dev"
  id=local.texlate.reader.dev
  home=${2:?--dev 后面要跟网址，如 http://localhost:5207/}
  shift 2
fi
dest=${1:-"$HOME/Applications"}
mkdir -p "$dest"
dest=$(cd "$dest" && pwd)
work=$(mktemp -d "${TMPDIR:-/tmp}/texlate-app.XXXXXXXX")
trap 'rm -rf "$work"' EXIT

app="$work/$name.app"
icons="$work/TeXlate.iconset"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources" "$icons"
cp "$src/Info.plist" "$app/Contents/Info.plist"
set_plist() { plutil -replace "$1" -string "$2" "$app/Contents/Info.plist"; }
set_plist CFBundleName "$name"
set_plist CFBundleIdentifier "$id"
set_plist TeXlateHome "$home"
xcrun swiftc -O -module-cache-path "$work/modules" -target "$(uname -m)-apple-macos14.0" \
  "$src"/app/*.swift -o "$app/Contents/MacOS/TeXlate"

# 复用 Web 图标的矢量原件，并按 macOS 图标网格留透明边。
sips -z 824 824 -s format png "$src/../../web/public/texlate.svg" --out "$work/art.png" >/dev/null
sips -p 1024 1024 "$work/art.png" --out "$work/icon.png" >/dev/null
for size in 16 32 128 256 512; do
  file="$icons/icon_${size}x${size}"
  sips -z "$size" "$size" "$work/icon.png" --out "$file.png" >/dev/null
  sips -z "$((size * 2))" "$((size * 2))" "$work/icon.png" --out "$file@2x.png" >/dev/null
done
iconutil -c icns "$icons" -o "$app/Contents/Resources/TeXlate.icns"
codesign --force --sign - "$app"
ditto "$app" "$dest/$name.app"
echo "$dest/$name.app"
