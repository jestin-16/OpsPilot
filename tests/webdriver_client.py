"""
Lightweight, zero-dependency W3C WebDriver HTTP client for headless Chromium.

Drives `/usr/bin/chromedriver` directly over loopback HTTP using Python's
standard library, so the Phase 2 E2E suite runs cleanly inside `ai-service/.venv`
without requiring external Selenium packages.
"""

from __future__ import annotations

import base64
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import time
from typing import Any, Callable, Optional, TypeVar
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

T = TypeVar("T")


class WebDriverError(RuntimeError):
    """Raised when a W3C WebDriver command returns an error."""


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def _find_binary(*candidates: str) -> str:
    for candidate in candidates:
        if not candidate:
            continue
        if Path(candidate).is_file():
            return candidate
        resolved = shutil.which(candidate)
        if resolved:
            return resolved
    raise FileNotFoundError(f"Could not find any of: {', '.join(candidates)}")


class ChromeDriverSession:
    """Manages a single chromedriver process and one W3C WebDriver session."""

    def __init__(
        self,
        *,
        headless: bool = True,
        window_size: tuple[int, int] = (1366, 900),
        page_load_timeout_s: int = 30,
    ) -> None:
        self.chromedriver_path = _find_binary(
            os.getenv("CHROMEDRIVER_BIN", ""),
            "chromedriver",
            "/usr/bin/chromedriver",
        )
        self.chrome_path = _find_binary(
            os.getenv("CHROME_BIN", ""),
            "chromium",
            "chromium-browser",
            "google-chrome",
            "/usr/bin/chromium",
        )
        self.port = _free_port()
        self.base_url = f"http://127.0.0.1:{self.port}"
        self._proc = subprocess.Popen(
            [self.chromedriver_path, f"--port={self.port}", "--silent"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        self.session_id: Optional[str] = None
        try:
            self._wait_ready(timeout_s=15)
            args = [
                f"--window-size={window_size[0]},{window_size[1]}",
                "--disable-gpu",
                "--no-sandbox",
                "--disable-dev-shm-usage",
                "--disable-extensions",
                "--no-first-run",
                "--disable-background-networking",
                "--disable-sync",
            ]
            if headless:
                args.append("--headless=new")

            capabilities = {
                "capabilities": {
                    "alwaysMatch": {
                        "browserName": "chrome",
                        "goog:chromeOptions": {
                            "binary": self.chrome_path,
                            "args": args,
                        },
                        "goog:loggingPrefs": {"browser": "SEVERE"},
                    }
                }
            }
            data = self._request("POST", "/session", capabilities, timeout_s=30)
            self.session_id = data["sessionId"]
            self._session_cmd(
                "POST",
                "/timeouts",
                {"pageLoad": page_load_timeout_s * 1000, "script": 15000, "implicit": 0},
            )
        except Exception:
            self.quit()
            raise

    def _wait_ready(self, timeout_s: int = 15) -> None:
        deadline = time.monotonic() + timeout_s
        last_err: Optional[Exception] = None
        while time.monotonic() < deadline:
            if self._proc.poll() is not None:
                raise WebDriverError(f"chromedriver exited early with code {self._proc.returncode}")
            try:
                status = self._request("GET", "/status", timeout_s=2)
                if status.get("ready"):
                    return
            except Exception as exc:
                last_err = exc
                time.sleep(0.2)
        raise WebDriverError(f"chromedriver did not become ready in {timeout_s}s: {last_err}")

    def _request(
        self,
        method: str,
        path: str,
        payload: Optional[dict[str, Any]] = None,
        timeout_s: int = 30,
    ) -> Any:
        body = None if payload is None else json.dumps(payload).encode("utf-8")
        headers = {"Content-Type": "application/json"}
        req = Request(f"{self.base_url}{path}", data=body, headers=headers, method=method)
        try:
            with urlopen(req, timeout=timeout_s) as resp:
                raw = resp.read().decode("utf-8")
                parsed = json.loads(raw) if raw else {}
        except HTTPError as err:
            detail = err.read().decode("utf-8", errors="replace")
            raise WebDriverError(f"WebDriver HTTP {err.code} on {method} {path}: {detail}") from err
        except URLError as err:
            raise WebDriverError(f"WebDriver connection error on {method} {path}: {err}") from err
        value = parsed.get("value")
        if isinstance(value, dict) and value.get("error"):
            raise WebDriverError(
                f"WebDriver {value.get('error')} on {method} {path}: {value.get('message', '')}"
            )
        return value

    def _session_cmd(
        self,
        method: str,
        subpath: str,
        payload: Optional[dict[str, Any]] = None,
        timeout_s: int = 30,
    ) -> Any:
        if not self.session_id:
            raise WebDriverError("WebDriver session is closed")
        return self._request(method, f"/session/{self.session_id}{subpath}", payload, timeout_s=timeout_s)

    def get(self, url: str) -> None:
        self._session_cmd("POST", "/url", {"url": url})

    @property
    def current_url(self) -> str:
        return str(self._session_cmd("GET", "/url"))

    @property
    def title(self) -> str:
        return str(self._session_cmd("GET", "/title"))

    def set_window_size(self, width: int, height: int) -> None:
        self._session_cmd("POST", "/window/rect", {"width": int(width), "height": int(height)})

    def execute_script(self, script: str, *args: Any) -> Any:
        return self._session_cmd("POST", "/execute/sync", {"script": script, "args": list(args)})

    def refresh(self) -> None:
        self._session_cmd("POST", "/refresh", {})

    def back(self) -> None:
        self._session_cmd("POST", "/back", {})

    def delete_all_cookies(self) -> None:
        self._session_cmd("DELETE", "/cookie")

    def clear_storage(self) -> None:
        self.delete_all_cookies()
        try:
            self.execute_script("localStorage.clear(); sessionStorage.clear();")
        except WebDriverError:
            pass

    def find_elements(self, using: str, value: str) -> list[str]:
        raw = self._session_cmd("POST", "/elements", {"using": using, "value": value})
        key = "element-6066-11e4-a52e-4f735466cecf"
        return [item[key] for item in raw if isinstance(item, dict) and key in item]

    def find_element(self, using: str, value: str) -> str:
        raw = self._session_cmd("POST", "/element", {"using": using, "value": value})
        key = "element-6066-11e4-a52e-4f735466cecf"
        return str(raw[key])

    def css(self, selector: str) -> str:
        return self.find_element("css selector", selector)

    def css_all(self, selector: str) -> list[str]:
        return self.find_elements("css selector", selector)

    def xpath(self, expr: str) -> str:
        return self.find_element("xpath", expr)

    def xpath_all(self, expr: str) -> list[str]:
        return self.find_elements("xpath", expr)

    def click(self, element_id: str) -> None:
        self._session_cmd("POST", f"/element/{element_id}/click", {})

    def clear(self, element_id: str) -> None:
        self._session_cmd("POST", f"/element/{element_id}/clear", {})

    def send_keys(self, element_id: str, text: str) -> None:
        self._session_cmd("POST", f"/element/{element_id}/value", {"text": text})

    def text(self, element_id: str) -> str:
        return str(self._session_cmd("GET", f"/element/{element_id}/text"))

    def attr(self, element_id: str, name: str) -> Optional[str]:
        val = self._session_cmd("GET", f"/element/{element_id}/attribute/{name}")
        return None if val is None else str(val)

    def prop(self, element_id: str, name: str) -> Any:
        return self._session_cmd("GET", f"/element/{element_id}/property/{name}")

    def is_displayed(self, element_id: str) -> bool:
        return bool(self._session_cmd("GET", f"/element/{element_id}/displayed"))

    def is_enabled(self, element_id: str) -> bool:
        return bool(self._session_cmd("GET", f"/element/{element_id}/enabled"))

    def body_text(self) -> str:
        return str(self.execute_script("return document.body ? document.body.innerText : '';"))

    def browser_severe_logs(self) -> list[dict[str, Any]]:
        try:
            logs = self._session_cmd("POST", "/se/log", {"type": "browser"})
            return [entry for entry in (logs or []) if entry.get("level") == "SEVERE"]
        except WebDriverError:
            return []

    def wait_until(
        self,
        predicate: Callable[[ChromeDriverSession], T],
        timeout_s: float = 20.0,
        poll_s: float = 0.25,
        description: str = "condition",
    ) -> T:
        deadline = time.monotonic() + timeout_s
        last_err: Optional[Exception] = None
        while time.monotonic() < deadline:
            try:
                result = predicate(self)
                if result:
                    return result
            except Exception as exc:
                last_err = exc
            time.sleep(poll_s)
        raise TimeoutError(
            f"Timed out after {timeout_s}s waiting for {description}"
            + (f" (last error: {last_err})" if last_err else "")
        )

    def wait_css(self, selector: str, timeout_s: float = 20.0, visible: bool = True) -> str:
        def check(drv: ChromeDriverSession) -> Optional[str]:
            el = drv.css(selector)
            if visible and not drv.is_displayed(el):
                return None
            return el

        return self.wait_until(check, timeout_s=timeout_s, description=f"css '{selector}'")

    def wait_xpath(self, expr: str, timeout_s: float = 20.0, visible: bool = True) -> str:
        def check(drv: ChromeDriverSession) -> Optional[str]:
            el = drv.xpath(expr)
            if visible and not drv.is_displayed(el):
                return None
            return el

        return self.wait_until(check, timeout_s=timeout_s, description=f"xpath '{expr}'")

    def wait_text(self, substring: str, timeout_s: float = 20.0) -> str:
        return self.wait_until(
            lambda drv: substring in drv.body_text() and drv.body_text(),
            timeout_s=timeout_s,
            description=f"text containing {substring!r}",
        )

    def click_js(self, element_id: str) -> None:
        self.execute_script(
            "arguments[0].scrollIntoView({block:'center', behavior:'instant'}); arguments[0].click();",
            {"element-6066-11e4-a52e-4f735466cecf": element_id},
        )

    def save_screenshot(self, path: str | Path) -> Path:
        target = Path(path)
        target.parent.mkdir(parents=True, exist_ok=True)
        b64 = self._session_cmd("GET", "/screenshot")
        target.write_bytes(base64.b64decode(b64))
        return target

    def quit(self) -> None:
        if self.session_id:
            try:
                self._request("DELETE", f"/session/{self.session_id}", timeout_s=5)
            except Exception:
                pass
            self.session_id = None
        if self._proc.poll() is None:
            self._proc.terminate()
            try:
                self._proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                self._proc.kill()
                self._proc.wait(timeout=5)
