package com.opspilot.service;

import com.opspilot.entity.NotificationEntity;
import com.opspilot.entity.Project;
import com.opspilot.entity.User;
import com.opspilot.exception.ForbiddenException;
import com.opspilot.repository.NotificationRepository;
import com.opspilot.repository.ProjectRepository;
import com.opspilot.security.ProjectScope;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.List;
import java.util.Optional;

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
}
