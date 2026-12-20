#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export PATH="/opt/homebrew/bin:$PATH"

BACKEND_DIR="$ROOT_DIR/backend"
FRONTEND_DIR="$ROOT_DIR/frontend"
PACKAGING_DIR="$ROOT_DIR/packaging"
PYTHON_BIN="$BACKEND_DIR/.venv/bin/python"
PYINSTALLER_BIN="$BACKEND_DIR/.venv/bin/pyinstaller"
BUILD_WORK="$PACKAGING_DIR/build"
BUILD_DIST="$PACKAGING_DIR/dist"
OUT_APP="$ROOT_DIR/SubPulse.app"

echo "1/5 Сборка фронтенда (React + Vite)..."
(cd "$FRONTEND_DIR" && npm run build)

echo "2/5 Генерация macOS иконки SubPulse.icns..."
"$PYTHON_BIN" "$PACKAGING_DIR/generate_icon.py"

echo "3/5 Упаковка SubPulse.app через PyInstaller..."
rm -rf "$BUILD_WORK" "$BUILD_DIST"
mkdir -p "$BUILD_WORK/.pyinstaller-cache"
PYINSTALLER_CONFIG_DIR="$BUILD_WORK/.pyinstaller-cache" "$PYINSTALLER_BIN" \
  --noconfirm \
  --clean \
  --workpath "$BUILD_WORK" \
  --distpath "$BUILD_DIST" \
  "$PACKAGING_DIR/SubPulse.spec"

echo "4/5 Подпись SubPulse.app (вне iCloud FileProvider) и копирование в корень проекта..."
STAGE_DIR="$(mktemp -d /tmp/subpulse-stage.XXXXXX)"
trap 'rm -rf "$STAGE_DIR"' EXIT
ditto --norsrc --noextattr --noqtn "$BUILD_DIST/SubPulse.app" "$STAGE_DIR/SubPulse.app"
xattr -cr "$STAGE_DIR/SubPulse.app" 2>/dev/null || true
find "$STAGE_DIR/SubPulse.app" -name "._*" -delete 2>/dev/null || true
codesign --force --deep --sign - "$STAGE_DIR/SubPulse.app"

echo "5/5 Проверка подписи и структуры..."
codesign --verify --deep --strict "$STAGE_DIR/SubPulse.app"
rm -rf "$OUT_APP"
ditto --norsrc --noextattr --noqtn "$STAGE_DIR/SubPulse.app" "$OUT_APP"

echo ""
echo "Готово! Автономное приложение собрано:"
echo "  $OUT_APP"
echo "База данных будет храниться в:"
echo "  ~/Library/Application Support/SubPulse/subpulse.db"
