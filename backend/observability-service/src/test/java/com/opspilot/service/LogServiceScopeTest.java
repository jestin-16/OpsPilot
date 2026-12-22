package com.opspilot.service;

import com.opspilot.entity.LogEntity;
import com.opspilot.entity.Role;
import com.opspilot.entity.User;
import com.opspilot.provider.LogProvider;
import com.opspilot.repository.LogRepository;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.List;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.*;

class LogServiceScopeTest {
    @Test
    void projectFilterExcludesUnscopedExternalLogsEvenForAdmins() {
        LogService service = new LogService();
        LogProvider provider = mock(LogProvider.class);
        ReflectionTestUtils.setField(service, "logRepository", mock(LogRepository.class));
        ReflectionTestUtils.setField(service, "logProviders", List.of(provider));
        User admin = new User("Admin", "admin@example.org", "", Set.of(new Role("ADMIN", "")));
        LogEntity external = new LogEntity(null, "api", "INFO", "global");
        when(provider.fetchLogs(null, null, null)).thenReturn(List.of(external));

        assertEquals(List.of(), service.searchLogs(admin, 7L, null, null, null, "all", 50));
        verifyNoInteractions(provider);
        assertEquals(List.of(external), service.searchLogs(admin, null, null, null, null, "all", 50));
    }
}
