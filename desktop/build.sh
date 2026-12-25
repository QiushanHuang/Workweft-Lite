#!/bin/bash
# No external packages. The signed bundle is moved into place only after all checks pass.
set -euo pipefail
umask 022
source_dir="$(cd "$(dirname "$0")" && pwd -P)"
if [[ $# -lt 1 || $# -gt 2 || -z "$1" ]]; then
    echo "用法：bash desktop/build.sh 输出目录 [universal|arm64|x86_64]" >&2
    exit 64
fi
case "${2:-universal}" in
    universal) architectures=(arm64 x86_64) ;;
    arm64|x86_64) architectures=("$2") ;;
    *) echo "请选择 universal、arm64 或 x86_64。" >&2; exit 64 ;;
esac
mkdir -p -- "$1"
dest="$(cd "$1" && pwd -P)"
app_name="Workweft 织程 Lite.app"
if [[ -e "$dest/$app_name" || -L "$dest/$app_name" ]]; then
    echo "该目录已有 ${app_name}，请选择新的输出目录。" >&2
    exit 73
fi

logo="$source_dir/workweft-logo.png"
if [[ ! -f "$logo" || -L "$logo" ]]; then
    echo "需要 desktop/workweft-logo.png 图标原件。" >&2
    exit 66
fi

stage="$(mktemp -d "$dest/.workweft-build.XXXXXX")"
trap 'rm -rf -- "$stage"' EXIT
bundle="$stage/$app_name"
iconset="$stage/Workweft.iconset"
mkdir -p "$bundle/Contents/"{MacOS,Resources} "$iconset"
cat "$source_dir/Info.plist" > "$bundle/Contents/Info.plist"
plutil -lint "$bundle/Contents/Info.plist" >/dev/null
python3 -I -B -S "$source_dir/stage_resources.py" "$bundle/Contents/Resources/service"

slices=()
for arch in "${architectures[@]}"; do
    binary="$stage/WorkweftLite-$arch"
    xcrun --sdk macosx swiftc -swift-version 6 -O -target "$arch-apple-macosx14.0" \
        -module-cache-path "$stage/module-cache" -file-prefix-map "$source_dir=desktop" \
        "$source_dir"/{Endpoint,LocalService,Downloads,Page,TabStrip,Window,App,Launcher}.swift \
        -o "$binary"
    slices+=("$binary")
done
executable="$bundle/Contents/MacOS/WorkweftLite"
if [[ ${#slices[@]} == 1 ]]; then
    mv "${slices[0]}" "$executable"
else
    xcrun lipo -create "${slices[@]}" -output "$executable"
fi
for arch in "${architectures[@]}"; do
    xcrun lipo "$executable" -verify_arch "$arch"
done

for size in 16 32 128 256 512; do
    for scale in 1 2; do
        suffix=""
        [[ "$scale" = 1 ]] || suffix="@2x"
        pixels=$((size * scale))
        sips -z "$pixels" "$pixels" "$logo" \
            --out "$iconset/icon_${size}x${size}${suffix}.png" >/dev/null
    done
done
iconutil --convert icns "$iconset" -o "$bundle/Contents/Resources/Workweft.icns"
codesign --sign - --timestamp=none "$bundle"
codesign --verify --strict --all-architectures --verbose=1 "$bundle"
mv -n "$bundle" "$dest/"
if [[ -d "$bundle" ]]; then
    echo "输出目录已存在同名应用，未覆盖。" >&2
    exit 73
fi
printf '%s\n' "$dest/$app_name"
