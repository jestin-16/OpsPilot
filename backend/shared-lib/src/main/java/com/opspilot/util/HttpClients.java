package com.opspilot.util;

import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.web.client.RestTemplate;

/**
 * Factory for outbound {@link RestTemplate} instances with bounded connect and read timeouts,
 * preventing unresponsive third-party endpoints from stalling request or scheduler threads.
 */
public final class HttpClients {

    public static final int DEFAULT_CONNECT_TIMEOUT_MS = 5_000;
    public static final int DEFAULT_READ_TIMEOUT_MS = 10_000;

    private HttpClients() {
    }

    public static RestTemplate boundedRestTemplate() {
        return boundedRestTemplate(DEFAULT_CONNECT_TIMEOUT_MS, DEFAULT_READ_TIMEOUT_MS);
    }

    public static RestTemplate boundedRestTemplate(int connectTimeoutMs, int readTimeoutMs) {
        SimpleClientHttpRequestFactory factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(Math.max(100, connectTimeoutMs));
        factory.setReadTimeout(Math.max(100, readTimeoutMs));
        return new RestTemplate(factory);
    }
}
