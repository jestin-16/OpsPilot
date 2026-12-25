package com.opspilot.scheduler;

import com.opspilot.entity.NotificationEntity;
import com.opspilot.repository.NotificationRepository;
import com.opspilot.service.AiAssistantService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;

/**
 * W4.3: Periodically runs drift-check against recent redacted log samples via ai-service.
 * Emits a deduplicated platform-wide SYSTEM_ALERT (admin/devops visible via projectId=null)
 * when drift_status == DRIFT_DETECTED. Never triggers automatic retraining or overwrites weights.
 *
 * Enable with {@code opspilot.ai.drift-monitor-enabled=true}.
 */
@Component
public class AiDriftMonitorScheduler {

    private static final Logger log = LoggerFactory.getLogger(AiDriftMonitorScheduler.class);

    private final AiAssistantService aiAssistantService;
    private final NotificationRepository notificationRepository;
    private final Clock clock;
    private final AtomicReference<Instant> lastAlertAt = new AtomicReference<>();

    private boolean enabled;
    private long cooldownHours = 6L;

    @Autowired
    public AiDriftMonitorScheduler(AiAssistantService aiAssistantService,
                                   NotificationRepository notificationRepository) {
        this(aiAssistantService, notificationRepository, Clock.systemUTC());
    }

    AiDriftMonitorScheduler(AiAssistantService aiAssistantService,
                            NotificationRepository notificationRepository,
                            Clock clock) {
        this.aiAssistantService = aiAssistantService;
        this.notificationRepository = notificationRepository;
        this.clock = clock;
    }

    @Value("${opspilot.ai.drift-monitor-enabled:false}")
    void setEnabled(boolean enabled) {
        this.enabled = enabled;
    }

    @Value("${opspilot.ai.drift-alert-cooldown-hours:6}")
    void setCooldownHours(long cooldownHours) {
        this.cooldownHours = cooldownHours;
    }

    @Scheduled(
            fixedDelayString = "${opspilot.ai.drift-check-ms:3600000}",
            initialDelayString = "${opspilot.ai.drift-check-initial-delay-ms:120000}"
    )
    public void runDriftCheck() {
        if (!enabled) {
            return;
        }
        Map<String, Object> result;
        try {
            result = aiAssistantService.checkGlobalDriftForScheduler();
        } catch (Exception e) {
            log.warn("Scheduled AI drift check failed ({})", e.getClass().getSimpleName());
            return;
        }
        if (result == null || !"DRIFT_DETECTED".equals(String.valueOf(result.get("drift_status")))) {
            return;
        }

        Instant now = Instant.now(clock);
        Duration cooldown = Duration.ofHours(Math.max(1L, cooldownHours));
        Instant prev = lastAlertAt.get();
        if (prev != null && prev.plus(cooldown).isAfter(now)) {
            return;
        }
        if (!lastAlertAt.compareAndSet(prev, now)) {
            return;
        }

        Object sampleCount = result.getOrDefault("sample_count", "unknown");
        Object oovRate = result.getOrDefault("oov_rate_pct", "unknown");
        Object avgConf = result.getOrDefault("avg_confidence_pct", "unknown");

        NotificationEntity notif = new NotificationEntity();
        notif.setUser(null);
        notif.setProjectId(null); // Platform-wide: visible only to ADMIN and DEVOPS per ProjectScope.
        notif.setType("SYSTEM_ALERT");
        notif.setSourceType("SYSTEM_LOGS");
        notif.setTitle("AI Model Drift Detected");
        notif.setMessage(String.format(
                "Scheduled drift check reported DRIFT_DETECTED (samples=%s, oov_rate_pct=%s, avg_confidence_pct=%s). "
                        + "Review ai-service/retrain_job.py runbook before any human-approved retraining.",
                sampleCount, oovRate, avgConf));
        notif.setAiExplanation("Vocabulary OOV rate or prediction confidence crossed the drift threshold in recent redacted telemetry.");
        notif.setAiRemediation("1. Inspect recent unclassified or low-confidence logs in Admin Dashboard.\n"
                + "2. Collect reviewed training examples without overwriting deployed weights.\n"
                + "3. Run ai-service/retrain_job.py in an isolated environment and verify evaluation_report.json before promotion.");
        try {
            notificationRepository.save(notif);
        } catch (Exception e) {
            lastAlertAt.compareAndSet(now, prev);
            log.warn("Failed to persist AI drift notification ({})", e.getClass().getSimpleName());
        }
    }
}
