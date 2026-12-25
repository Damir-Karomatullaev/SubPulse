from __future__ import annotations

import atexit
import logging
import os
import signal
import socket
import sys
import threading
import time
import urllib.request
from pathlib import Path
from typing import Any, Dict, Optional

APP_NAME = "SubPulse"
APP_SUPPORT_DIR = Path.home() / "Library" / "Application Support" / APP_NAME
LOG_DIR = Path.home() / "Library" / "Logs" / APP_NAME
LOG_FILE = LOG_DIR / "subpulse.log"
DB_PATH = APP_SUPPORT_DIR / "subpulse.db"


def setup_logging() -> logging.Logger:
    LOG_DIR.mkdir(parents=True, exist_ok=True)
    APP_SUPPORT_DIR.mkdir(parents=True, exist_ok=True)
    logger = logging.getLogger("subpulse.desktop")
    logger.setLevel(logging.INFO)
    if not logger.handlers:
        handler = logging.FileHandler(str(LOG_FILE), encoding="utf-8")
        formatter = logging.Formatter(
            "%(asctime)s [%(levelname)s] %(name)s: %(message)s"
        )
        handler.setFormatter(formatter)
        logger.addHandler(handler)
    return logger


def configure_environment() -> None:
    os.environ.setdefault("SUBPULSE_DB_PATH", str(DB_PATH))
    if not getattr(sys, "frozen", False):
        candidate = Path(__file__).resolve().parent.parent / "frontend" / "dist"
        if candidate.is_dir():
            os.environ.setdefault("SUBPULSE_STATIC_DIR", str(candidate))
    else:
        meipass = getattr(sys, "_MEIPASS", None)
        if meipass:
            candidate = Path(meipass) / "frontend_dist"
            if candidate.is_dir():
                os.environ.setdefault("SUBPULSE_STATIC_DIR", str(candidate))


def find_free_port(host: str = "127.0.0.1") -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind((host, 0))
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        return int(sock.getsockname()[1])


def wait_for_server(url: str, timeout: float = 15.0) -> bool:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=1.5) as resp:
                if resp.status == 200:
                    return True
        except Exception:
            time.sleep(0.08)
    return False


class BackendRunner:
    def __init__(self, logger: logging.Logger) -> None:
        self.logger = logger
        self.host = "127.0.0.1"
        self.port = find_free_port(self.host)
        self.server: Any = None
        self.thread: Optional[threading.Thread] = None
        self._stopped = False
        self._lock = threading.Lock()
        self.startup_error: Optional[BaseException] = None

    @property
    def base_url(self) -> str:
        return f"http://{self.host}:{self.port}"

    def start(self) -> None:
        import uvicorn
        from app.main import app as fastapi_app

        config = uvicorn.Config(
            app=fastapi_app,
            host=self.host,
            port=self.port,
            log_level="warning",
            log_config=None,
            access_log=False,
        )
        self.server = uvicorn.Server(config)

        def _serve() -> None:
            try:
                self.logger.info("Starting uvicorn on %s", self.base_url)
                self.server.run()
                self.logger.info("Uvicorn stopped cleanly")
            except BaseException as exc:  # pragma: no cover
                self.startup_error = exc
                self.logger.exception("Uvicorn failed: %s", exc)

        self.thread = threading.Thread(target=_serve, name="subpulse-uvicorn", daemon=True)
        self.thread.start()

        health_url = f"{self.base_url}/api/health"
        if not wait_for_server(health_url, timeout=15.0):
            err = self.startup_error or RuntimeError("Backend health check timed out")
            raise err
        self.logger.info("Backend ready at %s (DB: %s)", self.base_url, DB_PATH)

    def stop(self) -> None:
        with self._lock:
            if self._stopped:
                return
            self._stopped = True
        try:
            from app.sync import sync_session_manager

            sync_session_manager.stop_session(stop_persistent=True)
        except Exception:
            pass
        if self.server is not None:
            self.logger.info("Stopping uvicorn...")
            self.server.should_exit = True
        if self.thread is not None and self.thread.is_alive():
            self.thread.join(timeout=5.0)
        self.logger.info("Shutdown complete")


