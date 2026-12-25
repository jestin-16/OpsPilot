package com.opspilot.service;

import com.opspilot.entity.NotificationEntity;
import com.opspilot.entity.Project;
import com.opspilot.entity.Role;
import com.opspilot.entity.User;
import com.opspilot.exception.ForbiddenException;
import com.opspilot.repository.NotificationRepository;
import com.opspilot.repository.ProjectRepository;
import com.opspilot.security.ProjectScope;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.List;
import java.util.Optional;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class NotificationServiceTest {
    @Test
    void projectBroadcastsAreScopedForReadsAndActions() {
        var projects = mock(ProjectRepository.class);
        var repository = mock(NotificationRepository.class);
        var service = new NotificationService();
        ReflectionTestUtils.setField(service, "notificationRepository", repository);
        ReflectionTestUtils.setField(service, "projectScope", new ProjectScope(projects));
        User user = new User();
        user.setId(1L);
        User other = new User();
        other.setId(2L);
        Project project = new Project();
        project.setOwner(other);
        when(projects.findById(42L)).thenReturn(Optional.of(project));
        when(projects.findIdsByOwner(user)).thenReturn(List.of(11L));
        var hidden = new NotificationEntity();
        hidden.setProjectId(42L);
        var own = new NotificationEntity();
        own.setProjectId(11L);
        var broadcast = new NotificationEntity();
        when(repository.findByUserIdOrUserIsNullOrderByCreatedAtDesc(1L)).thenReturn(List.of(hidden,own,broadcast));
        when(repository.findById(9L)).thenReturn(Optional.of(hidden));
        assertEquals(List.of(own,broadcast), service.getUserNotifications(user));
        assertThrows(ForbiddenException.class, () -> service.markAsRead(9L,user));
        assertThrows(ForbiddenException.class, () -> service.analyzeNotification(9L,user));
        verify(repository,never()).save(any());
    }

    @Test
    void webhookBurstNoticeBlocksOutsidersAndPreservesSystemLogsOnOwnerReanalysis() {
        var projects = mock(ProjectRepository.class);
        var repository = mock(NotificationRepository.class);
        var aiService = new ErrorNotificationAiService();
        ReflectionTestUtils.setField(aiService, "notificationRepository", repository);
        ReflectionTestUtils.setField(aiService, "aiServiceUrl", "");
        var service = new NotificationService();
        ReflectionTestUtils.setField(service, "notificationRepository", repository);
        ReflectionTestUtils.setField(service, "projectScope", new ProjectScope(projects));
        ReflectionTestUtils.setField(service, "errorNotificationAiService", aiService);

        User owner = new User();
        owner.setId(10L);
        User outsiderWithNoProjects = new User();
        outsiderWithNoProjects.setId(20L);
        User admin = new User();
        admin.setId(30L);
        admin.setRoles(Set.of(new Role("ADMIN", "Admin")));

        Project projectA = new Project();
        projectA.setId(42L);
        projectA.setOwner(owner);

        NotificationEntity notice = new NotificationEntity();
        notice.setNotificationId(100L);
        notice.setType("SYSTEM_ALERT");
        notice.setSourceType("SYSTEM_LOGS");
        notice.setProjectId(42L);
        notice.setIncidentId(55L);
        notice.setTitle("REPEATED ERROR LOGS · webhook:7");
        notice.setMessage("Repeated error logs detected for source 'alpha-webhook' (webhook:7): 5 severe logs (ERROR/FATAL/CRITICAL) observed in the last 5 min (threshold: 5).");

        when(projects.findById(42L)).thenReturn(Optional.of(projectA));
        when(projects.findIdsByOwner(owner)).thenReturn(List.of(42L));
        when(projects.findIdsByOwner(outsiderWithNoProjects)).thenReturn(List.of());
        when(repository.findByUserIdOrUserIsNullOrderByCreatedAtDesc(10L)).thenReturn(List.of(notice));
        when(repository.findByUserIdOrUserIsNullOrderByCreatedAtDesc(20L)).thenReturn(List.of(notice));
        when(repository.findByUserIdOrUserIsNullOrderByCreatedAtDesc(30L)).thenReturn(List.of(notice));
        when(repository.findById(100L)).thenReturn(Optional.of(notice));
        when(repository.save(any(NotificationEntity.class))).thenAnswer(inv -> inv.getArgument(0));

        assertTrue(service.getUserNotifications(null).isEmpty());
        assertTrue(service.getUserNotifications(outsiderWithNoProjects).isEmpty());
        assertThrows(ForbiddenException.class, () -> service.markAsRead(100L, outsiderWithNoProjects));
        assertThrows(ForbiddenException.class, () -> service.analyzeNotification(100L, outsiderWithNoProjects));
        assertThrows(ForbiddenException.class, () -> service.analyzeNotification(100L, null));
        verify(repository, never()).save(any());

        assertEquals(List.of(notice), service.getUserNotifications(owner));
        assertEquals(List.of(notice), service.getUserNotifications(admin));

        NotificationEntity reanalyzed = service.analyzeNotification(100L, owner);
        assertEquals("SYSTEM_LOGS", reanalyzed.getSourceType());
        assertEquals(42L, reanalyzed.getProjectId());
        assertEquals(55L, reanalyzed.getIncidentId());
        assertNotNull(reanalyzed.getAiExplanation());
        assertTrue(reanalyzed.getAiExplanation().contains("SYSTEM_LOGS"));
        assertTrue(reanalyzed.getAiExplanation().contains("5 severe logs"));
        assertNotNull(reanalyzed.getAiRemediation());
    }
}
