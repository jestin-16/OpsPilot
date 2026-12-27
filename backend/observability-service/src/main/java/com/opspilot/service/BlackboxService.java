package com.opspilot.service;

import com.opspilot.entity.NotificationEntity;
import com.opspilot.security.credential.CredentialMasker;
import com.opspilot.util.PublicUrls;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestTemplate;
import org.springframework.http.*;

import java.net.InetAddress;
import java.net.URI;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import org.xbill.DNS.Lookup;
import org.xbill.DNS.Type;
import org.xbill.DNS.Record;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;

/**
 * Aggregates real data from:
 *   1. Prometheus Blackbox Exporter (latency, TLS, SSL, cipher, redirects, HTTP version, etc.)
 *   2. ip-api.com free GeoIP API  (country, city, ISP, ASN — no key required)
 *   3. Direct HTTP header inspection (server type, CDN, security headers)
 *   4. Java DNS resolution          (IP addresses, IPv6 support)
 *   4. Java DNS resolution          (IP addresses, IPv6 support)
 */
@Service
public class BlackboxService {

    private static final Logger log = LoggerFactory.getLogger(BlackboxService.class);

    private final RestTemplate restTemplate;

    private RestTemplate blackboxRestTemplate;
    private final RestTemplate externalRestTemplate;
    private static final int PRUNE_THRESHOLD = 128;
    private static final int MAX_COOLDOWN_ENTRIES = 2_000;
    private final Map<String, Instant> lastFailureNoticeAt = new ConcurrentHashMap<>();
    private Clock clock = Clock.systemUTC();

    @Value("${opspilot.blackbox.alert-cooldown-minutes:15}")
    private long alertCooldownMinutes = 15L;

    @Autowired(required = false)
    private ErrorNotificationAiService errorNotificationAiService;

    private boolean runAuxEnrichment = true;

    public BlackboxService() {
        this.restTemplate = com.opspilot.util.HttpClients.boundedRestTemplate(6000, 6000);
        org.springframework.http.client.SimpleClientHttpRequestFactory bbFactory = new org.springframework.http.client.SimpleClientHttpRequestFactory();
        bbFactory.setConnectTimeout(6000);
        bbFactory.setReadTimeout(6000);
        this.blackboxRestTemplate = new RestTemplate(bbFactory);

        org.springframework.http.client.SimpleClientHttpRequestFactory extFactory = new org.springframework.http.client.SimpleClientHttpRequestFactory();
        extFactory.setConnectTimeout(3000);
        extFactory.setReadTimeout(3000);
        this.externalRestTemplate = new RestTemplate(extFactory);
    }

    void setBlackboxRestTemplate(RestTemplate blackboxRestTemplate) {
        this.blackboxRestTemplate = blackboxRestTemplate;
    }

    void setErrorNotificationAiService(ErrorNotificationAiService errorNotificationAiService) {
        this.errorNotificationAiService = errorNotificationAiService;
    }

    void setClock(Clock clock) {
        this.clock = clock;
    }

    void setAlertCooldownMinutes(long alertCooldownMinutes) {
        this.alertCooldownMinutes = alertCooldownMinutes;
    }

    void setRunAuxEnrichment(boolean runAuxEnrichment) {
        this.runAuxEnrichment = runAuxEnrichment;
    }
    private static final String GEOIP_URL    = "http://ip-api.com/json/";

    @Value("${app.blackbox.url:http://blackbox:9115/probe}")
    private String blackboxUrl;

    @Autowired
    private BrowserProbeService browserProbeService;


    // ── Public API ─────────────────────────────────────────────────────────────

    @SuppressWarnings("unchecked")
    public Map<String, Object> probeUrl(String url) {
        return probeUrl(url, null, null);
    }

