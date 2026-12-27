package com.opspilot.logwatcher.service;

import com.opspilot.logwatcher.model.ParsedLogLine;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentLinkedQueue;

/**
 * Manages bounded in-memory ring buffers per pod and container.
 * Enforces both per-pod line caps and a total pod-buffer cap so noisy or churned pods
 * cannot exhaust system memory.
 */
@Service
public class PodLogBufferManager {

    static final int DEFAULT_MAX_PODS = 500;

    private final int maxLinesPerPod;
    private final int maxPods;
    // Map key: "namespace/pod" -> LogRingBuffer
    private final Map<String, LogRingBuffer> podBuffers = new ConcurrentHashMap<>();
    private final ConcurrentLinkedQueue<String> insertionOrder = new ConcurrentLinkedQueue<>();

    public PodLogBufferManager(int maxLinesPerPod) {
        this(maxLinesPerPod, DEFAULT_MAX_PODS);
    }

    @Autowired
    public PodLogBufferManager(
            @Value("${log-watcher.buffer-max-lines:5000}") int maxLinesPerPod,
            @Value("${log-watcher.buffer-max-pods:500}") int maxPods) {
        this.maxLinesPerPod = maxLinesPerPod;
        this.maxPods = Math.max(1, maxPods);
    }

    private String getBufferKey(String namespace, String pod) {
        return namespace + "/" + pod;
    }

    public LogRingBuffer getOrCreateBuffer(String namespace, String pod) {
        String key = getBufferKey(namespace, pod);
        LogRingBuffer existing = podBuffers.get(key);
        if (existing != null) {
            return existing;
        }
        synchronized (this) {
            existing = podBuffers.get(key);
            if (existing != null) {
                return existing;
            }
            while (podBuffers.size() >= maxPods) {
                String oldest = insertionOrder.poll();
                if (oldest == null) break;
                podBuffers.remove(oldest);
            }
            LogRingBuffer created = new LogRingBuffer(maxLinesPerPod);
            podBuffers.put(key, created);
            insertionOrder.offer(key);
            return created;
        }
    }

    public void appendLog(String namespace, String pod, ParsedLogLine logLine) {
        getOrCreateBuffer(namespace, pod).append(logLine);
    }

    public List<ParsedLogLine> getLogs(String namespace, String pod, String container, String level, Instant since, int tail) {
        LogRingBuffer buffer = podBuffers.get(getBufferKey(namespace, pod));
        if (buffer == null) {
            return List.of();
        }
        return buffer.getFilteredLines(container, level, since, tail);
    }

    public long getErrorCount(String namespace, String pod, Instant since) {
        LogRingBuffer buffer = podBuffers.get(getBufferKey(namespace, pod));
        if (buffer == null) {
            return 0;
        }
        return buffer.countErrorsSince(since);
    }

    public int getBufferSize(String namespace, String pod) {
        LogRingBuffer buffer = podBuffers.get(getBufferKey(namespace, pod));
        return buffer != null ? buffer.size() : 0;
    }

    public void removePod(String namespace, String pod) {
        String key = getBufferKey(namespace, pod);
        podBuffers.remove(key);
        insertionOrder.remove(key);
    }

    public int getMaxLinesPerPod() {
        return maxLinesPerPod;
    }

    public Map<String, LogRingBuffer> getAllBuffers() {
        return podBuffers;
    }

    public synchronized void clearAll() {
        podBuffers.clear();
        insertionOrder.clear();
    }
}
