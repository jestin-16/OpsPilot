package com.opspilot.notification;

import com.opspilot.entity.Integration;
import com.opspilot.entity.NotificationDelivery;
import com.opspilot.entity.NotificationPolicy;
import com.opspilot.enums.ProviderType;
import com.opspilot.repository.IntegrationRepository;
import com.opspilot.util.WebhookSignature;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.mail.MailAuthenticationException;
import org.springframework.mail.MailSendException;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestTemplate;

import java.nio.charset.StandardCharsets;
import java.util.List;

import static org.hamcrest.Matchers.containsString;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.*;
import static org.springframework.test.web.client.response.MockRestResponseCreators.*;

@ExtendWith(MockitoExtension.class)
class NotificationChannelsTest {

    @Mock
    private IntegrationRepository integrationRepository;

    @Mock
    private JavaMailSender mailSender;

    private NotificationPolicy policy(long projectId) {
        NotificationPolicy policy = new NotificationPolicy();
        policy.setId(42L);
        policy.setProjectId(projectId);
        policy.setEventType("INCIDENT_TRIGGERED");
        policy.setMinimumSeverity("CRITICAL");
        return policy;
    }

    private NotificationDelivery delivery(long id, String eventId, String channel, String message) {
        NotificationDelivery d = new NotificationDelivery();
        d.setId(id);
        d.setPolicyId(42L);
        d.setEventId(eventId);
        d.setChannel(channel);
        d.setMessage(message);
        return d;
    }

    private Integration integration(ProviderType provider, String configJson, String secretJson) {
        Integration i = new Integration();
        i.setId(7L);
        i.setProvider(provider);
        i.setConfiguration(configJson);
        i.setCredentialReference(secretJson);
        return i;
    }

    @Test
    void teams_postsMessageCardToVaultWebhookUrl() {
        Integration slack = integration(ProviderType.SLACK, "{}", "{\"webhookUrl\":\"https://hooks.slack.com/skip\"}");
        Integration teams = integration(ProviderType.MICROSOFT_TEAMS, "{}",
                "{\"webhookUrl\":\"https://contoso.webhook.office.com/webhookb2/abc\"}");
        when(integrationRepository.findByProjectId(10L)).thenReturn(List.of(slack, teams));

        MicrosoftTeamsNotificationChannel channel = new MicrosoftTeamsNotificationChannel(integrationRepository);
        RestTemplate rt = (RestTemplate) ReflectionTestUtils.getField(channel, "restTemplate");
        assertNotNull(rt);
        MockRestServiceServer server = MockRestServiceServer.bindTo(rt).build();
        server.expect(requestTo("https://contoso.webhook.office.com/webhookb2/abc"))
                .andExpect(method(HttpMethod.POST))
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(content().string(containsString("\"@type\":\"MessageCard\"")))
                .andExpect(content().string(containsString("Database latency spike")))
                .andRespond(withSuccess("1", MediaType.TEXT_PLAIN));

        assertEquals(ChannelType.MICROSOFT_TEAMS, channel.getChannelType());
        assertTrue(channel.deliver("Database latency spike", policy(10L), null));
        server.verify();
    }

