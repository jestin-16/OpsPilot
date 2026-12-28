package com.opspilot.dto;

import java.util.List;

/**
 * Keyset-paginated notification feed response.
 */
public class NotificationFeedResponse {

    private List<NotificationItemDto> items;
    private String nextCursor;
    private boolean hasMore;

    public NotificationFeedResponse() {
    }

    public NotificationFeedResponse(List<NotificationItemDto> items, String nextCursor, boolean hasMore) {
        this.items = items;
        this.nextCursor = nextCursor;
        this.hasMore = hasMore;
    }

    public List<NotificationItemDto> getItems() { return items; }
    public String getNextCursor() { return nextCursor; }
    public boolean isHasMore() { return hasMore; }
}
