package com.opspilot.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.opspilot.controller.ReliabilityController;
import com.opspilot.entity.User;
import com.opspilot.exception.ResourceNotFoundException;
import com.opspilot.security.ProjectScope;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseBuilder;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseType;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import java.math.BigDecimal;
import java.util.UUID;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class ReliabilityTest {
    @Test
    void weightsByRequestVolumeAndRejectsIncompleteWindows() {
        var rows = new ObjectMapper().createArrayNode();
        long end = 168*3600L;
        for (String signal : new String[]{"total","ok","failed","cpu"}) {
            var row = rows.addObject();
            row.putObject("metric").put("signal",signal);
            var values = row.putArray("values");
            for (int i=0; i<168; i++) {
                int value = switch(signal) {
                    case "cpu" -> 12;
                    case "total" -> i==0 ? 230 : 10;
                    case "failed" -> i==0 ? 23 : 0;
                    default -> i==0 ? 207 : 10;
                };
                values.addArray().add(end-3600L*i).add(value);
            }
        }
        var stats = ProjectMetrics.summarizeWeek(rows,end);
        assertEquals(90, stats.success().get("1h"),0.001);
        assertEquals(95, stats.success().get("24h"),0.001);
        assertEquals(168,stats.observedHours());
        assertTrue(stats.capacity().get(0).contains("downsizing"));
        assertTrue(stats.capacity().get(1).contains("insufficient"));
        rows.remove(1);
        assertTrue(ProjectMetrics.summarizeWeek(rows,end).success().isEmpty());
    }

    @Test
    void savesOnlyTargetsForTheAuthorizedProjectSource() {
        var database = new EmbeddedDatabaseBuilder().generateUniqueName(true).setType(EmbeddedDatabaseType.H2).build();
        try {
            var db = new JdbcTemplate(database);
            db.execute("create table docker_log_sources(id uuid primary key,project_id bigint,name varchar,environment varchar)");
            new ResourceDatabasePopulator(new ClassPathResource("db/migration/V26__source_reliability_target.sql")).execute(database);
            UUID id = UUID.randomUUID();
            db.update("insert into docker_log_sources(id,project_id,name,environment) values(?,1,'api','QA')",id);
            var scope = mock(ProjectScope.class);
            var api = new ReliabilityController(db,scope,mock(ProjectMetrics.class));
            var user = new User();
            var target = new ReliabilityController.Target(new BigDecimal("99.950"));
            assertThrows(ResourceNotFoundException.class, () -> api.configure(2,id,target,user));
            assertThrows(IllegalArgumentException.class, () -> api.configure(1,id,new ReliabilityController.Target(BigDecimal.valueOf(100)),user));
            api.configure(1,id,target,user);
            assertEquals(target.target(),api.sources(1,user).get(0).target());
            verify(scope,times(3)).require(1L,user);
        } finally {
            database.shutdown();
        }
    }
}