    @SuppressWarnings("unchecked")
    public Map<String, Object> probeUrl(String url, Long projectId, String projectName) {
        // Public internet targets only: this endpoint fetches whatever URL it is given.
        PublicUrls.requirePublic(url);
        Map<String, Object> result = new LinkedHashMap<>();

        // 1. Blackbox Exporter — raw Prometheus text
        String prometheusText = fetchBlackbox(url);
        if (prometheusText != null && !prometheusText.isBlank()) {
            parseBlackboxMetrics(prometheusText, result);
        } else {
            result.put("success",     0.0);
            result.put("probeSuccess", 0.0);
            result.put("httpStatus",  0.0);
            result.put("duration",    0.0);
            result.put("statusLabel", "UNREACHABLE");
            result.put("measurementsAvailable", true);
            maybeNotifyProbeFailure(projectId, projectName, url, result);
            return result;
        }

        maybeNotifyProbeFailure(projectId, projectName, url, result);

        if (!runAuxEnrichment) {
            return result;
        }

        String hostname = extractHostname(url);
        List<String> ips = resolveIps(hostname);
        result.put("resolvedIps",  ips);
        result.put("ipv6Supported", ips.stream().anyMatch(ip -> ip.contains(":")));

        // Start all async tasks
        CompletableFuture<Map<String, Object>> geoFuture = CompletableFuture.supplyAsync(() -> 
            ips.isEmpty() ? new HashMap<>() : geoLookup(ips.get(0))
        );

        CompletableFuture<Map<String, Object>> headersFuture = CompletableFuture.supplyAsync(() -> 
            inspectHeaders(url)
        );

        CompletableFuture<Map<String, Object>> browserFuture = CompletableFuture.supplyAsync(() -> 
            browserProbeService.probeWithBrowser(url)
        );

        CompletableFuture<List<String>> dnsFuture = CompletableFuture.supplyAsync(() -> 
            traceDns(hostname)
        );

        // Wait for all to complete
        CompletableFuture.allOf(geoFuture, headersFuture, browserFuture, dnsFuture).join();

        // Populate results
        try {
            if (!ips.isEmpty()) {
                result.put("geo", geoFuture.get());
            }
            result.put("headers", headersFuture.get());
            result.put("browser", browserFuture.get());
            result.put("dnsChain", dnsFuture.get());
        } catch (Exception e) {
            log.warn("Auxiliary probe enrichment failed for {}: {}", hostname, e.getMessage());
        }

        return result;
    }

    // ── Advanced Security & DNS ───────────────────────────────────────────────

    private List<String> traceDns(String hostname) {
        List<String> chain = new ArrayList<>();
        try {
            Lookup lookup = new Lookup(hostname, Type.A);
            Record[] records = lookup.run();
            if (records != null) {
                for (Record r : records) {
                    chain.add(r.toString());
                }
            }
        } catch (Exception e) {
            chain.add("DNS Lookup Failed: " + e.getMessage());
        }
        return chain;
    }

    // ── Blackbox parsing ───────────────────────────────────────────────────────

    private String fetchBlackbox(String url) {
        try {
            String encoded = URLEncoder.encode(url, StandardCharsets.UTF_8);
            String probeUrl = blackboxUrl + "?module=http_2xx&target=" + encoded;
            ResponseEntity<String> resp = blackboxRestTemplate.getForEntity(probeUrl, String.class);
            return resp.getBody();
        } catch (Exception e) {
            return null;
        }
    }

