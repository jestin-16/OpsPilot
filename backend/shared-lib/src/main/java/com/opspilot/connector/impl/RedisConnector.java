package com.opspilot.connector.impl;

import com.opspilot.connector.ConnectionResult;
import com.opspilot.connector.ConnectorConfig;
import com.opspilot.connector.IntegrationConnector;
import com.opspilot.connector.LogEntry;
import com.opspilot.connector.LogFilters;
import com.opspilot.enums.ProviderType;
import org.springframework.stereotype.Component;
import reactor.core.publisher.Flux;

import javax.net.ssl.SSLSocketFactory;
import java.io.BufferedInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * Read-only diagnostic connector for Redis instances using lightweight RESP2 over TCP/TLS.
 */
@Component
public class RedisConnector implements IntegrationConnector {

    @Override
    public ProviderType type() {
        return ProviderType.REDIS;
    }

    private record Target(String host, int port, String password, boolean tls) {}

    private Target requireTarget(ConnectorConfig config) {
        String host = config.setting("host");
        if (host == null || host.isBlank()) {
            throw new IllegalStateException("Redis host is required");
        }
        host = host.trim();
        if (host.matches(".*\\s.*") || host.contains("/") || host.contains("?")) {
            throw new IllegalStateException("Invalid Redis host");
        }
        try {
            for (InetAddress a : InetAddress.getAllByName(host)) {
                if (a.isLinkLocalAddress()) {
                    throw new IllegalStateException("Link-local Redis hosts are not allowed");
                }
            }
        } catch (java.net.UnknownHostException ignored) {
            // Fails cleanly during socket connect
        }
        int port = parsePort(config.setting("port", "6379"));
        String password = config.secret("password");
        boolean tls = "true".equalsIgnoreCase(config.setting("tls"));
        return new Target(host, port, password, tls);
    }

    private static int parsePort(String raw) {
        if (raw == null || raw.isBlank()) return 6379;
        try {
            int p = Integer.parseInt(raw.trim());
            if (p < 1 || p > 65535) throw new IllegalStateException("Port must be between 1 and 65535");
            return p;
        } catch (NumberFormatException e) {
            throw new IllegalStateException("Port must be a whole number between 1 and 65535");
        }
    }

    private Socket connect(Target target) throws IOException {
        Socket socket = target.tls()
                ? SSLSocketFactory.getDefault().createSocket()
                : new Socket();
        socket.connect(new InetSocketAddress(target.host(), target.port()), 3000);
        socket.setSoTimeout(3000);
        if (target.password() != null && !target.password().isBlank()) {
            String resp = sendSimpleCommand(socket, "AUTH", target.password());
            if (!resp.startsWith("+OK")) {
                socket.close();
                throw new IOException("Redis authentication failed");
            }
        }
        return socket;
    }

    private static String sendSimpleCommand(Socket socket, String... args) throws IOException {
        StringBuilder sb = new StringBuilder();
        sb.append('*').append(args.length).append("\r\n");
        for (String arg : args) {
            byte[] b = arg.getBytes(StandardCharsets.UTF_8);
            sb.append('$').append(b.length).append("\r\n").append(arg).append("\r\n");
        }
        OutputStream out = socket.getOutputStream();
        out.write(sb.toString().getBytes(StandardCharsets.UTF_8));
        out.flush();
        return readRespLine(new BufferedInputStream(socket.getInputStream()));
    }

    private static String sendBulkCommand(Socket socket, String... args) throws IOException {
        StringBuilder sb = new StringBuilder();
        sb.append('*').append(args.length).append("\r\n");
        for (String arg : args) {
            byte[] b = arg.getBytes(StandardCharsets.UTF_8);
            sb.append('$').append(b.length).append("\r\n").append(arg).append("\r\n");
        }
        OutputStream out = socket.getOutputStream();
        out.write(sb.toString().getBytes(StandardCharsets.UTF_8));
        out.flush();
        BufferedInputStream in = new BufferedInputStream(socket.getInputStream());
        String header = readRespLine(in);
        if (header.startsWith("$")) {
            int len = Integer.parseInt(header.substring(1).trim());
            if (len < 0) return "";
            byte[] data = in.readNBytes(len);
            in.readNBytes(2); // trailing CRLF
            return new String(data, StandardCharsets.UTF_8);
        }
        return header;
    }

    private static String readRespLine(InputStream in) throws IOException {
        StringBuilder line = new StringBuilder();
        int prev = -1;
        int c;
        while ((c = in.read()) != -1) {
            if (c == '\n' && prev == '\r') {
                line.setLength(Math.max(0, line.length() - 1));
                break;
            }
            line.append((char) c);
            prev = c;
        }
        return line.toString();
    }

    @Override
    public ConnectionResult testConnection(ConnectorConfig config) {
        try {
            Target target = requireTarget(config);
            try (Socket socket = connect(target)) {
                String pong = sendSimpleCommand(socket, "PING");
                if (pong.startsWith("+PONG")) {
                    return ConnectionResult.success("Redis reachable at " + target.host() + ":" + target.port());
                }
                return ConnectionResult.failure("Unexpected Redis response: " + pong);
            }
        } catch (Exception e) {
            return ConnectionResult.failure(e.getMessage() != null ? e.getMessage() : "Could not connect to Redis");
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
        Target target = requireTarget(config);
        try (Socket socket = connect(target)) {
            String info = sendBulkCommand(socket, "INFO", "memory");
            List<LogEntry> entries = new ArrayList<>();
            for (String line : info.split("\r?\n")) {
                if (line.startsWith("used_memory_human:") || line.startsWith("maxmemory_human:")) {
                    LogEntry entry = LogEntry.of(ProviderType.REDIS, "INFO", "Redis " + line, Instant.now(),
                            Map.of("service", target.host() + ":" + target.port()));
                    if (filters == null || filters.matches(entry)) {
                        entries.add(entry);
                    }
                }
            }
            return entries;
        } catch (Exception e) {
            throw new IllegalStateException(e.getMessage() != null ? e.getMessage() : "Could not inspect Redis telemetry");
        }
    }

    @Override
    public List<Map<String, Object>> discoverResources(ConnectorConfig config, String kind) {
        Target target = requireTarget(config);
        List<Map<String, Object>> out = new ArrayList<>();
        try (Socket socket = connect(target)) {
            String info = sendBulkCommand(socket, "INFO");
            for (String line : info.split("\r?\n")) {
                if (line.startsWith("redis_version:") || line.startsWith("connected_clients:")
                        || line.startsWith("used_memory_human:") || line.startsWith("uptime_in_seconds:")) {
                    String[] kv = line.split(":", 2);
                    if (kv.length == 2) {
                        out.add(Map.of("id", kv[0], "name", kv[0] + ": " + kv[1], "type", "METRIC"));
                    }
                }
            }
        } catch (Exception ignored) {
            return List.of();
        }
        return out;
    }
}
