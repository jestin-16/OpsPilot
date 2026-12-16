package com.opspilot.service;

import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.reactive.function.client.ClientResponse;
import org.springframework.web.reactive.function.client.WebClient;
import reactor.core.publisher.Mono;

import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;

import static org.junit.jupiter.api.Assertions.assertEquals;

class PrometheusServiceTest {
    @Test
    void sendsScalarAndVectorExpressionsWithExactlyOneLayerOfEncoding() {
        var queries = new ArrayList<String>();
        var client = WebClient.builder().exchangeFunction(request -> {
            queries.add(URLDecoder.decode(request.url().getRawQuery(), StandardCharsets.UTF_8));
            return Mono.just(ClientResponse.create(HttpStatus.OK)
                    .header("Content-Type", "application/json")
                    .body("""
                            {"status":"success","data":{"result":[{"metric":{},"value":[1,"42"]}]}}
                            """).build());
        }).build();
        var service = new PrometheusService(client, "http://prometheus:9090/", true, "", "", Duration.ofSeconds(2));
        String expression = "avg(container_memory_usage_bytes{project=\"1\",source=\"checkout\"}) + 1";

        assertEquals(42.0, service.query(expression).orElseThrow());
        assertEquals(42.0, service.queryVector(expression).get(0).value());
        assertEquals(java.util.List.of("query=" + expression, "query=" + expression), queries);
    }
}
