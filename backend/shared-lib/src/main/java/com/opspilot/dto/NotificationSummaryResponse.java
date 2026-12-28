package com.opspilot.dto;

import java.util.Map;

/**
 * Lightweight full-scope notification summary for sidebar badges, AI banners, and tab counts.
 */
public class NotificationSummaryResponse {

    private long totalCount;
    private long unreadCount;
    private long unreadAiCount;
    private NotificationItemDto latestUnreadAiAlert;
    private Map<String, Long> toolCounts;

    public NotificationSummaryResponse() {
    }

    public NotificationSummaryResponse(
            long totalCount,
            long unreadCount,
            long unreadAiCount,
            NotificationItemDto latestUnreadAiAlert,
            Map<String, Long> toolCounts) {
        this.totalCount = totalCount;
        this.unreadCount = unreadCount;
        this.unreadAiCount = unreadAiCount;
        this.latestUnreadAiAlert = latestUnreadAiAlert;
        this.toolCounts = toolCounts;
    }

    public long getTotalCount() { return totalCount; }
    public long getUnreadCount() { return unreadCount; }
    public long getUnreadAiCount() { return unreadAiCount; }
    public NotificationItemDto getLatestUnreadAiAlert() { return latestUnreadAiAlert; }
    public Map<String, Long> getToolCounts() { return toolCounts; }
}
