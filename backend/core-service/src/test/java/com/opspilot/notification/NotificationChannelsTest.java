package com.opspilot.notification;

import com.opspilot.entity.Integration;
import com.opspilot.entity.NotificationPolicy;
import com.opspilot.enums.ProviderType;
import com.opspilot.repository.IntegrationRepository;
import com.opspilot.util.WebhookSignature;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestTemplate;

import java.nio.charset.StandardCharsets;
import java.util.List;

import static org.hamcrest.Matchers.containsString;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.*;
import static org.springframework.test.web.client.response.MockRestResponseCreators.*;

@ExtendWith(MockitoExtension.class)
class NotificationChannelsTest {

    @Mock
    private IntegrationRepository integrationRepository;

    private NotificationPolicy policy(long projectId) {
        NotificationPolicy policy = new NotificationPolicy();
        policy.setId(42L);
        policy.setProjectId(projectId);
        policy.setEventType("INCIDENT_TRIGGERED");
        policy.setMinimumSeverity("CRITICAL");
        return policy;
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
    void teams_returnsTrueWhenUnconfiguredAndFalseOnServerError() {
        when(integrationRepository.findByProjectId(10L)).thenReturn(List.of());
        MicrosoftTeamsNotificationChannel empty = new MicrosoftTeamsNotificationChannel(integrationRepository);
        assertTrue(empty.deliver("No channel yet", policy(10L), null));

        Integration teams = integration(ProviderType.MICROSOFT_TEAMS, "{}",
                "{\"teamsWebhookUrl\":\"https://contoso.webhook.office.com/webhookb2/fail\"}");
        when(integrationRepository.findByProjectId(11L)).thenReturn(List.of(teams));
        MicrosoftTeamsNotificationChannel failing = new MicrosoftTeamsNotificationChannel(integrationRepository);
        RestTemplate rt = (RestTemplate) ReflectionTestUtils.getField(failing, "restTemplate");
        assertNotNull(rt);
        MockRestServiceServer server = MockRestServiceServer.bindTo(rt).build();
        server.expect(requestTo("https://contoso.webhook.office.com/webhookb2/fail"))
                .andRespond(withServerError());

        assertFalse(failing.deliver("Boom", policy(11L), null));
        server.verify();
    }

    @Test
    void webhook_signsPayloadWithHmacAndPostsToConfiguredUrl() {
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
        assertTrue(channel.deliver("Queue backlog exceeded threshold", policy(10L), null));
        server.verify();
    }

    @Test
    void webhook_returnsTrueWhenUnconfiguredAndFalseOnServerError() {
        when(integrationRepository.findByProjectId(10L)).thenReturn(List.of());
        WebhookNotificationChannel empty = new WebhookNotificationChannel(integrationRepository);
        assertTrue(empty.deliver("No webhook", policy(10L), null));

        Integration webhook = integration(ProviderType.WEBHOOK, "{}",
                "{\"webhookUrl\":\"https://hooks.example.com/err\"}");
        when(integrationRepository.findByProjectId(12L)).thenReturn(List.of(webhook));
        WebhookNotificationChannel failing = new WebhookNotificationChannel(integrationRepository);
        RestTemplate rt = (RestTemplate) ReflectionTestUtils.getField(failing, "restTemplate");
        assertNotNull(rt);
        MockRestServiceServer server = MockRestServiceServer.bindTo(rt).build();
        server.expect(requestTo("https://hooks.example.com/err"))
                .andRespond(withBadRequest());

        assertFalse(failing.deliver("Failed delivery", policy(12L), null));
        server.verify();
    }
}
