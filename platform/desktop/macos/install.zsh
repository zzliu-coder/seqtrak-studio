#!/bin/zsh
set -euo pipefail

source_dir=${0:A:h}
repository=${1:-"$HOME/Desktop/seqtrak"}
runtime=${2:-""}
destination="$HOME/Applications/SEQTRAK Studio.app"
bridge_port=$(node -p 'require(process.argv[1]).selectPort()' "$repository/mcp/bridge-contract.cjs")
studio_version=$(cat "$repository/VERSION")
version=45.5.0
arch=$(uname -m)
if [[ "$arch" == x86_64 ]]; then arch=x64; fi
if [[ ! -r "$repository/mcp/seqtrak-mcp.js" || ! -r "$repository/platform/desktop/studio-desktop-relay.cjs" ]]; then
  echo "找不到 Studio 源码目录：$repository" >&2
  exit 1
fi
if pgrep -f "^$destination/Contents/MacOS/Electron( |$)" >/dev/null; then
  echo "请先退出 SEQTRAK Studio，再运行安装脚本。" >&2
  exit 1
fi

scratch=$(mktemp -d "${TMPDIR:-/tmp}/seqtrak-installer.XXXXXX")
trap 'python3 -c '\''import shutil, sys; shutil.rmtree(sys.argv[1])'\'' "$scratch"' EXIT
if [[ -z "$runtime" && -d "$destination" ]]; then
  runtime=$destination
elif [[ -z "$runtime" ]]; then
  file="electron-v$version-darwin-$arch.zip"
  release="https://github.com/electron/electron/releases/download/v$version"
  curl -fL --retry 2 "$release/$file" -o "$scratch/$file"
  curl -fLsS --retry 2 "$release/SHASUMS256.txt" -o "$scratch/SHASUMS256.txt"
  (cd "$scratch" && awk -v file="$file" '$2 == file || $2 == "*" file {print}' SHASUMS256.txt > expected-sha.txt &&
    test -s expected-sha.txt && shasum -a 256 -c expected-sha.txt)
  ditto -x -k "$scratch/$file" "$scratch/runtime"
  runtime="$scratch/runtime/Electron.app"
fi

bundle="$scratch/SEQTRAK Studio.app"
ditto "$runtime" "$bundle"
plist="$bundle/Contents/Info.plist"
plutil -replace CFBundleIdentifier -string io.seqtrakstudio.dock "$plist"
plutil -replace CFBundleName -string 'SEQTRAK Studio' "$plist"
plutil -replace CFBundleDisplayName -string 'SEQTRAK Studio' "$plist"
plutil -replace CFBundleShortVersionString -string "$studio_version" "$plist"
plutil -replace CFBundleVersion -string "$studio_version" "$plist"
plutil -replace CFBundleIconFile -string 'Studio-Selected.icns' "$plist"
plutil -replace NSBluetoothAlwaysUsageDescription -string '连接 SEQTRAK 的蓝牙 MIDI。' "$plist"
plutil -replace NSBluetoothPeripheralUsageDescription -string '连接 SEQTRAK 的蓝牙 MIDI。' "$plist"
plutil -replace NSLocalNetworkUsageDescription -string '在本地网络与 SEQTRAK 传输工程。' "$plist"

resources="$bundle/Contents/Resources"
mkdir -p "$resources/app"
cp "$source_dir/main.cjs" "$resources/app/"
cp "$source_dir/Studio.icns" "$resources/Studio-Selected.icns"
node - "$resources/app" "$repository" "$bridge_port" <<'NODE'
const fs = require('node:fs');
const path = require('node:path');
const [dir, repository, port] = process.argv.slice(2);
const bridgePort = Number(port);
fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
  name: 'seqtrak-studio-dock', productName: 'SEQTRAK Studio', version: fs.readFileSync(path.join(repository, 'VERSION'), 'utf8').trim(), main: 'main.cjs'
}));
fs.writeFileSync(path.join(dir, 'studio-location.json'), JSON.stringify({
  repository: fs.realpathSync(repository), port: 18982, bridgePort
}));
NODE
codesign --force --deep --sign - "$bundle"
codesign --verify --deep --strict "$bundle"
mkdir -p "$HOME/Applications"
previous=''
if [[ -d "$destination" ]]; then
  backup_dir=$(mktemp -d "$HOME/Applications/.seqtrak-previous.XXXXXX")
  previous="$backup_dir/SEQTRAK Studio.app"
  mv "$destination" "$previous"
fi
if ! mv "$bundle" "$destination"; then
  if [[ -n "$previous" ]]; then mv "$previous" "$destination"; fi
  exit 1
fi
echo "$destination"
if [[ -n "$previous" ]]; then echo "旧版本：$previous"; fi
