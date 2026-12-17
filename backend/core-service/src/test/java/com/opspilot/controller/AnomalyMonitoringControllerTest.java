package com.opspilot.controller;

import com.opspilot.entity.User;
import com.opspilot.security.ProjectScope;
import com.opspilot.service.MetricDetector;
import com.opspilot.service.ProjectMetrics;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseBuilder;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseType;
import org.springframework.security.access.AccessDeniedException;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class AnomalyMonitoringControllerTest {

    @Test
    void returnsPredictiveOverviewForAuthorizedUserAndRejectsUnauthorizedUser() {
        var database = new EmbeddedDatabaseBuilder().generateUniqueName(true).setType(EmbeddedDatabaseType.H2).build();
        try {
            var db = new JdbcTemplate(database);
            db.execute("create table incidents(id bigint primary key, project_id bigint, title varchar(200), status varchar(30), description varchar(500))");
            db.execute("create table incident_anomaly_signals(id bigint auto_increment primary key, incident_id bigint, project_id bigint, signal varchar(32), condition varchar(32), recorded_at timestamp)");
            db.execute("insert into incidents values(11, 1, 'Prometheus anomaly · project #1', 'OPEN', 'Memory rising toward 95%')");
            db.execute("insert into incidents values(12, 1, 'Resolved spike · project #1', 'RESOLVED', 'Old resolved spike')");
            db.execute("insert into incident_anomaly_signals(incident_id, project_id, signal, condition, recorded_at) values" +
                    "(11, 1, 'memory', 'forecast', current_timestamp)," +
                    "(12, 1, 'cpu', 'spike', current_timestamp)");

            var scope = mock(ProjectScope.class);
            var metrics = mock(ProjectMetrics.class);
            var snapshot = new MetricDetector.SignalSnapshot(
                    1L, "memory", "Memory", "%",
                    84.0, 70.0, 1.5, 80.0, 2.0, 5.5,
                    48, 5, MetricDetector.Condition.FORECAST,
                    "Memory is 84.0% versus a 70.0% baseline. At the recent rate, usage may reach 95% within ten minutes.");
            when(metrics.projectAnomalies(1L)).thenReturn(new ProjectMetrics.PredictiveSeries(true, List.of(snapshot)));

            var controller = new AnomalyMonitoringController(db, scope, metrics);
            var owner = new User();
            owner.setId(7L);

            var overview = controller.overview(1L, owner);
            assertEquals(1L, overview.projectId());
            assertTrue(overview.telemetryAvailable());
            assertEquals(1, overview.signals().size());
            assertEquals(5.5, overview.signals().get(0).etaToSaturationMinutes());
            assertEquals(1, overview.activeSignals().size());
            assertEquals(11L, overview.activeSignals().get(0).incidentId());
            assertEquals("forecast", overview.activeSignals().get(0).condition());

            var outsider = new User();
            outsider.setId(99L);
            doThrow(new AccessDeniedException("Forbidden")).when(scope).require(1L, outsider);
            assertThrows(AccessDeniedException.class, () -> controller.overview(1L, outsider));
        } finally {
            database.shutdown();
        }
    }
}
