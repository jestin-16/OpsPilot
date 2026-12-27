"""
Pytest configuration and shared fixtures for OpsPilot E2E automated tests.

Supports two execution modes:
1. Isolated Phase 2 E2E mode (default for `test_phase2_e2e.py`): spins up a
   disposable 9-service Docker Compose stack with tmpfs storage, temporary
   credentials, and seeded Prometheus telemetry, tearing everything down on exit.
2. External URL mode (`OPSPILOT_BASE_URL=http://...`): runs legacy Selenium tests
   (when `selenium` is installed) or targets an explicitly designated test stack.
"""

from __future__ import annotations

import os
from pathlib import Path
import pytest

from isolated_stack import IsolatedOpsPilotStack
from webdriver_client import ChromeDriverSession

# Attempt to load local .env file if python-dotenv is present
try:
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:
    pass

SCREENSHOT_DIR = Path("test-results/screenshots")


@pytest.hookimpl(hookwrapper=True)
def pytest_runtest_makereport(item, call):
    """Record phase outcomes so fixtures can capture failure screenshots."""
    outcome = yield
    rep = outcome.get_result()
    setattr(item, "rep_" + rep.when, rep)


@pytest.fixture(scope="module")
def e2e_stack():
    """Disposable 9-service OpsPilot Compose stack shared within a test module."""
    if os.getenv("OPSPILOT_E2E_EXTERNAL_URL"):
        pytest.skip("External URL mode does not manage isolated Compose lifecycle.")
    build_jars = os.getenv("OPSPILOT_E2E_BUILD", "0").lower() in ("1", "true", "yes")
    stack = IsolatedOpsPilotStack(build_jars=build_jars)
    stack.start()
    try:
        yield stack
    finally:
        stack.stop()


@pytest.fixture(scope="function")
def chrome(request):
    """Headless Chromium W3C WebDriver session with automatic failure screenshot capture."""
    SCREENSHOT_DIR.mkdir(parents=True, exist_ok=True)
    headless_mode = os.getenv("HEADLESS", "true").lower() in ("true", "1", "yes")
    session = ChromeDriverSession(headless=headless_mode, window_size=(1366, 900))
    try:
        yield session
    finally:
        rep_call = getattr(request.node, "rep_call", None)
        if rep_call and rep_call.failed:
            failure_path = SCREENSHOT_DIR / f"failure_{request.node.name}.png"
            try:
                session.save_screenshot(failure_path)
                print(f"\n[Artifact] Captured failure screenshot: {failure_path}")
            except Exception as exc:
                print(f"\n[Warning] Could not capture failure screenshot: {exc}")
        session.quit()


@pytest.fixture(scope="function")
def driver(request):
    """
    Legacy Selenium WebDriver fixture kept for `test_login.py`, `test_dashboard.py`,
    and `test_monitoring.py`. Lazily imports `selenium` so W3C WebDriver tests work
    without installing Selenium.
    """
    selenium = pytest.importorskip("selenium")
    _ = selenium
    from selenium import webdriver
    from selenium.webdriver.chrome.options import Options

    SCREENSHOT_DIR.mkdir(parents=True, exist_ok=True)
    options = Options()
    headless_mode = os.getenv("HEADLESS", "true").lower() in ("true", "1", "yes")
    if headless_mode:
        options.add_argument("--headless=new")
    options.add_argument("--window-size=1280,800")
    options.add_argument("--disable-gpu")
    options.add_argument("--no-sandbox")
    options.add_argument("--disable-dev-shm-usage")

    driver_instance = webdriver.Chrome(options=options)
    try:
        yield driver_instance
    finally:
        rep_call = getattr(request.node, "rep_call", None)
        if rep_call and rep_call.failed:
            failure_path = SCREENSHOT_DIR / f"failure_{request.node.name}.png"
            try:
                driver_instance.save_screenshot(str(failure_path))
                print(f"\n[Artifact] Test failed! Captured screenshot at: {failure_path}")
            except Exception as exc:
                print(f"\n[Warning] Could not capture failure screenshot: {exc}")
        driver_instance.quit()
