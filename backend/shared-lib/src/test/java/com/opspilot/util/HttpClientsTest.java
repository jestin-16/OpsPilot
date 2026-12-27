package com.opspilot.util;

import org.junit.jupiter.api.Test;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestTemplate;

import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class HttpClientsTest {

    @Test
    void boundedRestTemplateTimesOutAgainstStalledEndpoint() throws Exception {
        ExecutorService serverPool = Executors.newSingleThreadExecutor();
        CountDownLatch release = new CountDownLatch(1);
        try (ServerSocket server = new ServerSocket(0, 1, InetAddress.getLoopbackAddress())) {
            serverPool.submit(() -> {
                try (Socket client = server.accept()) {
                    release.await();
                } catch (Exception ignored) {
                }
            });
            RestTemplate rt = HttpClients.boundedRestTemplate(500, 250);
            long startMs = System.currentTimeMillis();
            assertThrows(ResourceAccessException.class,
                    () -> rt.getForEntity("http://127.0.0.1:" + server.getLocalPort() + "/hang", String.class));
            long elapsedMs = System.currentTimeMillis() - startMs;
            assertTrue(elapsedMs < 3000, "Expected bounded timeout, took " + elapsedMs + "ms");
        } finally {
            release.countDown();
            serverPool.shutdownNow();
        }
    }
}