    @Test
    void teams_classifiesRetryableAndPermanentFailuresAndPreservesUnconfiguredSkip() {
        when(integrationRepository.findByProjectId(10L)).thenReturn(List.of());
        MicrosoftTeamsNotificationChannel empty = new MicrosoftTeamsNotificationChannel(integrationRepository);
        assertTrue(empty.deliver("No channel yet", policy(10L), null));

        Integration teams = integration(ProviderType.MICROSOFT_TEAMS, "{}",
                "{\"teamsWebhookUrl\":\"https://contoso.webhook.office.com/webhookb2/fail-secret\"}");
        when(integrationRepository.findByProjectId(11L)).thenReturn(List.of(teams));
        MicrosoftTeamsNotificationChannel channel = new MicrosoftTeamsNotificationChannel(integrationRepository);
        RestTemplate rt = (RestTemplate) ReflectionTestUtils.getField(channel, "restTemplate");
        assertNotNull(rt);
        MockRestServiceServer server = MockRestServiceServer.bindTo(rt).build();
        server.expect(requestTo("https://contoso.webhook.office.com/webhookb2/fail-secret"))
                .andRespond(withStatus(HttpStatus.TOO_MANY_REQUESTS));
        server.expect(requestTo("https://contoso.webhook.office.com/webhookb2/fail-secret"))
                .andRespond(withStatus(HttpStatus.FORBIDDEN));

        ChannelDeliveryResult retryable = channel.deliverAttempt(
                delivery(1L, "alert-1", "MICROSOFT_TEAMS", "Boom"), policy(11L), null);
        assertFalse(retryable.delivered());
        assertTrue(retryable.retryable());
        assertFalse(retryable.errorMessage().contains("fail-secret"));

        ChannelDeliveryResult permanent = channel.deliverAttempt(
                delivery(2L, "alert-2", "MICROSOFT_TEAMS", "Boom"), policy(11L), null);
        assertFalse(permanent.delivered());
        assertFalse(permanent.retryable());
        assertFalse(permanent.errorMessage().contains("fail-secret"));
        server.verify();
    }

    @Test
    void webhook_signsPayloadWithHmacAddsIdempotencyHeadersAndPostsToConfiguredUrl() {
        Integration webhook = integration(ProviderType.WEBHOOK,
                "{\"webhookUrl\":\"https://hooks.example.com/opspilot\"}",
                "{\"signingSecret\":\"super-secret-key\"}");
        when(integrationRepository.findByProjectId(10L)).thenReturn(List.of(webhook));

        WebhookNotificationChannel channel = new WebhookNotificationChannel(integrationRepository);
        RestTemplate rt = (RestTemplate) ReflectionTestUtils.getField(channel, "restTemplate");
        assertNotNull(rt);
        MockRestServiceServer server = MockRestServiceServer.bindTo(rt).build();
        server.expect(requestTo("https://hooks.example.com/opspilot"))
                .andExpect(method(HttpMethod.POST))
                .andExpect(header("Idempotency-Key", "opspilot-delivery-77"))
                .andExpect(header("X-OpsPilot-Delivery-Id", "opspilot-delivery-77"))
                .andExpect(header("X-OpsPilot-Signature", org.hamcrest.Matchers.startsWith("sha256=")))
                .andExpect(request -> {
                    String sig = request.getHeaders().getFirst("X-OpsPilot-Signature");
                    byte[] body = request.getBody().toString().getBytes(StandardCharsets.UTF_8);
                    assertTrue(WebhookSignature.verify("super-secret-key", body, sig),
                            "signature must verify against raw JSON body");
                })
                .andExpect(content().string(containsString("\"eventType\":\"INCIDENT_TRIGGERED\"")))
                .andExpect(content().string(containsString("\"severity\":\"CRITICAL\"")))
                .andRespond(withSuccess("{\"ok\":true}", MediaType.APPLICATION_JSON));

        assertEquals(ChannelType.WEBHOOK, channel.getChannelType());
        ChannelDeliveryResult result = channel.deliverAttempt(
                delivery(77L, "alert-77", "WEBHOOK", "Queue backlog exceeded threshold"), policy(10L), null);
        assertTrue(result.delivered());
        server.verify();
    }

