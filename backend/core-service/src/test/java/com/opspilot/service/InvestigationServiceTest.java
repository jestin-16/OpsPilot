package com.opspilot.service;

import com.opspilot.entity.Incident;
import com.opspilot.entity.Project;
import com.opspilot.entity.User;
import com.opspilot.exception.ForbiddenException;
import com.opspilot.repository.IncidentRepository;
import com.opspilot.repository.ProjectRepository;
import com.opspilot.security.ProjectScope;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabase;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseBuilder;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseType;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;

import java.time.LocalDateTime;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class InvestigationServiceTest {
    private final EmbeddedDatabase database = new EmbeddedDatabaseBuilder().generateUniqueName(true)
            .setType(EmbeddedDatabaseType.H2).build();
    private final JdbcTemplate sql = new JdbcTemplate(database);
    private final IncidentRepository incidents = mock(IncidentRepository.class);
    private final InvestigationService service = new InvestigationService(incidents,
            new ProjectScope(mock(ProjectRepository.class)), new NamedParameterJdbcTemplate(sql), new ProjectMetrics("",false,"",""));
    private final User owner = new User();
    private final LocalDateTime end = LocalDateTime.of(2026,12,1,12,0);

    @BeforeEach
    void setup() {
        sql.execute("create table projects(id bigint primary key)");
        sql.execute("create table incidents(id integer primary key, project_id bigint)");
        sql.execute("insert into projects values(1),(2)");
        sql.execute("insert into incidents values(7,1)");
        new ResourceDatabasePopulator(new ClassPathResource("db/migration/V24__incident_investigations.sql")).execute(database);
        sql.execute("create table notifications(id bigint primary key)");
        new ResourceDatabasePopulator(new ClassPathResource("db/migration/V25__incident_links_and_queue.sql")).execute(database);
        sql.execute("create table logs(project_id bigint, timestamp timestamp, source_service varchar, log_level varchar, deployment_id bigint)");
        sql.execute("create table alerts(project_id bigint, created_at timestamp, resource varchar, event_type varchar, message varchar)");
        sql.execute("create table deployments(project_id bigint, deployed_at timestamp, id bigint, status varchar, source varchar)");
        sql.execute("create table commit_logs(project_id bigint, timestamp timestamp, commit_sha varchar)");
        sql.execute("create table pull_request_logs(project_id bigint, merged_at timestamp, pr_number integer)");
        owner.setId(1L);
        Project project = new Project();
        project.setId(1L);
        project.setOwner(owner);
        Incident incident = new Incident();
        incident.setId(7L);
        incident.setProject(project);
        incident.setAffectedService("api");
        incident.setStartedAt(end);
        when(incidents.findById(7L)).thenReturn(Optional.of(incident));
    }

    @org.junit.jupiter.api.AfterEach
    void close() { database.shutdown(); }

    @Test
    void savesScopedEvidenceAndPreservesEarlierFindings() {
        sql.update("insert into alerts values (2,?,'api','OOMKilled','private'),(1,?,'other','OOMKilled','private')",end,end);
        sql.update("insert into deployments values(1,?,12,'Failed','CI'),(1,?,13,'Failed','SIMULATED')",end.minusMinutes(30),end);
        sql.update("insert into commit_logs values(1,?,'abcdef'),(2,?,'private'),(1,?,'future')",end,end,end.plusSeconds(1));
        sql.update("insert into pull_request_logs values(1,?,23),(1,?,24)",end,end.minusMinutes(31));
        var first = service.investigate(7L,owner);
        assertTrue(first.finding().contains("Insufficient"));
        String evidence = first.evidence().toString();
        assertTrue(evidence.contains("#12") && evidence.contains("abcdef") && evidence.contains("#23"));
        assertFalse(evidence.contains("#13") || evidence.contains("private") || evidence.contains("future") || evidence.contains("#24"));
        sql.update("insert into alerts values(1,?,'api','restart','OOMKilled sensitive details')",end);
        service.investigate(7L,owner);
        var history = service.history(7L,owner);
        assertEquals(2,history.size());
        assertTrue(history.get(0).finding().contains("memory"));
        assertFalse(history.toString().contains("sensitive"));
        assertEquals(first.evidence(),history.get(1).evidence());
        sql.execute("delete from incidents");
        assertTrue(service.history(7L,owner).isEmpty());
    }

    @Test
    void blocksBothOperationsForOtherUsers() {
        User other = new User();
        other.setId(2L);
        assertThrows(ForbiddenException.class, () -> service.history(7L,other));
        assertThrows(ForbiddenException.class, () -> service.investigate(7L,other));
        assertTrue(service.history(7L,owner).isEmpty());
    }

    @Test
    void detectsSpikeOnlyForMatchingServiceAndProject() {
        sql.update("insert into deployments values(1,?,12,'Failed','CI'),(2,?,13,'Failed','CI')",end,end);
        sql.update("insert into logs values(null,?,'api','ERROR',12),(null,?,'api','ERROR',13),(2,?,'api','ERROR',12)",end,end,end);
        for (int i=0;i<4;i++) sql.update("insert into logs(project_id,timestamp,source_service,log_level) values(1,?,'api','ERROR')",end.minusMinutes(5));
        sql.update("insert into logs(project_id,timestamp,source_service,log_level) values(1,?,'other','ERROR'),(2,?,'api','ERROR'),(1,?,'api','INFO')",end,end,end);
        var report = service.investigate(7L,owner);
        assertTrue(report.finding().contains("rose sharply"));
        assertTrue(report.evidence().toString().contains("5 errors"));
    }

    @Test
    void workerClaimsOnceAndManualRefreshRemainsAvailable() {
        service.investigatePending(7L);
        assertTrue(service.history(7L,owner).isEmpty(), "do not backfill old incidents");
        sql.update("update incidents set investigation_pending=true where id=7");
        service.investigatePending(7L);
        service.investigatePending(7L);
        assertEquals(1,service.history(7L,owner).size());
        service.investigate(7L,owner);
        assertEquals(2,service.history(7L,owner).size());
    }

    @Test
    void metricHistoryKeepsZeroAndRejectsMissingValues() {
        var mapper = new com.fasterxml.jackson.databind.ObjectMapper();
        var rows = mapper.createArrayNode();
        var row = rows.addObject();
        row.putObject("metric").put("signal","cpu");
        var points = row.putArray("values");
        for (int i=0; i<=25; i++) points.addArray().add(60*i).add(i <= 20 ? "0" : "80");
        points.addArray().add(1500).add("NaN");
        assertEquals("Project CPU mean 0.0% earlier vs 80.0% in final 5 min",
                ProjectMetrics.summarize(rows,1500).get(0));
        assertTrue(ProjectMetrics.query(42).contains("project=\"42\""));
        points.removeAll();
        assertTrue(ProjectMetrics.summarize(rows,1500).get(0).contains("Insufficient"));
    }

    @Test
    void pagesAuthorizedTimelineAndFiltersBeforePaging() {
        sql.execute("alter table incidents add (started_at timestamp, created_at timestamp, affected_service varchar, affected_resources varchar, deployment_id bigint, title varchar)");
        sql.execute("alter table logs add (log_id bigint, message varchar)");
        sql.execute("alter table deployments add (environment varchar, version varchar)");
        sql.execute("alter table alerts add id bigint");
        sql.execute("alter table commit_logs add commit_log_id bigint");
        sql.execute("alter table pull_request_logs add id bigint");
        sql.execute("create table infrastructure_events(id varchar, timestamp timestamp, project_id bigint, resource_id varchar, provider varchar, event_type varchar, message varchar)");
        for (int i=0;i<51;i++) sql.update("insert into logs values(1,?,'api','ERROR',null,?,'problem')",end,i);
        sql.update("insert into logs values(2,?,'api','ERROR',null,52,'private')",end);
        sql.update("insert into deployments values(1,?,12,'Failed','CI','Production','v2')",end.minusMinutes(20));
        var projects = mock(ProjectRepository.class);
        Project current = new Project();
        current.setOwner(owner);
        when(projects.findById(1L)).thenReturn(Optional.of(current));
        var controller = new com.opspilot.controller.ProjectTimelineController(new NamedParameterJdbcTemplate(sql),
                new ProjectScope(projects));
        var first = controller.history(1,1,0,end,"api","",owner);
        var next = controller.history(1,1,1,first.asOf(),"api","",owner);
        assertEquals(50, first.entries().size());
        assertTrue(first.more());
        assertEquals(1, next.entries().size());
        assertFalse(next.more());
        assertFalse(first.entries().contains(next.entries().get(0)));
        assertEquals("Release",controller.history(1,1,0,end,"","Production",owner).entries().get(0).kind());
        assertThrows(ForbiddenException.class, () -> controller.history(1,1,0,end,"","",new User()));
    }
    @Test
    void verificationNeedsApprovalAndRecordsTheWindowCounts() {
        sql.execute("create table audit_logs(user_id bigint,action varchar,resource_type varchar,resource_id varchar,details varchar,timestamp timestamp)");
        assertThrows(IllegalArgumentException.class, () -> service.verifyRecovery(7L,owner,false));
        assertThrows(ForbiddenException.class, () -> service.verifyRecovery(7L,new User(),true));
        assertEquals(0,sql.queryForObject("select count(*) from audit_logs",Integer.class));
        assertTrue(service.verifyRecovery(7L,owner,true).finding().startsWith("Inconclusive"));
        sql.update("insert into logs(project_id,timestamp,source_service,log_level) values(1,?,'api','ERROR'),(1,?,'api','INFO')",
                LocalDateTime.now().minusMinutes(7), LocalDateTime.now().minusMinutes(1));
        assertTrue(service.verifyRecovery(7L,owner,true).finding().startsWith("No recent errors"));
        assertEquals(2,sql.queryForObject("select count(*) from audit_logs where user_id=1 and action='VERIFY_RECOVERY'",Integer.class));
    }
}