    private void parseBlackboxMetrics(String text, Map<String, Object> out) {
        boolean hasHttpStatus = hasMetric(text, "probe_http_status_code ");
        boolean hasProbeSuccess = hasMetric(text, "probe_success ");
        boolean measurementsAvailable = hasHttpStatus || hasProbeSuccess;
        out.put("measurementsAvailable", measurementsAvailable);

        if (!measurementsAvailable) {
            out.put("success", 0.0);
            out.put("probeSuccess", 0.0);
            out.put("httpStatus", 0.0);
            out.put("duration", 0.0);
            out.put("statusLabel", "UNAVAILABLE");
            return;
        }

        double httpStatus    = metric(text, "probe_http_status_code ");
        double duration      = metric(text, "probe_duration_seconds ");
        double dnsSeconds    = metric(text, "probe_dns_lookup_time_seconds ");
        double connectSec    = phaseMetric(text, "connect");
        double tlsSec        = phaseMetric(text, "tls");
        double processSec    = phaseMetric(text, "processing");
        double transferSec   = phaseMetric(text, "transfer");
        double sslExpiry     = metric(text, "probe_ssl_earliest_cert_expiry ");
        double httpVersion   = metric(text, "probe_http_version ");
        double redirects     = metric(text, "probe_http_redirects ");
        double contentLen    = metric(text, "probe_http_uncompressed_body_length ");
        double isSSL         = metric(text, "probe_http_ssl ");
        double ipProtocol    = metric(text, "probe_ip_protocol ");
        double probeSuccess  = metric(text, "probe_success ");

        // Reachable = any HTTP response arrived
        boolean reachable = httpStatus > 0;

        out.put("success",        reachable ? 1.0 : 0.0);
        out.put("probeSuccess",   probeSuccess);
        out.put("httpStatus",     httpStatus);
        out.put("duration",       duration);
        out.put("dnsSeconds",     dnsSeconds);
        out.put("connectSeconds", connectSec);
        out.put("tlsSeconds",     tlsSec);
        out.put("processSeconds", processSec);
        out.put("transferSeconds",transferSec);
        out.put("sslExpiry",      sslExpiry);
        out.put("httpVersion",    httpVersion == 2 ? "HTTP/2" : httpVersion == 1 ? "HTTP/1.1" : "HTTP/1.0");
        out.put("redirects",      (int) redirects);
        out.put("contentLength",  (long) contentLen);
        out.put("isSSL",          isSSL == 1.0);
        out.put("ipProtocol",     ipProtocol == 6 ? "IPv6" : "IPv4");

        // TLS cipher + version
        out.put("tlsCipher",  labelMetric(text, "probe_tls_cipher_info",   "cipher"));
        out.put("tlsVersion", labelMetric(text, "probe_tls_version_info",  "version"));

        // SSL chain info
        out.put("certIssuer",  labelMetric(text, "probe_ssl_last_chain_info", "issuer"));
        out.put("certSubject", labelMetric(text, "probe_ssl_last_chain_info", "subject"));
        out.put("certSANs",    labelMetric(text, "probe_ssl_last_chain_info", "subjectalternative"));
        out.put("certSHA256",  labelMetric(text, "probe_ssl_last_chain_info", "fingerprint_sha256"));

        // Human-readable status
        out.put("statusLabel", statusLabel((int) httpStatus));
    }

    // ── DNS resolution ─────────────────────────────────────────────────────────

    private List<String> resolveIps(String hostname) {
        List<String> ips = new ArrayList<>();
        try {
            InetAddress[] addresses = InetAddress.getAllByName(hostname);
            for (InetAddress addr : addresses) {
                ips.add(addr.getHostAddress());
            }
        } catch (Exception ignored) {}
        return ips;
    }

    // ── GeoIP ──────────────────────────────────────────────────────────────────

    @SuppressWarnings("unchecked")
    private Map<String, Object> geoLookup(String ip) {
        Map<String, Object> geo = new LinkedHashMap<>();
        try {
            ResponseEntity<Map> resp = restTemplate.getForEntity(GEOIP_URL + ip, Map.class);
            Map<String, Object> body = resp.getBody();
            if (body != null && "success".equals(body.get("status"))) {
                geo.put("ip",          ip);
                geo.put("country",     body.get("country"));
                geo.put("countryCode", body.get("countryCode"));
                geo.put("region",      body.get("regionName"));
                geo.put("city",        body.get("city"));
                geo.put("isp",         body.get("isp"));
                geo.put("org",         body.get("org"));
                geo.put("as",          body.get("as"));
                geo.put("lat",         body.get("lat"));
                geo.put("lon",         body.get("lon"));
                geo.put("timezone",    body.get("timezone"));
            }
        } catch (Exception e) {
            geo.put("error", e.getMessage());
        }
        return geo;
    }

    // ── HTTP header inspection ─────────────────────────────────────────────────

