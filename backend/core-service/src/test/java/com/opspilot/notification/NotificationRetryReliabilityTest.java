package com.opspilot.notification;

import com.opspilot.entity.NotificationDelivery;
import com.opspilot.entity.NotificationPolicy;
import com.opspilot.repository.NotificationDeliveryClaimRepository;
import com.opspilot.repository.NotificationDeliveryRepository;
import com.opspilot.repository.NotificationPolicyRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.jdbc.AutoConfigureTestDatabase;
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

@DataJpaTest(showSql = false, properties = {
        "spring.datasource.url=jdbc:h2:mem:retryreliability;MODE=PostgreSQL;DB_CLOSE_DELAY=-1;INIT=CREATE DOMAIN IF NOT EXISTS JSONB AS VARCHAR(100000)",
        "spring.datasource.driver-class-name=org.h2.Driver",
        "spring.datasource.username=sa",
        "spring.datasource.password=",
        "spring.flyway.enabled=false",
        "spring.cloud.discovery.enabled=false",
        "eureka.client.enabled=false",
        "spring.jpa.hibernate.ddl-auto=create-drop"
})
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@Transactional(propagation = Propagation.NOT_SUPPORTED)
class NotificationRetryReliabilityTest {

    private static final Instant FIXED_INSTANT = Instant.parse("2026-12-28T12:00:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(FIXED_INSTANT, ZoneOffset.UTC);
    private static final LocalDateTime NOW = LocalDateTime.ofInstant(FIXED_INSTANT, ZoneOffset.UTC);

    @Autowired private JdbcTemplate jdbc;
    @Autowired private NotificationPolicyRepository policyRepository;
    @Autowired private NotificationDeliveryRepository deliveryRepository;

    private NotificationDeliveryClaimRepository claimRepository;
    private NotificationChannel inAppChannel;
    private NotificationChannel emailChannel;
    private NotificationChannel webhookChannel;
    private NotificationDispatcher dispatcher;

    @BeforeEach
    void setUp() {
        jdbc.execute("DELETE FROM notification_deliveries");
        jdbc.execute("DELETE FROM notification_policies");

        claimRepository = new NotificationDeliveryClaimRepository(new NamedParameterJdbcTemplate(jdbc));
        inAppChannel = mock(NotificationChannel.class);
        when(inAppChannel.getChannelType()).thenReturn(ChannelType.IN_APP);
        emailChannel = mock(NotificationChannel.class);
        when(emailChannel.getChannelType()).thenReturn(ChannelType.EMAIL);
        webhookChannel = mock(NotificationChannel.class);
        when(webhookChannel.getChannelType()).thenReturn(ChannelType.WEBHOOK);

        dispatcher = new NotificationDispatcher(
                policyRepository,
                deliveryRepository,
                claimRepository,
                List.of(inAppChannel, emailChannel, webhookChannel),
                FIXED_CLOCK
        );
    }

    private NotificationPolicy savePolicy(boolean enabled, String channels) {
        NotificationPolicy p = new NotificationPolicy();
        p.setProjectId(1L);
        p.setEnabled(enabled);
        p.setSelectedChannels(channels);
        p.setCooldown(5);
        return policyRepository.saveAndFlush(p);
    }

    private NotificationDelivery saveDelivery(
            Long policyId,
            String eventId,
            String channel,
            String status,
            int retryCount,
            LocalDateTime lastAttemptAt,
            String message) {
        NotificationDelivery d = new NotificationDelivery();
        d.setPolicyId(policyId);
        d.setEventId(eventId);
        d.setChannel(channel);
        d.setStatus(status);
        d.setRetryCount(retryCount);
        d.setLastAttemptAt(lastAttemptAt);
        d.setMessage(message);
        return deliveryRepository.saveAndFlush(d);
    }

    @Test
    void retryStarvation_100OlderFailedInAppRowsDoNotBlockEligibleEmailDelivery() throws Exception {
        NotificationPolicy policy = savePolicy(true, "IN_APP,EMAIL");
        for (int i = 0; i < 100; i++) {
            saveDelivery(policy.getId(), "inapp-" + i, "IN_APP", "FAILED", 1,
                    NOW.minusHours(2).plusSeconds(i), "Blocked IN_APP #" + i);
        }
        NotificationDelivery dueEmail = saveDelivery(
                policy.getId(), "email-due", "EMAIL", "FAILED", 1,
                NOW.minusMinutes(3), "Eligible email alert");

        when(emailChannel.deliver(eq("Eligible email alert"), any(NotificationPolicy.class), isNull()))
                .thenReturn(true);

        dispatcher.retryFailedDeliveries();

        verify(inAppChannel, never()).deliver(any(), any(), any());
        verify(emailChannel, times(1)).deliver(eq("Eligible email alert"), any(NotificationPolicy.class), isNull());

        NotificationDelivery updated = deliveryRepository.findById(dueEmail.getId()).orElseThrow();
        assertEquals("DELIVERED", updated.getStatus());
        assertEquals(2, updated.getRetryCount());
        assertNull(updated.getClaimToken());
        assertNull(updated.getLeaseExpiresAt());
        assertNull(updated.getErrorMessage());
    }

    @Test
    void eligibilityFiltersApplyBeforeBatchLimitIncludingBoundariesNullsTiesAndPolicyState() throws Exception {
        NotificationPolicy active = savePolicy(true, "EMAIL, WEBHOOK");
        NotificationPolicy disabled = savePolicy(false, "EMAIL");
        NotificationPolicy removedChannel = savePolicy(true, "SLACK,EMAIL_BACKUP");

        // Ineligible rows inserted BEFORE eligible rows
        saveDelivery(active.getId(), "exhausted", "EMAIL", "FAILED", 3, NOW.minusHours(5), "Exhausted");
        saveDelivery(active.getId(), "perm", "EMAIL", "FAILED_PERMANENT", 1, NOW.minusHours(5), "Permanent");
        saveDelivery(disabled.getId(), "disabled-pol", "EMAIL", "FAILED", 1, NOW.minusHours(5), "Disabled policy");
        saveDelivery(999_999L, "missing-pol", "EMAIL", "FAILED", 1, NOW.minusHours(5), "Missing policy");
        saveDelivery(removedChannel.getId(), "removed-ch", "EMAIL", "FAILED", 1, NOW.minusHours(5), "Channel removed / prefix trap");
        saveDelivery(active.getId(), "r0-too-soon", "EMAIL", "FAILED", 0, NOW.minusSeconds(119), "r0 too soon");
        saveDelivery(active.getId(), "r1-too-soon", "EMAIL", "FAILED", 1, NOW.minusSeconds(119), "r1 too soon");
        saveDelivery(active.getId(), "r2-too-soon", "EMAIL", "FAILED", 2, NOW.minusSeconds(599), "r2 too soon");

        // Eligible rows: nulls first (tie-broken by ID), then exact 2m and 10m boundaries (tie-broken by ID)
        NotificationDelivery null1 = saveDelivery(active.getId(), "null-1", "EMAIL", "FAILED", 0, null, "null-1");
        NotificationDelivery null2 = saveDelivery(active.getId(), "null-2", "EMAIL", "FAILED", 1, null, "null-2");
        NotificationDelivery r2Due = saveDelivery(active.getId(), "r2-due", "EMAIL", "FAILED", 2, NOW.minusMinutes(10), "r2-due");
        NotificationDelivery r1Due = saveDelivery(active.getId(), "r1-due", "EMAIL", "FAILED", 1, NOW.minusMinutes(2), "r1-due");
        NotificationDelivery r0Due = saveDelivery(active.getId(), "r0-due", "EMAIL", "FAILED", 0, NOW.minusMinutes(2), "r0-due");
        NotificationDelivery tieWebhook = saveDelivery(active.getId(), "wh-due", "WEBHOOK", "FAILED", 1, NOW.minusMinutes(2), "wh-due");

        List<String> order = new ArrayList<>();
        when(emailChannel.deliver(any(), any(), isNull())).thenAnswer(inv -> {
            order.add(inv.getArgument(0));
            return true;
        });
        when(webhookChannel.deliver(any(), any(), isNull())).thenAnswer(inv -> {
            order.add(inv.getArgument(0));
            return true;
        });

        dispatcher.retryFailedDeliveries();

        assertEquals(List.of("null-1", "null-2", "r2-due", "r1-due", "r0-due", "wh-due"), order);
        assertEquals("DELIVERED", deliveryRepository.findById(null1.getId()).orElseThrow().getStatus());
        assertEquals("DELIVERED", deliveryRepository.findById(null2.getId()).orElseThrow().getStatus());
        assertEquals("DELIVERED", deliveryRepository.findById(r2Due.getId()).orElseThrow().getStatus());
        assertEquals(3, deliveryRepository.findById(r2Due.getId()).orElseThrow().getRetryCount());
        assertEquals("DELIVERED", deliveryRepository.findById(r1Due.getId()).orElseThrow().getStatus());
        assertEquals("DELIVERED", deliveryRepository.findById(r0Due.getId()).orElseThrow().getStatus());
        assertEquals("DELIVERED", deliveryRepository.findById(tieWebhook.getId()).orElseThrow().getStatus());
    }

    @Test
    void processesMoreThan100EligibleDeliveriesAcrossSuccessiveBoundedSweeps() throws Exception {
        NotificationPolicy policy = savePolicy(true, "EMAIL");
        for (int i = 0; i < 130; i++) {
            saveDelivery(policy.getId(), "bulk-" + i, "EMAIL", "FAILED", 1,
                    NOW.minusHours(1).plusSeconds(i), "Bulk #" + i);
        }

        List<String> deliveredMessages = new ArrayList<>();
        when(emailChannel.deliver(any(), any(), isNull())).thenAnswer(inv -> {
            deliveredMessages.add(inv.getArgument(0));
            return true;
        });

        dispatcher.retryFailedDeliveries();
        assertEquals(100, deliveredMessages.size());
        assertEquals("Bulk #0", deliveredMessages.get(0));
        assertEquals("Bulk #99", deliveredMessages.get(99));

        dispatcher.retryFailedDeliveries();
        assertEquals(130, deliveredMessages.size());
        assertEquals("Bulk #100", deliveredMessages.get(100));
        assertEquals("Bulk #129", deliveredMessages.get(129));
        assertEquals(130, deliveredMessages.stream().distinct().count());
    }

    @Test
    void policyDisabledBetweenClaimAndDispatchCancelsWithoutSendingAndExpiredLeasesRecoverWithFencing() throws Exception {
        NotificationPolicy policy = savePolicy(true, "EMAIL");
        NotificationDelivery recoverable = saveDelivery(policy.getId(), "lease-exp", "EMAIL", "RETRYING", 1,
                NOW.minusMinutes(5), "Expired lease alert");
        recoverable.setClaimToken("old-token");
        recoverable.setLeaseExpiresAt(NOW.minusSeconds(1));
        deliveryRepository.saveAndFlush(recoverable);

        NotificationDelivery exhaustedLease = saveDelivery(policy.getId(), "lease-max", "EMAIL", "RETRYING", 3,
                NOW.minusMinutes(5), "Exhausted lease");
        exhaustedLease.setClaimToken("dead-token");
        exhaustedLease.setLeaseExpiresAt(NOW.minusSeconds(1));
        deliveryRepository.saveAndFlush(exhaustedLease);

        // 1. Expired lease is reclaimed and stale token finalization is rejected.
        List<NotificationDelivery> claimed = claimRepository.claimDueRetryDeliveries(NOW, 10, Duration.ofMinutes(2));
        assertEquals(1, claimed.size());
        assertEquals(recoverable.getId(), claimed.get(0).getId());
        assertFalse(claimRepository.finalizeClaimedDelivery(
                recoverable.getId(), "old-token", "FAILED", "Stale worker overwrite"));
        assertEquals("RETRYING", deliveryRepository.findById(recoverable.getId()).orElseThrow().getStatus());
        assertTrue(claimRepository.finalizeClaimedDelivery(
                recoverable.getId(), claimed.get(0).getClaimToken(), "DELIVERED", null));

        // 2. Exhausted expired lease is finalized out of RETRYING cleanly.
        assertEquals(1, claimRepository.finalizeExpiredExhaustedRetries(NOW, 100));
        NotificationDelivery afterMax = deliveryRepository.findById(exhaustedLease.getId()).orElseThrow();
        assertEquals("FAILED", afterMax.getStatus());
        assertNull(afterMax.getClaimToken());

        // 3. Policy disabled in DB between claim and dispatch cancels without sending (no stale policy cache).
        NotificationDelivery racing = saveDelivery(policy.getId(), "policy-race", "EMAIL", "FAILED", 1,
                NOW.minusMinutes(5), "Race msg");
        List<NotificationDeliveryClaimRepository.ClaimedDelivery> racingClaimed =
                claimRepository.claimDueRetryDeliveriesWithPolicySnapshot(NOW, 1, Duration.ofMinutes(2));
        assertEquals(1, racingClaimed.size());
        jdbc.update("UPDATE notification_policies SET enabled = FALSE WHERE id = ?", policy.getId());

        NotificationDispatcher racingDispatcher = new NotificationDispatcher(
                policyRepository, deliveryRepository, claimRepository, List.of(inAppChannel, emailChannel), FIXED_CLOCK);
        racingDispatcher.dispatchClaimedDeliveries(racingClaimed);

        verify(emailChannel, never()).deliver(eq("Race msg"), any(), any());
        assertEquals("CANCELLED", deliveryRepository.findById(racing.getId()).orElseThrow().getStatus());
        assertNull(deliveryRepository.findById(racing.getId()).orElseThrow().getClaimToken());
    }

    @Test
    void preDispatchOwnershipPreventsStaleWorkerDuplicatesAndPreservesQueuedRetryBudget() throws Exception {
        NotificationPolicy policy = savePolicy(true, "EMAIL");
        NotificationDelivery first = saveDelivery(policy.getId(), "stale-1", "EMAIL", "FAILED", 1,
                NOW.minusMinutes(10), "First email");
        NotificationDelivery second = saveDelivery(policy.getId(), "stale-2", "EMAIL", "FAILED", 1,
                NOW.minusMinutes(9), "Second email");

        // 1. Stale worker claims both; Worker B reclaims and delivers second during first delivery.
        List<NotificationDeliveryClaimRepository.ClaimedDelivery> workerAClaimed =
                claimRepository.claimDueRetryDeliveriesWithPolicySnapshot(NOW, 2, Duration.ofMinutes(2));
        assertEquals(2, workerAClaimed.size());

        List<String> sent = new ArrayList<>();
        Clock clockB = Clock.fixed(FIXED_INSTANT.plus(Duration.ofMinutes(11)), ZoneOffset.UTC);
        NotificationChannel workerBEmail = mock(NotificationChannel.class);
        when(workerBEmail.getChannelType()).thenReturn(ChannelType.EMAIL);
        when(workerBEmail.deliver(any(), any(), isNull())).thenAnswer(inv -> {
            sent.add("B:" + inv.getArgument(0));
            return true;
        });
        NotificationDispatcher workerB = new NotificationDispatcher(
                policyRepository, deliveryRepository, claimRepository, List.of(inAppChannel, workerBEmail), clockB);

        NotificationChannel workerAEmail = mock(NotificationChannel.class);
        when(workerAEmail.getChannelType()).thenReturn(ChannelType.EMAIL);
        when(workerAEmail.deliver(any(), any(), isNull())).thenAnswer(inv -> {
            String msg = inv.getArgument(0);
            sent.add("A:" + msg);
            if ("First email".equals(msg)) {
                workerB.retryFailedDeliveries();
            }
            return true;
        });
        NotificationDispatcher workerA = new NotificationDispatcher(
                policyRepository, deliveryRepository, claimRepository, List.of(inAppChannel, workerAEmail), FIXED_CLOCK);

        workerA.dispatchClaimedDeliveries(workerAClaimed);

        assertEquals(1, sent.stream().filter(s -> s.endsWith("Second email")).count(),
                "Second email must be sent exactly once, never duplicated by stale Worker A");
        assertTrue(sent.contains("B:Second email"));
        assertFalse(sent.contains("A:Second email"));
        assertEquals("DELIVERED", deliveryRepository.findById(second.getId()).orElseThrow().getStatus());
        assertEquals("DELIVERED", deliveryRepository.findById(first.getId()).orElseThrow().getStatus());

        // 2. Expired lease without reclaim still blocks stale pre-dispatch send.
        NotificationDelivery expiredOnly = saveDelivery(policy.getId(), "expired-only", "EMAIL", "FAILED", 1,
                NOW.minusMinutes(10), "Expired only");
        List<NotificationDeliveryClaimRepository.ClaimedDelivery> expClaim =
                claimRepository.claimDueRetryDeliveriesWithPolicySnapshot(NOW, 1, Duration.ofMinutes(2));
        NotificationDispatcher expiredDispatcher = new NotificationDispatcher(
                policyRepository, deliveryRepository, claimRepository, List.of(inAppChannel, workerAEmail),
                Clock.fixed(FIXED_INSTANT.plus(Duration.ofMinutes(3)), ZoneOffset.UTC));
        expiredDispatcher.dispatchClaimedDeliveries(expClaim);
        verify(workerAEmail, never()).deliver(eq("Expired only"), any(), any());
        assertEquals("RETRYING", deliveryRepository.findById(expiredOnly.getId()).orElseThrow().getStatus());
        assertEquals(2, deliveryRepository.findById(expiredOnly.getId()).orElseThrow().getRetryCount());

        // 3. Policy deleted, channel removed, and project reassigned between claim and dispatch all cancel without sending.
        jdbc.execute("DELETE FROM notification_deliveries");
        NotificationDelivery delPolRow = saveDelivery(policy.getId(), "del-pol", "EMAIL", "FAILED", 1,
                NOW.minusMinutes(10), "Deleted policy");
        NotificationPolicy pol2 = savePolicy(true, "EMAIL");
        NotificationDelivery remChRow = saveDelivery(pol2.getId(), "rem-ch", "EMAIL", "FAILED", 1,
                NOW.minusMinutes(9), "Removed channel");
        NotificationPolicy pol3 = savePolicy(true, "EMAIL");
        pol3.setProjectId(1L);
        pol3 = policyRepository.saveAndFlush(pol3);
        NotificationDelivery projChgRow = saveDelivery(pol3.getId(), "proj-chg", "EMAIL", "FAILED", 1,
                NOW.minusMinutes(8), "Project changed");
        NotificationPolicy pol4 = savePolicy(true, "EMAIL");
        pol4.setMinimumSeverity("LOW");
        pol4.setEventType("OLD_EVENT");
        pol4 = policyRepository.saveAndFlush(pol4);
        NotificationDelivery cfgChgRow = saveDelivery(pol4.getId(), "cfg-chg", "EMAIL", "FAILED", 1,
                NOW.minusMinutes(7), "Config changed");

        List<NotificationDeliveryClaimRepository.ClaimedDelivery> batch =
                claimRepository.claimDueRetryDeliveriesWithPolicySnapshot(NOW, 10, Duration.ofMinutes(2));
        assertEquals(4, batch.size());
        policyRepository.deleteById(policy.getId());
        jdbc.update("UPDATE notification_policies SET selected_channels = 'SLACK' WHERE id = ?", pol2.getId());
        jdbc.update("UPDATE notification_policies SET project_id = 99 WHERE id = ?", pol3.getId());
        jdbc.update("UPDATE notification_policies SET minimum_severity = 'CRITICAL', event_type = 'NEW_EVENT', selected_channels = 'EMAIL,SLACK' WHERE id = ?", pol4.getId());

        List<NotificationPolicy> receivedPolicies = new ArrayList<>();
        NotificationChannel freshCheckEmail = mock(NotificationChannel.class);
        when(freshCheckEmail.getChannelType()).thenReturn(ChannelType.EMAIL);
        when(freshCheckEmail.deliver(any(), any(), isNull())).thenAnswer(inv -> {
            receivedPolicies.add(inv.getArgument(1));
            return true;
        });
        NotificationDispatcher checkDispatcher = new NotificationDispatcher(
                policyRepository, deliveryRepository, claimRepository, List.of(inAppChannel, freshCheckEmail), FIXED_CLOCK);
        checkDispatcher.dispatchClaimedDeliveries(batch);

        assertEquals("CANCELLED", deliveryRepository.findById(delPolRow.getId()).orElseThrow().getStatus());
        assertEquals("CANCELLED", deliveryRepository.findById(remChRow.getId()).orElseThrow().getStatus());
        assertEquals("CANCELLED", deliveryRepository.findById(projChgRow.getId()).orElseThrow().getStatus());
        assertEquals("DELIVERED", deliveryRepository.findById(cfgChgRow.getId()).orElseThrow().getStatus());
        assertEquals(1, receivedPolicies.size());
        assertEquals("CRITICAL", receivedPolicies.get(0).getMinimumSeverity());
        assertEquals("NEW_EVENT", receivedPolicies.get(0).getEventType());
        assertEquals("EMAIL,SLACK", receivedPolicies.get(0).getSelectedChannels());

        // 4. Default just-in-time retryFailedDeliveries() does not burn retry_count on unsent queued rows.
        jdbc.execute("DELETE FROM notification_deliveries");
        NotificationDelivery q1 = saveDelivery(pol4.getId(), "q1", "EMAIL", "FAILED", 0, NOW.minusMinutes(10), "Q1");
        NotificationDelivery q2 = saveDelivery(pol4.getId(), "q2", "EMAIL", "FAILED", 0, NOW.minusMinutes(9), "Q2");
        NotificationDelivery q3 = saveDelivery(pol4.getId(), "q3", "EMAIL", "FAILED", 0, NOW.minusMinutes(8), "Q3");

        NotificationChannel crashingChannel = mock(NotificationChannel.class);
        when(crashingChannel.getChannelType()).thenReturn(ChannelType.EMAIL);
        when(crashingChannel.deliver(eq("Q1"), any(), isNull())).thenThrow(new Error("Simulated JVM crash"));
        NotificationDispatcher jitDispatcher = new NotificationDispatcher(
                policyRepository, deliveryRepository, claimRepository, List.of(inAppChannel, crashingChannel), FIXED_CLOCK);

        assertThrows(Error.class, jitDispatcher::retryFailedDeliveries);
        assertEquals("RETRYING", deliveryRepository.findById(q1.getId()).orElseThrow().getStatus());
        assertEquals(1, deliveryRepository.findById(q1.getId()).orElseThrow().getRetryCount());
        assertEquals("FAILED", deliveryRepository.findById(q2.getId()).orElseThrow().getStatus());
        assertEquals(0, deliveryRepository.findById(q2.getId()).orElseThrow().getRetryCount());
        assertEquals("FAILED", deliveryRepository.findById(q3.getId()).orElseThrow().getStatus());
        assertEquals(0, deliveryRepository.findById(q3.getId()).orElseThrow().getRetryCount());
    }
}