class DesktopBridge:
    def __init__(self, logger: logging.Logger) -> None:
        self._logger = logger
        self._window: Any = None

    def attach_window(self, window: Any) -> None:
        self._window = window

    def save_csv(self, filename: str, content: str) -> Dict[str, Any]:
        import webview

        if self._window is None:
            return {"saved": False, "error": "Окно приложения недоступно."}
        try:
            result = self._window.create_file_dialog(
                webview.SAVE_DIALOG,
                save_filename=filename or "subpulse-subscriptions.csv",
                file_types=("CSV files (*.csv)",),
            )
            if not result:
                return {"saved": False, "canceled": True}
            target = result[0] if isinstance(result, (list, tuple)) else str(result)
            out_path = Path(target)
            # Ensure UTF-8 BOM so Excel/Numbers display Cyrillic cleanly
            if content.startswith("\ufeff"):
                raw = content.encode("utf-8")
            else:
                raw = content.encode("utf-8-sig")
            out_path.write_bytes(raw)
            self._logger.info("Saved CSV export to %s", out_path)
            return {"saved": True, "path": str(out_path)}
        except Exception as exc:
            self._logger.exception("Failed saving CSV: %s", exc)
            return {"saved": False, "error": str(exc)}

    def save_file(
        self, filename: str, content: str, file_type_label: str = "SubPulse Sync (*.subpulse-sync)"
    ) -> Dict[str, Any]:
        import webview

        if self._window is None:
            return {"saved": False, "error": "Окно приложения недоступно."}
        try:
            result = self._window.create_file_dialog(
                webview.SAVE_DIALOG,
                save_filename=filename or "subpulse-backup.subpulse-sync",
                file_types=(file_type_label, "All files (*.*)"),
            )
            if not result:
                return {"saved": False, "canceled": True}
            target = result[0] if isinstance(result, (list, tuple)) else str(result)
            out_path = Path(target)
            out_path.write_text(content, encoding="utf-8")
            self._logger.info("Saved sync snapshot to %s", out_path)
            return {"saved": True, "path": str(out_path)}
        except Exception as exc:
            self._logger.exception("Failed saving file: %s", exc)
            return {"saved": False, "error": str(exc)}


def main() -> int:
    logger = setup_logging()
    logger.info("=== SubPulse Desktop Launch (frozen=%s) ===", getattr(sys, "frozen", False))
    configure_environment()

    import webview

    backend = BackendRunner(logger)
    bridge = DesktopBridge(logger)

    atexit.register(backend.stop)

    def _handle_signal(signum: int, _frame: Any) -> None:
        logger.info("Received signal %s, shutting down", signum)
        backend.stop()
        os._exit(0)

    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            signal.signal(sig, _handle_signal)
        except Exception:
            pass

    try:
        backend.start()
    except Exception as exc:
        logger.exception("Fatal startup error: %s", exc)
        error_html = f"""
        <html><body style="background:#0B0D12;color:#fff;font-family:-apple-system,sans-serif;padding:48px;">
        <h2>Не удалось запустить SubPulse</h2>
        <p style="color:rgba(255,255,255,0.65);">{exc}</p>
        <p style="color:rgba(255,255,255,0.45);font-size:12px;">Лог: {LOG_FILE}</p>
        </body></html>
        """
        webview.create_window("SubPulse — Ошибка запуска", html=error_html, width=560, height=300, background_color="#0B0D12")
        webview.start(gui="cocoa")
        return 1

    webview.settings["ALLOW_DOWNLOADS"] = True

    window = webview.create_window(
        title=APP_NAME,
        url=backend.base_url,
        width=1380,
        height=880,
        min_size=(980, 660),
        background_color="#0B0D12",
        text_select=True,
        js_api=bridge,
    )
    bridge.attach_window(window)

    def _on_closed() -> None:
        logger.info("Main window closed")
        backend.stop()

    window.events.closed += _on_closed

    try:
        webview.start(gui="cocoa", private_mode=False)
    finally:
        backend.stop()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
