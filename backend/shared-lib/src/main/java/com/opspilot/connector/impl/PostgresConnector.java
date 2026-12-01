package com.opspilot.connector.impl;

import com.opspilot.connector.ConnectionResult;
import com.opspilot.connector.ConnectorConfig;
import com.opspilot.connector.IntegrationConnector;
import com.opspilot.connector.LogEntry;
import com.opspilot.connector.LogFilters;
import com.opspilot.enums.ProviderType;
import org.springframework.stereotype.Component;
import reactor.core.publisher.Flux;

import java.net.InetAddress;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Properties;
import java.util.Set;

/**
 * Read-only diagnostic connector for PostgreSQL instances: health checks, connection pool stats, and active query telemetry.
 */
@Component
public class PostgresConnector implements IntegrationConnector {

    private static final Set<String> SSL_MODES = Set.of("disable", "allow", "prefer", "require", "verify-ca", "verify-full");

    @Override
    public ProviderType type() {
        return ProviderType.POSTGRESQL;
    }

    private record DbTarget(String jdbcUrl, String username, String password, String database, String host) {}

    private DbTarget requireTarget(ConnectorConfig config) {
        String host = config.setting("host");
        if (host == null || host.isBlank()) {
            throw new IllegalStateException("PostgreSQL host is required");
        }
        host = host.trim();
        validateHost(host);
        int port = parsePort(config.setting("port", "5432"), 5432);
        String database = config.setting("database");
        if (database == null || database.isBlank()) {
            throw new IllegalStateException("PostgreSQL database name is required");
        }
        String username = config.secret("username");
        if (username == null || username.isBlank()) {
            username = config.setting("username");
        }
        if (username == null || username.isBlank()) {
            throw new IllegalStateException("PostgreSQL username is required");
        }
        String password = config.secret("password");
        String sslMode = config.setting("sslMode", "require").trim().toLowerCase();
        if (!SSL_MODES.contains(sslMode)) {
            throw new IllegalStateException("Unsupported PostgreSQL sslMode: " + sslMode);
        }
        String url = String.format("jdbc:postgresql://%s:%d/%s?sslmode=%s&connectTimeout=3&socketTimeout=3",
                host, port, database.trim(), sslMode);
        return new DbTarget(url, username.trim(), password != null ? password : "", database.trim(), host);
    }

    private static void validateHost(String host) {
        if (host.matches(".*\\s.*") || host.contains("/") || host.contains("?")) {
            throw new IllegalStateException("Invalid PostgreSQL host");
        }
        try {
            for (InetAddress a : InetAddress.getAllByName(host)) {
                if (a.isLinkLocalAddress()) {
                    throw new IllegalStateException("Link-local database hosts are not allowed");
                }
            }
        } catch (java.net.UnknownHostException ignored) {
            // Unresolvable host fails cleanly during connect
        }
    }

    private static int parsePort(String raw, int fallback) {
        if (raw == null || raw.isBlank()) return fallback;
        try {
            int p = Integer.parseInt(raw.trim());
            if (p < 1 || p > 65535) throw new IllegalStateException("Port must be between 1 and 65535");
            return p;
        } catch (NumberFormatException e) {
            throw new IllegalStateException("Port must be a whole number between 1 and 65535");
        }
    }

    private Connection open(DbTarget t) throws Exception {
        DriverManager.setLoginTimeout(3);
        Properties props = new Properties();
        props.setProperty("user", t.username());
        props.setProperty("password", t.password());
        props.setProperty("readOnly", "true");
        Connection conn = DriverManager.getConnection(t.jdbcUrl(), props);
        conn.setReadOnly(true);
        return conn;
    }

    @Override
    public ConnectionResult testConnection(ConnectorConfig config) {
        try {
            DbTarget target = requireTarget(config);
            try (Connection conn = open(target);
                 PreparedStatement ps = conn.prepareStatement("SELECT 1");
                 ResultSet rs = ps.executeQuery()) {
                rs.next();
                return ConnectionResult.success("PostgreSQL reachable at " + target.host() + "/" + target.database());
            }
        } catch (Exception e) {
            return ConnectionResult.failure(e.getMessage() != null ? e.getMessage() : "Could not connect to PostgreSQL");
        }
    }

    @Override
    public Flux<LogEntry> streamLogs(ConnectorConfig config, LogFilters filters) {
        try {
            requireTarget(config);
        } catch (Exception e) {
            return Flux.error(new IllegalStateException(e.getMessage()));
        }
        return Flux.empty();
    }

    @Override
    public List<LogEntry> fetchHistory(ConnectorConfig config, LogFilters filters, int page) {
        DbTarget target = requireTarget(config);
        List<LogEntry> entries = new ArrayList<>();
        String sql = "SELECT pid, usename, state, COALESCE(wait_event_type, 'none') AS wait_type, "
                + "GREATEST(0, COALESCE(EXTRACT(EPOCH FROM (now() - query_start))::int, 0)) AS age_sec "
                + "FROM pg_stat_activity WHERE datname = current_database() AND state <> 'idle' "
                + "ORDER BY query_start ASC NULLS LAST LIMIT 20";
        try (Connection conn = open(target);
             PreparedStatement ps = conn.prepareStatement(sql);
             ResultSet rs = ps.executeQuery()) {
            while (rs.next()) {
                int pid = rs.getInt("pid");
                String state = rs.getString("state");
                String waitType = rs.getString("wait_type");
                int age = rs.getInt("age_sec");
                String level = age >= 10 || !"none".equals(waitType) ? "WARN" : "INFO";
                String msg = String.format("Session PID %d (%s): duration %ds, wait=%s", pid, state, age, waitType);
                LogEntry entry = LogEntry.of(ProviderType.POSTGRESQL, level, msg, Instant.now(),
                        Map.of("service", target.database(), "state", state != null ? state : "active"));
                if (filters == null || filters.matches(entry)) {
                    entries.add(entry);
                }
            }
        } catch (Exception e) {
            throw new IllegalStateException(e.getMessage() != null ? e.getMessage() : "Could not inspect PostgreSQL activity");
        }
        return entries;
    }

    @Override
    public List<Map<String, Object>> discoverResources(ConnectorConfig config, String kind) {
        DbTarget target = requireTarget(config);
        List<Map<String, Object>> out = new ArrayList<>();
        try (Connection conn = open(target)) {
            try (PreparedStatement ps = conn.prepareStatement(
                    "SELECT COALESCE(state, 'unknown') AS state, count(*) AS cnt FROM pg_stat_activity WHERE datname = current_database() GROUP BY state");
                 ResultSet rs = ps.executeQuery()) {
                while (rs.next()) {
                    String state = rs.getString("state");
                    out.add(Map.of(
                            "id", "pg-state-" + state,
                            "name", "Connections (" + state + "): " + rs.getLong("cnt"),
                            "type", "CONNECTIONS"
                    ));
                }
            }
            try (PreparedStatement ps = conn.prepareStatement("SELECT pg_size_pretty(pg_database_size(current_database()))");
                 ResultSet rs = ps.executeQuery()) {
                if (rs.next()) {
                    out.add(Map.of("id", "pg-size", "name", "Database size: " + rs.getString(1), "type", "STORAGE"));
                }
            }
        } catch (Exception ignored) {
            return List.of();
        }
        return out;
    }
}