    private Map<String, Object> inspectHeaders(String url) {
        Map<String, Object> info = new LinkedHashMap<>();
        try {
            HttpHeaders reqHeaders = new HttpHeaders();
            reqHeaders.set("User-Agent", "OpsPilot-Monitor/1.0");
            HttpEntity<Void> entity = new HttpEntity<>(reqHeaders);

            ResponseEntity<String> resp = restTemplate.exchange(
                url, HttpMethod.HEAD, entity, String.class
            );
            HttpHeaders h = resp.getHeaders();

            info.put("server",            h.getFirst("Server"));
            info.put("poweredBy",         h.getFirst("X-Powered-By"));
            info.put("contentType",       h.getFirst("Content-Type"));
            info.put("cacheControl",      h.getFirst("Cache-Control"));
            info.put("via",               h.getFirst("Via"));
            info.put("xCache",            h.getFirst("X-Cache"));
            info.put("xCacheHit",         h.getFirst("X-Cache-Hit"));

            // Security headers
            Map<String, Object> security = new LinkedHashMap<>();
            security.put("hsts",              h.getFirst("Strict-Transport-Security"));
            security.put("csp",               h.getFirst("Content-Security-Policy") != null ? "Present" : null);
            security.put("xFrameOptions",     h.getFirst("X-Frame-Options"));
            security.put("xContentTypeOpts",  h.getFirst("X-Content-Type-Options"));
            security.put("xXSSProtection",    h.getFirst("X-XSS-Protection"));
            security.put("referrerPolicy",    h.getFirst("Referrer-Policy"));
            security.put("permissionsPolicy", h.getFirst("Permissions-Policy") != null ? "Present" : null);
            info.put("security", security);

            // CDN detection
            info.put("cdn", detectCdn(h));

            // Compute security score (0–7)
            long score = security.values().stream().filter(Objects::nonNull).count();
            info.put("securityScore",    score);
            info.put("securityMaxScore", 7L);

        } catch (Exception e) {
            // HEAD may fail; try GET with small range
            try {
                HttpHeaders reqHeaders = new HttpHeaders();
                reqHeaders.set("User-Agent",  "OpsPilot-Monitor/1.0");
                reqHeaders.set("Range",       "bytes=0-0");
                HttpEntity<Void> entity = new HttpEntity<>(reqHeaders);
                ResponseEntity<String> resp = restTemplate.exchange(url, HttpMethod.GET, entity, String.class);
                info.put("server",  resp.getHeaders().getFirst("Server"));
                info.put("cdn",     detectCdn(resp.getHeaders()));
                info.put("error",   null);
            } catch (Exception e2) {
                info.put("error", "Header inspection unavailable: " + e2.getMessage());
            }
        }
        return info;
    }

    private String detectCdn(HttpHeaders h) {
        if (h.getFirst("CF-Ray")          != null) return "Cloudflare";
        if (h.getFirst("X-Amz-Cf-Id")    != null) return "AWS CloudFront";
        if (h.getFirst("X-Azure-Ref")     != null) return "Azure CDN";
        if (h.getFirst("X-Fastly-Request-ID") != null) return "Fastly";
        if (h.getFirst("X-Akamai-Request-ID") != null) return "Akamai";
        if (h.getFirst("X-Cache")         != null) return "Generic CDN (cache hit)";
        if (h.getFirst("Via")             != null) return "Proxy / CDN";
        return "None detected";
    }

    // ── Parsing helpers ────────────────────────────────────────────────────────

    private boolean hasMetric(String text, String prefix) {
        for (String line : text.split("\n")) {
            if (line.startsWith(prefix) && !line.startsWith("#")) {
                return true;
            }
        }
        return false;
    }

