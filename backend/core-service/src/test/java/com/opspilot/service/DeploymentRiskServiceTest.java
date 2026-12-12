package com.opspilot.service;

import com.opspilot.entity.User;
import com.opspilot.exception.ForbiddenException;
import com.opspilot.security.ProjectScope;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseBuilder;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseType;

import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class DeploymentRiskServiceTest {
    @Test
    void isolatesEnvironmentsAndDoesNotTreatMissingMetricsAsLowRisk() {
        var database = new EmbeddedDatabaseBuilder().generateUniqueName(true).setType(EmbeddedDatabaseType.H2).build();
        try {
            var db = new JdbcTemplate(database);
            db.execute("create table deployments(project_id bigint, environment varchar, source varchar, status varchar)");
            db.execute("create table alerts(project_id bigint,severity varchar,status varchar)");
            db.execute("create table resources(project_id bigint,environment varchar,status varchar)");
            db.execute("insert into deployments values(1,'QA','CI','Succeeded'), (1,'Production','CI','Failed'), (1,'QA','SIMULATED','Failed'), (2,'QA','CI','Failed'), (1,'QA','CI','In progress')");
            db.execute("insert into resources values(1,'QA','READY'),(1,'Production','STOPPED')");
            db.execute("insert into alerts values(2,'HIGH','ACTIVE'),(1,'HIGH','RESOLVED')");
            var scope = mock(ProjectScope.class);
            var metrics = mock(ProjectMetrics.class);
            var service = new DeploymentRiskService(new NamedParameterJdbcTemplate(db),scope,metrics);
            var user = new User();
            when(scope.require(2L,user)).thenThrow(new ForbiddenException("denied"));
            assertThrows(ForbiddenException.class, () -> service.assess(2,"QA",user));
            verifyNoInteractions(metrics);
            assertEquals("Incomplete",service.assess(1,"QA",user).level());
            when(metrics.current(1,"QA")).thenReturn(Map.of("cpu",12.0,"memory",50.0,"egress",0.0));
            var qa = service.assess(1,"QA",user);
            assertEquals(1,qa.completed());
            assertEquals(0,qa.failed());
            assertEquals("Low",qa.level());
            when(metrics.current(1,"QA")).thenReturn(Map.of("egress",95.0));
            assertEquals("Medium",service.assess(1,"QA",user).level());
            db.execute("insert into alerts values(1,'CRITICAL','ACTIVE')");
            assertEquals("High",service.assess(1,"QA",user).level());
            assertEquals(100,service.assess(1,"Production",user).score());
        } finally {
            database.shutdown();
        }
    }
}
