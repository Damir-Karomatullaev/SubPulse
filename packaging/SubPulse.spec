# -*- mode: python ; coding: utf-8 -*-
from pathlib import Path
from PyInstaller.utils.hooks import collect_all, collect_data_files, collect_submodules

ROOT = Path(SPECPATH).parent
BACKEND = ROOT / "backend"
FRONTEND_DIST = ROOT / "frontend" / "dist"
ICON_PATH = ROOT / "packaging" / "SubPulse.icns"

datas = [
    (str(FRONTEND_DIST), "frontend_dist"),
] + collect_data_files("certifi")
binaries = []
hiddenimports = [
    "uvicorn.logging",
    "uvicorn.loops",
    "uvicorn.loops.auto",
    "uvicorn.protocols",
    "uvicorn.protocols.http",
    "uvicorn.protocols.http.auto",
    "uvicorn.protocols.http.h11_impl",
    "uvicorn.protocols.http.httptools_impl",
    "uvicorn.protocols.websockets",
    "uvicorn.protocols.websockets.auto",
    "uvicorn.lifespan",
    "uvicorn.lifespan.on",
    "uvicorn.lifespan.off",
    "uvloop",
    "httptools",
    "httpx",
    "httpcore",
    "certifi",
    "anyio",
    "idna",
    "h11",
    "sniffio",
    "multipart",
    "python_multipart",
    "email.mime.multipart",
    "sqlite3",
    "app.main",
    "app.database",
    "app.models",
    "app.seed",
    "app.analytics",
    "app.csv_utils",
    "app.fx_rates",
    "app.rollover",
    "app.sync",
    "app.routes.subscriptions",
    "app.routes.dashboard",
    "app.routes.settings",
    "app.routes.currencies",
    "app.routes.templates",
    "app.routes.payments",
    "app.routes.sync",
    "cryptography",
    "cryptography.hazmat.primitives.ciphers.aead",
    "cryptography.hazmat.primitives.kdf.pbkdf2",
]

for pkg in ("webview", "objc", "AppKit", "Foundation", "WebKit", "cryptography"):
    try:
        d, b, h = collect_all(pkg)
        datas += d
        binaries += b
        hiddenimports += h
    except Exception:
        pass

hiddenimports += collect_submodules("uvicorn")
hiddenimports += collect_submodules("pydantic")

a = Analysis(
    [str(BACKEND / "desktop.py")],
    pathex=[str(BACKEND)],
    binaries=binaries,
    datas=datas,
    hiddenimports=list(dict.fromkeys(hiddenimports)),
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=["pytest", "tkinter", "matplotlib", "numpy", "scipy", "pandas"],
    noarchive=False,
)

pyz = PYZ(a.pure, a.zipped_data)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="SubPulse",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=False,
    disable_windowed_traceback=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
)

coll = COLLECT(
    exe,
    a.binaries,
    a.zipfiles,
    a.datas,
    strip=False,
    upx=False,
    name="SubPulse",
)

app = BUNDLE(
    coll,
    name="SubPulse.app",
    icon=str(ICON_PATH),
    bundle_identifier="com.subpulse.app",
    info_plist={
        "CFBundleName": "SubPulse",
        "CFBundleDisplayName": "SubPulse",
        "CFBundleIdentifier": "com.subpulse.app",
        "CFBundleShortVersionString": "1.1.0",
        "CFBundleVersion": "1.1.0",
        "CFBundlePackageType": "APPL",
        "CFBundleSignature": "SPUL",
        "CFBundleIconFile": "SubPulse.icns",
        "LSMinimumSystemVersion": "12.0",
        "NSHighResolutionCapable": True,
        "LSApplicationCategoryType": "public.app-category.finance",
        "NSAppTransportSecurity": {
            "NSAllowsLocalNetworking": True,
        },
        "NSLocalNetworkUsageDescription": "SubPulse использует локальную сеть Wi-Fi для зашифрованной синхронизации подписок с вашим Android-устройством.",
        "NSHumanReadableCopyright": "SubPulse Local Edition",
    },
)