    private void maybeNotifyProbeFailure(Long projectId, String projectName, String rawUrl, Map<String, Object> result) {
        if (projectId == null || errorNotificationAiService == null) {
            return;
        }
        if (!Boolean.TRUE.equals(result.get("measurementsAvailable"))) {
            return;
        }
        double httpStatus = result.get("httpStatus") instanceof Number n ? n.doubleValue() : 0.0;
        double success = result.get("success") instanceof Number n ? n.doubleValue() : 0.0;
        boolean unreachable = success == 0.0 || httpStatus == 0.0;
        boolean serverError = httpStatus >= 500.0;
        if (!unreachable && !serverError) {
            return;
        }

        String safeTarget = safeTargetIdentity(rawUrl);
        String key = projectId + "|" + safeTarget;
        Instant now = Instant.now(clock);
        Duration cooldown = Duration.ofMinutes(Math.max(1L, alertCooldownMinutes));
        if (lastFailureNoticeAt.size() >= PRUNE_THRESHOLD) {
            Instant expiryCutoff = now.minus(cooldown);
            lastFailureNoticeAt.entrySet().removeIf(entry -> !entry.getValue().isAfter(expiryCutoff));
        }
        if (lastFailureNoticeAt.size() >= MAX_COOLDOWN_ENTRIES && !lastFailureNoticeAt.containsKey(key)) {
            return;
        }
        boolean[] allowed = {false};
        lastFailureNoticeAt.compute(key, (k, previous) -> {
            if (previous == null || !previous.plus(cooldown).isAfter(now)) {
                allowed[0] = true;
                return now;
            }
            return previous;
        });
        if (!allowed[0]) {
            return;
        }

        String statusText = unreachable
                ? "UNREACHABLE"
                : "HTTP " + (int) httpStatus;
        double durationMs = result.get("duration") instanceof Number n ? n.doubleValue() * 1000.0 : 0.0;
        String message = String.format(
                "Blackbox probe failure for %s: %s (observed duration: %.0f ms).",
                safeTarget, statusText, durationMs);

        NotificationEntity notif = new NotificationEntity();
        notif.setProjectId(projectId);
        notif.setType("SYSTEM_ALERT");
        notif.setSourceType("BLACKBOX");
        notif.setTitle("Blackbox Probe Failure · " + statusText + " · " + safeTarget);
        notif.setMessage(CredentialMasker.mask(message));
        notif.setRead(false);
        try {
            errorNotificationAiService.enrichAndSaveNotification(notif, projectName, safeTarget, notif.getMessage());
        } catch (Exception e) {
            lastFailureNoticeAt.remove(key, now);
            log.warn("Failed to persist Blackbox failure notification for project {} ({})",
                    projectId, e.getClass().getSimpleName());
        }
    }

    static String safeTargetIdentity(String rawUrl) {
        if (rawUrl == null || rawUrl.isBlank()) {
            return "unknown-target";
        }
        try {
            URI uri = URI.create(rawUrl.trim());
            String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase(Locale.ROOT) : "https";
            String host = uri.getHost() != null ? uri.getHost().toLowerCase(Locale.ROOT) : "unknown-host";
            int port = uri.getPort();
            String path = uri.getRawPath();
            if (path == null || path.isBlank()) {
                path = "/";
            }
            String safe = scheme + "://" + host + (port > 0 ? ":" + port : "") + path;
            return CredentialMasker.mask(safe);
        } catch (IllegalArgumentException e) {
            String stripped = rawUrl.trim();
            int q = stripped.indexOf('?');
            if (q >= 0) stripped = stripped.substring(0, q);
            int h = stripped.indexOf('#');
            if (h >= 0) stripped = stripped.substring(0, h);
            stripped = stripped.replaceAll("://[^/@]+@", "://");
            return CredentialMasker.mask(stripped);
        }
    }

    private double metric(String text, String prefix) {
        for (String line : text.split("\n")) {
            if (line.startsWith(prefix) && !line.startsWith("#")) {
                try { return Double.parseDouble(line.substring(prefix.length()).trim()); }
                catch (NumberFormatException ignored) {}
            }
        }
        return 0.0;
    }

    private double phaseMetric(String text, String phase) {
        String prefix = "probe_http_duration_seconds{phase=\"" + phase + "\"}";
        for (String line : text.split("\n")) {
            if (line.startsWith(prefix)) {
                try { return Double.parseDouble(line.substring(prefix.length()).trim()); }
                catch (NumberFormatException ignored) {}
            }
        }
        return 0.0;
    }

    /** Extract the value of a label from a Prometheus info metric line. */
    private String labelMetric(String text, String metricName, String labelKey) {
        for (String line : text.split("\n")) {
            if (line.startsWith(metricName + "{") && !line.startsWith("#")) {
                String search = labelKey + "=\"";
                int start = line.indexOf(search);
                if (start >= 0) {
                    start += search.length();
                    int end = line.indexOf("\"", start);
                    if (end >= 0) return line.substring(start, end);
                }
            }
        }
        return null;
    }

    private String extractHostname(String url) {
        try {
            return new java.net.URL(url).getHost();
        } catch (Exception e) {
            return url;
        }
    }

    private String statusLabel(int status) {
        if (status == 0)   return "UNREACHABLE";
        if (status < 200)  return "INFORMATIONAL";
        if (status < 300)  return "OK";
        if (status < 400)  return "REDIRECT";
        if (status == 403) return "BOT BLOCKED (403)";
        if (status == 404) return "NOT FOUND (404)";
        if (status < 500)  return "CLIENT ERROR";
        return "SERVER ERROR";
    }
}