    @Test
    void webhook_classifiesBadRequestAsPermanentServerErrorAsRetryableAndRedactsUrl() {
        when(integrationRepository.findByProjectId(10L)).thenReturn(List.of());
        WebhookNotificationChannel empty = new WebhookNotificationChannel(integrationRepository);
        assertTrue(empty.deliver("No webhook", policy(10L), null));

        Integration webhook = integration(ProviderType.WEBHOOK, "{}",
                "{\"webhookUrl\":\"https://hooks.example.com/super-secret-path-token\"}");
        when(integrationRepository.findByProjectId(12L)).thenReturn(List.of(webhook));
        WebhookNotificationChannel channel = new WebhookNotificationChannel(integrationRepository);
        RestTemplate rt = (RestTemplate) ReflectionTestUtils.getField(channel, "restTemplate");
        assertNotNull(rt);
        MockRestServiceServer server = MockRestServiceServer.bindTo(rt).build();
        server.expect(requestTo("https://hooks.example.com/super-secret-path-token"))
                .andRespond(withBadRequest());
        server.expect(requestTo("https://hooks.example.com/super-secret-path-token"))
                .andRespond(withServerError());
        server.expect(requestTo("https://hooks.example.com/super-secret-path-token"))
                .andRespond(req -> { throw new ResourceAccessException("timed out calling https://hooks.example.com/super-secret-path-token"); });

        ChannelDeliveryResult badReq = channel.deliverAttempt(
                delivery(1L, "a-1", "WEBHOOK", "Failed delivery"), policy(12L), null);
        assertFalse(badReq.delivered());
        assertFalse(badReq.retryable());
        assertFalse(badReq.errorMessage().contains("super-secret-path-token"));

        ChannelDeliveryResult serverErr = channel.deliverAttempt(
                delivery(2L, "a-2", "WEBHOOK", "Failed delivery"), policy(12L), null);
        assertFalse(serverErr.delivered());
        assertTrue(serverErr.retryable());

        ChannelDeliveryResult timeout = channel.deliverAttempt(
                delivery(3L, "a-3", "WEBHOOK", "Failed delivery"), policy(12L), null);
        assertFalse(timeout.delivered());
        assertTrue(timeout.retryable());
        assertFalse(timeout.errorMessage().contains("super-secret-path-token"));
        server.verify();
    }

    @Test
    void slack_and_discord_classifyTransportAndClientErrorsWithRedaction() {
        Integration slack = integration(ProviderType.SLACK, "{}",
                "{\"webhookUrl\":\"https://hooks.slack.com/services/T1/B1/SECRET\"}");
        Integration discord = integration(ProviderType.DISCORD, "{}",
                "{\"webhookUrl\":\"https://discord.com/api/webhooks/123/SECRET\"}");
        when(integrationRepository.findByProjectId(15L)).thenReturn(List.of(slack, discord));

        SlackNotificationChannel slackChannel = new SlackNotificationChannel(integrationRepository);
        RestTemplate slackRt = (RestTemplate) ReflectionTestUtils.getField(slackChannel, "restTemplate");
        assertNotNull(slackRt);
        MockRestServiceServer slackServer = MockRestServiceServer.bindTo(slackRt).build();
        slackServer.expect(requestTo("https://hooks.slack.com/services/T1/B1/SECRET"))
                .andRespond(withStatus(HttpStatus.SERVICE_UNAVAILABLE));
        slackServer.expect(requestTo("https://hooks.slack.com/services/T1/B1/SECRET"))
                .andRespond(withStatus(HttpStatus.NOT_FOUND));

        ChannelDeliveryResult s503 = slackChannel.deliverAttempt(
                delivery(10L, "e-10", "SLACK", "msg"), policy(15L), null);
        assertTrue(s503.retryable());
        assertFalse(s503.errorMessage().contains("SECRET"));
        ChannelDeliveryResult s404 = slackChannel.deliverAttempt(
                delivery(11L, "e-11", "SLACK", "msg"), policy(15L), null);
        assertFalse(s404.retryable());
        assertFalse(s404.errorMessage().contains("SECRET"));
        slackServer.verify();

        DiscordNotificationChannel discordChannel = new DiscordNotificationChannel(integrationRepository);
        RestTemplate discordRt = (RestTemplate) ReflectionTestUtils.getField(discordChannel, "restTemplate");
        assertNotNull(discordRt);
        MockRestServiceServer discordServer = MockRestServiceServer.bindTo(discordRt).build();
        discordServer.expect(requestTo("https://discord.com/api/webhooks/123/SECRET"))
                .andRespond(withSuccess("{}", MediaType.APPLICATION_JSON));
        discordServer.expect(requestTo("https://discord.com/api/webhooks/123/SECRET"))
                .andRespond(withStatus(HttpStatus.UNAUTHORIZED));

        assertTrue(discordChannel.deliverAttempt(delivery(12L, "e-12", "DISCORD", "ok"), policy(15L), null).delivered());
        ChannelDeliveryResult d401 = discordChannel.deliverAttempt(delivery(13L, "e-13", "DISCORD", "msg"), policy(15L), null);
        assertFalse(d401.delivered());
        assertFalse(d401.retryable());
        assertFalse(d401.errorMessage().contains("SECRET"));
        discordServer.verify();
    }

