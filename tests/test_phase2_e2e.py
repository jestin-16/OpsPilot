"""
Permanent Phase 2 end-to-end test suite (Workstream W4.1).

Runs against a disposable, isolated 9-service Docker Compose stack with tmpfs
storage, fresh random credentials, and deterministic synthetic telemetry.
Zero pre-existing host containers, databases, or volumes are touched.
Zero real remediation actions or external notifications are executed.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
import secrets
import time
from typing import Any

import pytest

from isolated_stack import ANOMALY_SOURCE_UUID, IsolatedOpsPilotStack, _wait_for
from webdriver_client import ChromeDriverSession

SCREENSHOT_DIR = Path("test-results/screenshots")


@dataclass
class UserAccount:
    name: str
    email: str
    password: str
    role: str
    token: str
    user_id: int


@dataclass
class SeededWorkspace:
    owner: UserAccount
    outsider: UserAccount
    admin: UserAccount
    project_id: int
    second_project_id: int
    outsider_project_id: int
    webhook_public_id: str
    webhook_secret: str
    webhook_source_id: int
    incident_id: int
    anomaly_incident_id: int
    slo_id: int


def _register_and_login(
    stack: IsolatedOpsPilotStack,
    *,
    name: str,
    email: str,
    role: str = "Developer",
    promote_admin: bool = False,
) -> UserAccount:
    password = f"E2e!{secrets.token_hex(12)}"
    code, reg = stack.api_call(
        "POST",
        "/auth/register",
        payload={"name": name, "email": email, "password": password, "role": role},
    )
    assert code == 201, f"Register failed ({code}): {reg}"
    if promote_admin:
        # Promote only inside our disposable tmpfs database; public signup rejects Admin.
        stack.sql(
            f"INSERT INTO user_roles (user_id, role_id) "
            f"SELECT u.id, r.id FROM users u JOIN roles r ON UPPER(r.role_name) IN ('ADMIN', 'ROLE_ADMIN') "
            f"WHERE u.email = '{email}' ON CONFLICT DO NOTHING;"
        )
        assigned = stack.sql(
            f"SELECT count(*) FROM user_roles ur JOIN roles r ON ur.role_id = r.id "
            f"JOIN users u ON ur.user_id = u.id "
            f"WHERE u.email = '{email}' AND UPPER(r.role_name) IN ('ADMIN', 'ROLE_ADMIN');"
        )
        assert int(assigned) >= 1, f"Failed to promote {email} to Admin (assigned={assigned})"
    code, login = stack.api_call(
        "POST",
        "/auth/login",
        payload={"email": email, "password": password},
    )
    assert code == 200 and login.get("token"), f"Login failed ({code}): {login}"
    if promote_admin:
        roles_upper = {str(r).upper().removeprefix("ROLE_") for r in (login.get("roles") or [])}
        assert "ADMIN" in roles_upper, f"Expected Admin role on login, got {login.get('roles')}"
    return UserAccount(
        name=name,
        email=email,
        password=password,
        role="Admin" if promote_admin else role,
        token=login["token"],
        user_id=int(login["id"]),
    )


def _ui_login(chrome: ChromeDriverSession, base_url: str, email: str, password: str) -> None:
    chrome.get(f"{base_url}/login")
    email_el = chrome.wait_until(
        lambda d: next((el for el in d.css_all("input[name='email']") if d.is_displayed(el)), None),
        timeout_s=15,
        description="visible login email input",
    )
    pass_el = chrome.wait_until(
        lambda d: next((el for el in d.css_all("input[name='password']") if d.is_displayed(el)), None),
        timeout_s=15,
        description="visible login password input",
    )
    btn = chrome.wait_until(
        lambda d: next((el for el in d.css_all("button[type='submit']") if d.is_displayed(el)), None),
        timeout_s=15,
        description="visible login submit button",
    )
    chrome.clear(email_el)
    chrome.send_keys(email_el, email)
    chrome.clear(pass_el)
    chrome.send_keys(pass_el, password)
    chrome.click(btn)
    chrome.wait_until(lambda d: "/login" not in d.current_url, timeout_s=20, description="redirect after login")


@pytest.fixture(scope="module")
def seeded(e2e_stack: IsolatedOpsPilotStack) -> SeededWorkspace:
    """Create isolated accounts, projects, webhook burst, correlated incident, anomaly, cost, and SLO."""
    assert e2e_stack.sql("SELECT count(*) FROM flyway_schema_history WHERE success AND version::int BETWEEN 1 AND 36") == "36"
    assert e2e_stack.sql("SELECT threshold FROM alert_rules WHERE project_id IS NULL AND event_type='HIGH_CPU'") == "85"
    assert e2e_stack.sql("SELECT threshold FROM alert_rules WHERE project_id IS NULL AND event_type='HIGH_MEMORY'") == "536870912"

    owner = _register_and_login(e2e_stack, name="Test Owner", email="e2e-owner@example.test", role="DevOps")
    outsider = _register_and_login(e2e_stack, name="Test Outsider", email="e2e-outsider@example.test", role="Developer")
    admin = _register_and_login(e2e_stack, name="Test Admin", email="e2e-admin@example.test", role="Developer", promote_admin=True)

    # Create Project 1 (matches OpenMetrics seed project="1") and Project 2 for switching tests
    code, p1 = e2e_stack.api_call(
        "POST",
        "/projects",
        token=owner.token,
        payload={
            "projectName": "Alpha Checkout",
            "environment": "prod",
            "description": "Primary Phase 2 E2E checkout service",
            "repositoryUrl": "https://github.com/example/alpha-checkout",
        },
    )
    assert code in (200, 201), f"Create project 1 failed ({code}): {p1}"
    project_id = int(p1["id"])
    assert project_id == 1, f"Expected first project ID=1 for Prometheus seed, got {project_id}"

    code, p2 = e2e_stack.api_call(
        "POST",
        "/projects",
        token=owner.token,
        payload={
            "projectName": "Beta Billing",
            "environment": "staging",
            "description": "Secondary workspace for project switching checks",
            "repositoryUrl": "https://github.com/example/beta-billing",
        },
    )
    assert code in (200, 201), f"Create project 2 failed ({code}): {p2}"
    second_project_id = int(p2["id"])

    code, p3 = e2e_stack.api_call(
        "POST",
        "/projects",
        token=outsider.token,
        payload={
            "projectName": "Outsider Private App",
            "environment": "prod",
            "description": "Isolated tenant workspace",
            "repositoryUrl": "https://github.com/example/outsider-app",
        },
    )
    assert code in (200, 201), f"Create outsider project failed ({code}): {p3}"
    outsider_project_id = int(p3["id"])

    # Enable anomaly detection source matching the seeded OpenMetrics series
    e2e_stack.sql(
        f"INSERT INTO docker_log_sources (id, project_id, name, environment, token_hash, token_prefix) "
        f"VALUES ('{ANOMALY_SOURCE_UUID}', {project_id}, 'checkout-api', 'Production', 'e2e-hash', 'e2e');"
    )

    # Enable IN_APP alert policy for owner so webhook burst delivers to Notification Center
    e2e_stack.sql(
        f"INSERT INTO notification_policies (project_id, event_type, minimum_severity, enabled, selected_channels, cooldown) "
        f"VALUES ({project_id}, 'REPEATED_ERROR_LOGS', 'LOW', true, 'IN_APP', 1);"
    )

    # Create a generic WEBHOOK log source (tests W2.2)
    code, src = e2e_stack.api_call(
        "POST",
        f"/projects/{project_id}/log-sources",
        token=owner.token,
        payload={
            "sourceName": "checkout-webhook",
            "ingestionMode": "WEBHOOK",
            "fieldMapping": '{"message":"$.message","logLevel":"$.level","sourceService":"$.service"}',
            "authMethod": "HEADER_SECRET",
            "isActive": True,
        },
    )
    assert code in (200, 201), f"Create webhook log source failed ({code}): {src}"
    wh_public_id = src["publicId"]
    wh_secret = src["secret"]
    wh_source_id = int(src["sourceId"])

    # Verify webhook auth_config is encrypted at rest (never stored as plaintext secret)
    stored_auth_cfg = e2e_stack.sql(f"SELECT auth_config FROM log_sources WHERE source_id={wh_source_id};")
    assert wh_secret not in stored_auth_cfg, "Webhook secret was stored unencrypted in log_sources.auth_config!"

    # Reject bad webhook secret (401)
    bad_code, _ = e2e_stack.api_call(
        "POST",
        f"/ingest/webhook/{wh_public_id}",
        headers={"x-webhook-secret": "wrong-secret"},
        payload={"level": "ERROR", "message": "Should be rejected"},
    )
    assert bad_code == 401, f"Expected 401 on invalid webhook secret, got {bad_code}"

    # Send 6 severe logs (exceeds V10 default threshold=5 in 5m) with a mock secret to verify masking
    mock_secret = "sk_test_e2e_masked_secret_987654"
    for idx in range(6):
        c, resp = e2e_stack.api_call(
            "POST",
            f"/ingest/webhook/{wh_public_id}",
            headers={"x-webhook-secret": wh_secret},
            payload={
                "level": "ERROR" if idx < 5 else "FATAL",
                "service": "checkout-api",
                "message": f"HikariPool-1 - Connection is not available, request timed out (attempt {idx + 1}) api_key={mock_secret}",
            },
        )
        assert c == 200, f"Webhook ingest #{idx} failed ({c}): {resp}"

    # Verify stored logs masked the secret
    stored_raw = e2e_stack.sql(
        f"SELECT count(*) FROM logs WHERE project_id={project_id} AND message LIKE '%{mock_secret}%';"
    )
    assert stored_raw == "0", "Mock secret leaked unmasked into logs table!"

    # Wait for webhook burst -> alert -> correlation -> incident -> SYSTEM_LOGS notice
    def find_webhook_notice() -> dict[str, Any] | None:
        c, notices = e2e_stack.api_call("GET", "/notifications", token=owner.token)
        if c != 200 or not isinstance(notices, list):
            return None
        for n in notices:
            if n.get("projectId") == project_id and n.get("sourceType") == "SYSTEM_LOGS" and n.get("incidentId"):
                return n
        return None

    wh_notice = _wait_for("webhook correlated SYSTEM_LOGS notification", find_webhook_notice, timeout_s=45)
    incident_id = int(wh_notice["incidentId"])

    # Wait for automatic investigation report on the correlated incident
    _wait_for(
        "automatic incident investigation",
        lambda: (lambda c, r: r if c == 200 and isinstance(r, list) and len(r) >= 1 else None)(
            *e2e_stack.api_call("GET", f"/incidents/{incident_id}/investigations", token=owner.token)
        ),
        timeout_s=45,
    )

    # Wait for Prometheus anomaly detection to record an anomaly incident
    def find_anomaly_notice() -> dict[str, Any] | None:
        c, notices = e2e_stack.api_call("GET", "/notifications", token=owner.token)
        if c != 200 or not isinstance(notices, list):
            return None
        for n in notices:
            if n.get("projectId") == project_id and n.get("type") == "METRIC_ANOMALY" and n.get("incidentId"):
                return n
        return None

    anom_notice = _wait_for("Prometheus METRIC_ANOMALY notification", find_anomaly_notice, timeout_s=95)
    anomaly_incident_id = int(anom_notice["incidentId"])

    # Record a deployment failure so Deployment Risk renders concrete non-zero factors
    code, dep = e2e_stack.api_call(
        "POST",
        f"/projects/{project_id}/deployments",
        token=owner.token,
        payload={"version": "v1.4.0", "environment": "Production", "status": "Failed", "service": "checkout-api"},
    )
    assert code in (200, 201), f"Seed deployment failed ({code}): {dep}"

    # Create persistent Probe SLO and evaluate failing probe samples for breach attribution + BLACKBOX notice
    code, slo = e2e_stack.api_call(
        "POST",
        f"/projects/{project_id}/slos",
        token=owner.token,
        payload={
            "name": "Iso Probe SLO",
            "service": "checkout-api",
            "environment": "Production",
            "probeUrl": "https://checkout.example.test/health",
            "availabilityTarget": 99.9,
            "latencyTargetMs": 400,
            "errorRateMaxPct": 0.1,
            "windowHours": 168,
        },
    )
    assert code in (200, 201), f"Create SLO failed ({code}): {slo}"
    slo_id = int(slo["id"])
    code, eval_res = e2e_stack.api_call(
        "POST",
        f"/projects/{project_id}/slos/{slo_id}/evaluate-probe",
        token=owner.token,
        payload={"samples": [{"success": 1, "latencyMs": 180}, {"success": 0, "latencyMs": 950}]},
    )
    assert code == 200 and eval_res.get("breaching") is True, f"Probe evaluation failed ({code}): {eval_res}"

    # Wait for BLACKBOX SLO_BREACH notice
    _wait_for(
        "BLACKBOX SLO breach notification",
        lambda: any(
            n.get("projectId") == project_id and n.get("sourceType") == "BLACKBOX"
            for n in (e2e_stack.api_call("GET", "/notifications", token=owner.token)[1] or [])
        ),
        timeout_s=30,
    )

    return SeededWorkspace(
        owner=owner,
        outsider=outsider,
        admin=admin,
        project_id=project_id,
        second_project_id=second_project_id,
        outsider_project_id=outsider_project_id,
        webhook_public_id=wh_public_id,
        webhook_secret=wh_secret,
        webhook_source_id=wh_source_id,
        incident_id=incident_id,
        anomaly_incident_id=anomaly_incident_id,
        slo_id=slo_id,
    )


def test_01_auth_redirect_signup_login_and_session_expiry(
    e2e_stack: IsolatedOpsPilotStack,
    chrome: ChromeDriverSession,
) -> None:
    """Verify unauthenticated redirect, public signup, login, and expired-session handling."""
    # Unauthenticated protected route redirects to /login
    chrome.get(f"{e2e_stack.base_url}/notifications")
    chrome.wait_until(lambda d: "/login" in d.current_url, timeout_s=15, description="redirect to /login")

    # Public signup creates a temporary Developer account
    temp_email = f"signup-{secrets.token_hex(4)}@example.test"
    temp_pass = f"Signup!{secrets.token_hex(6)}A9"
    chrome.get(f"{e2e_stack.base_url}/signup")
    name_el = chrome.wait_css("input[name='name']")
    chrome.send_keys(name_el, "Temp Signup User")
    visible_email = chrome.wait_until(
        lambda d: next((el for el in d.css_all("input[name='email']") if d.is_displayed(el)), None),
        timeout_s=15,
        description="visible signup email input",
    )
    visible_password = chrome.wait_until(
        lambda d: next((el for el in d.css_all("input[name='password']") if d.is_displayed(el)), None),
        timeout_s=15,
        description="visible signup password input",
    )
    confirm_password = chrome.wait_css("input[name='confirmPassword']")
    visible_submit = chrome.wait_until(
        lambda d: next((el for el in d.css_all("button[type='submit']") if d.is_displayed(el)), None),
        timeout_s=15,
        description="visible signup submit button",
    )
    chrome.send_keys(visible_email, temp_email)
    chrome.send_keys(visible_password, temp_pass)
    chrome.send_keys(confirm_password, temp_pass)
    chrome.click(visible_submit)
    chrome.wait_until(
        lambda d: "/signup" not in d.current_url or "Account created" in d.body_text() or "Welcome back" in d.body_text(),
        timeout_s=20,
        description="signup completion",
    )

    # Sign in with the new account
    _ui_login(chrome, e2e_stack.base_url, temp_email, temp_pass)
    chrome.wait_css("button[aria-label='Open AI Copilot']")
    expand_btns = chrome.css_all("button[aria-label='Expand sidebar']")
    if expand_btns and chrome.is_displayed(expand_btns[0]):
        chrome.click(expand_btns[0])
    chrome.wait_css("button[title='Log out']")

    # Simulate session expiry: revoke refresh cookie server-side via logout endpoint, then
    # inject an expired JWT + stale project choice -> API 401 -> failed refresh -> redirect /login
    chrome.execute_script(
        "return fetch('/api/v1/auth/logout', { method: 'POST', credentials: 'include' }).then(() => 'ok');"
    )
    chrome.delete_all_cookies()
    chrome.execute_script(
        "localStorage.setItem('opspilot_token', 'expired.invalid.jwt');"
        "localStorage.setItem('opspilot_has_session', 'true');"
        "localStorage.setItem('opspilot_current_project', '999');"
    )
    chrome.get(f"{e2e_stack.base_url}/notifications")
    chrome.wait_until(lambda d: "/login" in d.current_url, timeout_s=20, description="expired session redirect to /login")
    token_after = chrome.execute_script("return localStorage.getItem('opspilot_token');")
    proj_after = chrome.execute_script("return localStorage.getItem('opspilot_current_project');")
    assert not token_after, f"Expected expired token to be cleared, got {token_after!r}"
    assert not proj_after, f"Expected stale project selection to be cleared on expiry, got {proj_after!r}"


def test_02_role_based_dashboard_access(
    e2e_stack: IsolatedOpsPilotStack,
    seeded: SeededWorkspace,
    chrome: ChromeDriverSession,
) -> None:
    """Verify Admin sees Admin Dashboard & drift controls; Developer is blocked from /admin and /users."""
    # Developer cannot stay on /admin or /users
    _ui_login(chrome, e2e_stack.base_url, seeded.outsider.email, seeded.outsider.password)
    chrome.get(f"{e2e_stack.base_url}/admin")
    chrome.wait_until(lambda d: "/dashboard" in d.current_url, timeout_s=15, description="developer redirected from /admin")
    chrome.get(f"{e2e_stack.base_url}/users")
    chrome.wait_until(lambda d: "/dashboard" in d.current_url, timeout_s=15, description="developer redirected from /users")

    # Admin sees governance overview & AI drift check button
    chrome.clear_storage()
    _ui_login(chrome, e2e_stack.base_url, seeded.admin.email, seeded.admin.password)
    chrome.get(f"{e2e_stack.base_url}/dashboard")
    body = chrome.wait_text("Sovereign AI Engine", timeout_s=20)
    assert "Dashboard overview" in body
    assert "Check Log Drift" in body
    drift_btn = chrome.wait_xpath("//button[contains(normalize-space(), 'Check Log Drift')]")
    chrome.click(drift_btn)
    chrome.wait_text("Drift:", timeout_s=20)


def test_03_project_switching_and_data_isolation(
    e2e_stack: IsolatedOpsPilotStack,
    seeded: SeededWorkspace,
    chrome: ChromeDriverSession,
) -> None:
    """Verify ProjectSwitcher scopes UI views and outsiders receive 403 / empty isolation."""
    # API-level isolation checks for outsider
    for path in (
        f"/projects/{seeded.project_id}",
        f"/projects/{seeded.project_id}/timeline",
        f"/projects/{seeded.project_id}/anomalies",
        f"/projects/{seeded.project_id}/deployments/risk?environment=Production",
        f"/projects/{seeded.project_id}/capacity-cost",
        f"/projects/{seeded.project_id}/slos",
        f"/incidents/{seeded.incident_id}/investigations",
    ):
        code, _ = e2e_stack.api_call("GET", path, token=seeded.outsider.token)
        assert code == 403, f"Outsider expected 403 on {path}, got {code}"

    # UI isolation for outsider
    _ui_login(chrome, e2e_stack.base_url, seeded.outsider.email, seeded.outsider.password)
    chrome.get(f"{e2e_stack.base_url}/notifications")
    chrome.wait_text("Notification Center", timeout_s=15)
    body = chrome.body_text()
    assert "checkout-webhook" not in body and "HikariPool-1" not in body

    chrome.get(f"{e2e_stack.base_url}/incidents")
    chrome.wait_text("Incident Management", timeout_s=15)
    assert "checkout-webhook" not in chrome.body_text()

    # Owner switches between Alpha Checkout and Beta Billing
    chrome.clear_storage()
    _ui_login(chrome, e2e_stack.base_url, seeded.owner.email, seeded.owner.password)
    chrome.get(f"{e2e_stack.base_url}/projects/{seeded.project_id}")
    chrome.wait_text("Alpha Checkout", timeout_s=15)
    switcher = chrome.wait_css("button[aria-label^='Project scope:']")
    chrome.click(switcher)
    beta_btn = chrome.wait_xpath("//div[@role='listbox']//button[contains(., 'Beta Billing')]")
    chrome.click(beta_btn)
    chrome.wait_until(lambda d: f"/projects/{seeded.second_project_id}" in d.current_url, timeout_s=15, description="switch to Beta Billing")
    stored = chrome.execute_script("return localStorage.getItem('opspilot_current_project');")
    assert str(seeded.second_project_id) == str(stored)


def test_04_notifications_filter_group_search_and_ai_rescue(
    e2e_stack: IsolatedOpsPilotStack,
    seeded: SeededWorkspace,
    chrome: ChromeDriverSession,
) -> None:
    """Verify Notification Center filtering, grouping, search, unread, and AI Rescue refresh preserving SYSTEM_LOGS."""
    _ui_login(chrome, e2e_stack.base_url, seeded.owner.email, seeded.owner.password)
    chrome.get(f"{e2e_stack.base_url}/notifications")
    chrome.wait_text("Notification Center", timeout_s=15)

    # Filter to Logs & Alerts
    logs_tab = chrome.wait_xpath("//button[@role='tab'][contains(., 'Logs & Alerts')]")
    chrome.click(logs_tab)
    chrome.wait_text("SYSTEM LOGS", timeout_s=15)

    # Toggle Grouped by incident off/on
    group_btn = chrome.wait_xpath("//button[contains(normalize-space(), 'Grouped by incident')]")
    chrome.click(group_btn)
    chrome.wait_until(lambda d: "Group by incident" in d.body_text(), timeout_s=10, description="ungroup notifications")
    group_btn = chrome.wait_xpath("//button[contains(normalize-space(), 'Group by incident')]")
    chrome.click(group_btn)

    # Search filtering
    search_input = chrome.wait_css("input[placeholder*='Search alerts']")
    chrome.send_keys(search_input, "checkout-webhook")
    chrome.wait_text("checkout-webhook", timeout_s=10)

    # Refresh / Generate AI Rescue and confirm SYSTEM_LOGS badge stays preserved
    rescue_btn = chrome.wait_xpath(
        "//button[contains(., 'Refresh AI Rescue') or contains(., 'Generate AI Rescue') or contains(., 'Analyze & Generate AI Rescue')]"
    )
    chrome.click_js(rescue_btn)
    chrome.wait_until(
        lambda d: "how the error occurred" in d.body_text().lower() and "ai rescue plan" in d.body_text().lower(),
        timeout_s=30,
        description="AI Rescue explanation and plan",
    )
    refreshed_body = chrome.body_text()
    assert "SYSTEM LOGS" in refreshed_body
    assert "error-budget burn rate" not in refreshed_body.lower(), (
        "Repeated error log alert must not be misclassified as an SLO error-budget breach"
    )

    # Filter to Probes while search still holds 'checkout-webhook' -> empty state shows Reset filters
    probes_tab = chrome.wait_xpath("//button[@role='tab'][contains(., 'Probes')]")
    chrome.click(probes_tab)
    chrome.wait_text("No alerts match your current view", timeout_s=10)
    reset_btn = chrome.wait_xpath("//button[normalize-space()='Reset filters']")
    chrome.click(reset_btn)
    # Re-select Probes after reset and verify BLACKBOX SLO breach landed
    probes_tab = chrome.wait_xpath("//button[@role='tab'][contains(., 'Probes')]")
    chrome.click(probes_tab)
    chrome.wait_text("BLACKBOX", timeout_s=15)


def test_05_investigation_and_guided_remediation_approval_gate(
    e2e_stack: IsolatedOpsPilotStack,
    seeded: SeededWorkspace,
    chrome: ChromeDriverSession,
) -> None:
    """Verify Notification Center deep link focuses Guided Remediation, shows investigation evidence, and gates execution."""
    # Backend safety guards: unapproved -> 400, outsider -> 403
    unapproved_code, _ = e2e_stack.api_call(
        "POST",
        f"/incidents/{seeded.incident_id}/remediations/execute",
        token=seeded.owner.token,
        payload={
            "approved": False,
            "runbookId": "RB-DEPLOY-ROLLBACK",
            "actionType": "DEPLOYMENT_ROLLBACK",
            "targetProvider": "DEPLOYMENT",
            "targetResource": "checkout-api",
            "parameters": {"environment": "Production"},
        },
    )
    assert unapproved_code == 400, f"Expected 400 on unapproved remediation, got {unapproved_code}"
    outsider_code, _ = e2e_stack.api_call(
        "POST",
        f"/incidents/{seeded.incident_id}/remediations/execute",
        token=seeded.outsider.token,
        payload={
            "approved": True,
            "runbookId": "RB-DEPLOY-ROLLBACK",
            "actionType": "DEPLOYMENT_ROLLBACK",
            "targetProvider": "DEPLOYMENT",
            "targetResource": "checkout-api",
            "parameters": {"environment": "Production"},
        },
    )
    assert outsider_code == 403, f"Expected 403 on outsider remediation, got {outsider_code}"

    _ui_login(chrome, e2e_stack.base_url, seeded.owner.email, seeded.owner.password)
    chrome.get(f"{e2e_stack.base_url}/notifications")
    logs_tab = chrome.wait_xpath("//button[@role='tab'][contains(., 'Logs & Alerts')]")
    chrome.click(logs_tab)
    rem_link = chrome.wait_xpath("//a[contains(., 'Open Guided Remediation')]")
    chrome.click_js(rem_link)
    chrome.wait_until(
        lambda d: "section=remediation" in d.current_url and f"incident={seeded.incident_id}" in d.current_url,
        timeout_s=15,
        description="navigation to remediation section",
    )

    # Heading focused & visible; approval checkbox gates Execute button (never execute!)
    chrome.wait_text("Guided remediation & runbook rescue", timeout_s=20)
    exec_btn = chrome.wait_xpath("//button[contains(normalize-space(), 'Execute approved rescue')]")
    assert not chrome.is_enabled(exec_btn), "Execute button must stay disabled before explicit approval!"
    approval_cb = chrome.wait_xpath("//label[contains(., 'I approve executing')]//input[@type='checkbox']")
    chrome.click_js(approval_cb)
    assert chrome.is_enabled(exec_btn), "Execute button should enable after approval checkbox is checked."
    # Uncheck immediately — do NOT execute real remediation
    chrome.click_js(approval_cb)
    assert not chrome.is_enabled(exec_btn)

    # Investigation evidence present and manual refresh adds a report
    chrome.wait_text("Incident investigations", timeout_s=15)
    inv_btn = chrome.wait_xpath("//button[contains(., 'Investigate and save')]")
    before_reports = e2e_stack.api_call("GET", f"/incidents/{seeded.incident_id}/investigations", token=seeded.owner.token)[1]
    chrome.click_js(inv_btn)
    _wait_for(
        "manual investigation appended",
        lambda: len(e2e_stack.api_call("GET", f"/incidents/{seeded.incident_id}/investigations", token=seeded.owner.token)[1] or []) > len(before_reports),
        timeout_s=20,
    )


def test_06_live_operations_risk_anomaly_slo_and_cost(
    e2e_stack: IsolatedOpsPilotStack,
    seeded: SeededWorkspace,
    chrome: ChromeDriverSession,
) -> None:
    """Verify Live Operations displays Deployment Risk checks, anomaly detection, SLO breach, and AWS cost import."""
    # Save a pre-deploy risk check via API and verify it appears cleanly in calibration
    code, risk_before = e2e_stack.api_call(
        "GET",
        f"/projects/{seeded.project_id}/deployments/risk?environment=Production",
        token=seeded.owner.token,
    )
    assert code == 200 and risk_before["level"] in ("Low", "Medium", "High"), risk_before
    code, check = e2e_stack.api_call(
        "POST",
        f"/projects/{seeded.project_id}/deployments/risk/checks",
        token=seeded.owner.token,
        payload={"version": "v2.0.0-e2e", "environment": "Production"},
    )
    assert code == 201 and check["score"] == risk_before["score"], check

    _ui_login(chrome, e2e_stack.base_url, seeded.owner.email, seeded.owner.password)
    chrome.get(f"{e2e_stack.base_url}/operations?project={seeded.project_id}")
    chrome.wait_text("Operational timeline", timeout_s=20)
    chrome.wait_text("Release risk", timeout_s=20)

    # Expand Predictive Anomaly monitor
    anom_summary = chrome.wait_xpath("//summary[contains(., 'Predictive anomaly')]")
    chrome.click_js(anom_summary)
    chrome.wait_text("Active correlated anomaly incidents", timeout_s=20)

    # Expand Infrastructure cost & right-sizing and import a deterministic billing entry via UI
    cost_btn = chrome.wait_xpath("//button[contains(., 'Infrastructure cost')]")
    chrome.click_js(cost_btn)
    amount_input = chrome.wait_css("input[placeholder='125.50']")
    chrome.send_keys(amount_input, "88.50")
    save_cost_btn = chrome.wait_xpath("//button[contains(., 'Record billing snapshot')]")
    chrome.click_js(save_cost_btn)
    chrome.wait_text("$88.50", timeout_s=20)
    chrome.wait_text("AmazonEC2", timeout_s=15)

    # Expand Capacity and reliability (SLO panel) and verify seeded Iso Probe SLO + persisted breach attribution
    slo_btn = chrome.wait_xpath("//button[contains(., 'Capacity and reliability')]")
    chrome.click_js(slo_btn)
    chrome.wait_text("Iso Probe SLO", timeout_s=20)
    chrome.wait_text("AVAILABILITY breach", timeout_s=15)
    assert "500" in chrome.body_text() and "Attributed to recent change(s)" in chrome.body_text()


def test_07_copilot_traces_and_ai_outage_recovery(
    e2e_stack: IsolatedOpsPilotStack,
    seeded: SeededWorkspace,
    chrome: ChromeDriverSession,
) -> None:
    """Verify Copilot model specs, scoped tool/evidence traces, project switch reset, and live AI outage/recovery."""
    _ui_login(chrome, e2e_stack.base_url, seeded.owner.email, seeded.owner.password)
    chrome.get(f"{e2e_stack.base_url}/operations?project={seeded.project_id}")
    chrome.wait_text("Operational timeline", timeout_s=20)

    # Open Copilot and inspect model specs & mapped features
    copilot_btn = chrome.wait_css("button[aria-label='Open AI Copilot']")
    chrome.click(copilot_btn)
    chrome.wait_text("OpsPilot Sovereign Copilot", timeout_s=15)
    spec_btn = chrome.wait_css("button[aria-label='Inspect Sovereign Model Specs']")
    chrome.click(spec_btn)
    chrome.wait_text("mapped features", timeout_s=15)

    # Ask scoped SLO question
    textarea = chrome.wait_css("aside[aria-label='OpsPilot Sovereign AI Copilot'] textarea")
    chrome.send_keys(textarea, f"What is the SLO and error budget status for project #{seeded.project_id}?")
    chrome.click(chrome.wait_css("button[aria-label='Send query']"))
    chrome.wait_text("Iso Probe SLO", timeout_s=30)

    # Stop isolated ai-service only -> verify graceful outage fallback (no 500s, no fake normal verdict)
    e2e_stack.stop_ai()
    try:
        code, health_down = e2e_stack.api_call("GET", "/ai/health", token=seeded.owner.token)
        assert code == 200 and health_down.get("ready") is False, f"Expected ready=false during outage: {code} {health_down}"

        textarea = chrome.wait_css("aside[aria-label='OpsPilot Sovereign AI Copilot'] textarea")
        chrome.send_keys(textarea, "Diagnose active pod CrashLoopBackOff errors")
        chrome.click(chrome.wait_css("button[aria-label='Send query']"))
        chrome.wait_until(
            lambda d: "unavailable" in d.body_text().lower() or "fallback" in d.body_text().lower() or "offline" in d.body_text().lower(),
            timeout_s=30,
            description="Copilot graceful outage message",
        )
    finally:
        # Always restart isolated ai-service so stack recovers cleanly
        e2e_stack.start_ai()

    code, health_up = e2e_stack.api_call("GET", "/ai/health", token=seeded.owner.token)
    assert code == 200 and health_up.get("ready") is True and health_up.get("classes") == 22, health_up
    code, cls_res = e2e_stack.api_call(
        "POST",
        "/ai/classify/batch",
        token=seeded.owner.token,
        payload={"logMessages": ["cgroup out of memory: Killed process 412 (java) total-vm:4218920kB"]},
    )
    assert code == 200 and cls_res["results"][0]["category"] == "KUBERNETES_OOM_KILLED", cls_res


def test_08_mobile_responsiveness_and_light_dark_themes(
    e2e_stack: IsolatedOpsPilotStack,
    seeded: SeededWorkspace,
    chrome: ChromeDriverSession,
) -> None:
    """Verify no horizontal overflow at mobile widths and persistent light/dark theme switching."""
    _ui_login(chrome, e2e_stack.base_url, seeded.owner.email, seeded.owner.password)

    # Light/dark theme toggle persistence
    chrome.get(f"{e2e_stack.base_url}/notifications")
    chrome.wait_text("Notification Center", timeout_s=15)
    shell = chrome.wait_css(".dashboard-shell")
    initial_theme = chrome.attr(shell, "data-theme")
    assert initial_theme in ("dark", "light"), f"Unexpected theme: {initial_theme}"
    chrome.click(chrome.wait_css("button.dashboard-theme-toggle"))
    toggled_theme = "light" if initial_theme == "dark" else "dark"
    chrome.wait_until(
        lambda d: d.attr(d.css(".dashboard-shell"), "data-theme") == toggled_theme,
        timeout_s=10,
        description="theme toggle",
    )
    time.sleep(0.35)
    chrome.save_screenshot(SCREENSHOT_DIR / f"e2e_notifications_{toggled_theme}.png")
    chrome.refresh()
    chrome.wait_text("Notification Center", timeout_s=15)
    assert chrome.attr(chrome.wait_css(".dashboard-shell"), "data-theme") == toggled_theme
    # Switch back to verify reverse toggle
    chrome.click(chrome.wait_css("button.dashboard-theme-toggle"))
    chrome.wait_until(
        lambda d: d.attr(d.css(".dashboard-shell"), "data-theme") == initial_theme,
        timeout_s=10,
        description="theme toggle revert",
    )
    time.sleep(0.35)
    chrome.save_screenshot(SCREENSHOT_DIR / f"e2e_notifications_{initial_theme}.png")

    # Mobile overflow checks at 390px and 320px across core authenticated routes
    for width, height in ((390, 844), (320, 740)):
        chrome.set_window_size(width, height)
        for route in ("/notifications", "/operations", "/incidents", "/dashboard"):
            chrome.get(f"{e2e_stack.base_url}{route}")
            chrome.wait_css("button[aria-label='Open navigation']", timeout_s=15)
            overflow = int(
                chrome.execute_script(
                    "return Math.max(0, document.documentElement.scrollWidth - window.innerWidth);"
                )
            )
            assert overflow <= 1, f"Horizontal overflow of {overflow}px on {route} at {width}x{height}"
