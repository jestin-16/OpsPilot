BEGIN;

DO $$
DECLARE
    v_user_id BIGINT;
    v_checkout_project_id BIGINT;
    v_unrelated_project_id BIGINT;
    v_deployment_id BIGINT;
    v_utc_now TIMESTAMP WITHOUT TIME ZONE := (CURRENT_TIMESTAMP AT TIME ZONE 'UTC');
    v_recent_ts TIMESTAMP WITHOUT TIME ZONE := v_utc_now - INTERVAL '1 minute';
    v_baseline_ts TIMESTAMP WITHOUT TIME ZONE := v_utc_now - INTERVAL '10 minutes';
BEGIN
    SELECT id
    INTO STRICT v_user_id
    FROM users
    WHERE email = 'phase2@example.com';

    INSERT INTO projects (
        project_name,
        description,
        repository_url,
        owner_id,
        status,
        created_at,
        slug,
        environment
    )
    VALUES (
        'Phase2 Checkout',
        'Phase 2 verification project for checkout telemetry and failure correlation.',
        'https://example.com/opspilot/phase2-checkout',
        v_user_id,
        'Active',
        v_utc_now - INTERVAL '1 day',
        'phase2-checkout',
        'prod'
    )
    RETURNING id INTO v_checkout_project_id;

    INSERT INTO projects (
        project_name,
        description,
        repository_url,
        owner_id,
        status,
        created_at,
        slug,
        environment
    )
    VALUES (
        'Phase2 Unrelated Billing',
        'Unrelated distractor project for Phase 2 telemetry isolation checks.',
        'https://example.com/opspilot/phase2-unrelated-billing',
        v_user_id,
        'Active',
        v_utc_now - INTERVAL '1 day',
        'phase2-unrelated-billing',
        'dev'
    )
    RETURNING id INTO v_unrelated_project_id;

    INSERT INTO deployments (
        project_id,
        version,
        environment,
        status,
        deployed_by_id,
        deployed_at,
        source,
        actor,
        updated_at
    )
    VALUES (
        v_checkout_project_id,
        'v2.14.3',
        'Production',
        'Failed',
        v_user_id,
        v_recent_ts,
        'MANUAL',
        'phase2@example.com',
        v_recent_ts
    )
    RETURNING id INTO v_deployment_id;

    INSERT INTO commit_logs (
        author,
        branch_name,
        commit_sha,
        message,
        "timestamp",
        project_id
    )
    VALUES (
        'phase2-dev',
        'main',
        'abc1234',
        'Fix payment intent validation in checkout service (#23)',
        v_recent_ts - INTERVAL '30 seconds',
        v_checkout_project_id
    );

    INSERT INTO pull_request_logs (
        project_id,
        pr_number,
        title,
        state,
        author,
        source_branch,
        target_branch,
        head_sha,
        html_url,
        body_summary,
        checks_status,
        additions,
        deletions,
        changed_files,
        merged_at,
        updated_at,
        created_at
    )
    VALUES (
        v_checkout_project_id,
        23,
        'Fix payment intent validation in checkout service',
        'merged',
        'phase2-dev',
        'fix/checkout-payment-intent',
        'main',
        'abc1234',
        'https://example.com/opspilot/phase2-checkout/pull/23',
        'Updates checkout payment intent guard before calling gateway.',
        'success',
        42,
        11,
        3,
        v_recent_ts - INTERVAL '30 seconds',
        v_recent_ts - INTERVAL '30 seconds',
        v_utc_now - INTERVAL '20 minutes'
    );

    INSERT INTO logs (
        source_service,
        log_level,
        message,
        timestamp,
        deployment_id,
        project_id
    )
    VALUES
        ('checkout', 'ERROR', 'NullPointerException in PaymentIntentValidator during checkout confirm', v_recent_ts - INTERVAL '10 seconds', v_deployment_id, v_checkout_project_id),
        ('checkout', 'ERROR', 'Payment gateway confirmation failed with HTTP 502 for order ORD-9012', v_recent_ts - INTERVAL '5 seconds', v_deployment_id, v_checkout_project_id),
        ('checkout', 'ERROR', 'NullPointerException in PaymentIntentValidator during checkout confirm', v_recent_ts, v_deployment_id, v_checkout_project_id),
        ('checkout', 'ERROR', 'Checkout transaction aborted due to upstream validation error', v_recent_ts + INTERVAL '5 seconds', v_deployment_id, v_checkout_project_id),
        ('checkout', 'ERROR', 'Failed to finalize checkout session after deployment v2.14.3', v_recent_ts + INTERVAL '10 seconds', v_deployment_id, v_checkout_project_id),
        ('checkout', 'ERROR', 'Transient timeout reading checkout cache key session-441', v_baseline_ts, NULL, v_checkout_project_id),
        ('inventory', 'ERROR', 'Unrelated inventory stock sync failure in checkout project', v_recent_ts, NULL, v_checkout_project_id),
        ('billing', 'ERROR', 'Distractor invoice PDF renderer failed in unrelated billing project', v_recent_ts, NULL, v_unrelated_project_id),
        ('checkout', 'ERROR', 'Distractor webhook retry exhausted in unrelated billing project', v_recent_ts - INTERVAL '15 seconds', NULL, v_unrelated_project_id);
END $$;

COMMIT;