    @Test
    void pagerDuty_sendsDeterministicDedupKeyAndClassifiesResponses() {
        Integration pd = integration(ProviderType.PAGERDUTY, "{}",
                "{\"routingKey\":\"pd-secret-routing-key\"}");
        when(integrationRepository.findByProjectId(20L)).thenReturn(List.of(pd));

        PagerDutyNotificationChannel channel = new PagerDutyNotificationChannel(integrationRepository);
        RestTemplate rt = (RestTemplate) ReflectionTestUtils.getField(channel, "restTemplate");
        assertNotNull(rt);
        MockRestServiceServer server = MockRestServiceServer.bindTo(rt).build();
        server.expect(requestTo("https://events.pagerduty.com/v2/enqueue"))
                .andExpect(method(HttpMethod.POST))
                .andExpect(content().string(containsString("\"dedup_key\":\"opspilot-delivery-99\"")))
                .andRespond(withSuccess("{\"status\":\"success\"}", MediaType.APPLICATION_JSON));
        server.expect(requestTo("https://events.pagerduty.com/v2/enqueue"))
                .andRespond(withStatus(HttpStatus.BAD_GATEWAY));
        server.expect(requestTo("https://events.pagerduty.com/v2/enqueue"))
                .andRespond(withBadRequest());

        assertTrue(channel.deliverAttempt(delivery(99L, "alert-99", "PAGERDUTY", "DB down"), policy(20L), null).delivered());
        ChannelDeliveryResult r502 = channel.deliverAttempt(delivery(100L, "alert-100", "PAGERDUTY", "DB down"), policy(20L), null);
        assertTrue(r502.retryable());
        ChannelDeliveryResult r400 = channel.deliverAttempt(delivery(101L, "alert-101", "PAGERDUTY", "DB down"), policy(20L), null);
        assertFalse(r400.retryable());
        assertFalse(r400.errorMessage().contains("pd-secret-routing-key"));
        server.verify();
    }

    @Test
    void email_distinguishesConfigurationAuthAndTransportFailures() {
        EmailNotificationChannel unconfigured = new EmailNotificationChannel(null, "alerts@opspilot.test");
        ChannelDeliveryResult noSender = unconfigured.deliverAttempt(
                delivery(1L, "a-1", "EMAIL", "msg"), policy(1L), null);
        assertFalse(noSender.delivered());
        assertFalse(noSender.retryable());

        EmailNotificationChannel configured = new EmailNotificationChannel(mailSender, "alerts@opspilot.test");
        assertTrue(configured.deliverAttempt(delivery(2L, "a-2", "EMAIL", "ok"), policy(1L), null).delivered());

        doThrow(new MailAuthenticationException("bad smtp password=secret"))
                .when(mailSender).send(any(SimpleMailMessage.class));
        ChannelDeliveryResult authFail = configured.deliverAttempt(
                delivery(3L, "a-3", "EMAIL", "msg"), policy(1L), null);
        assertFalse(authFail.delivered());
        assertFalse(authFail.retryable());
        assertFalse(authFail.errorMessage().contains("secret"));

        doThrow(new MailSendException("connection reset"))
                .when(mailSender).send(any(SimpleMailMessage.class));
        ChannelDeliveryResult transientFail = configured.deliverAttempt(
                delivery(4L, "a-4", "EMAIL", "msg"), policy(1L), null);
        assertFalse(transientFail.delivered());
        assertTrue(transientFail.retryable());
    }
}
