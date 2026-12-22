import { useCallback, useEffect, useRef } from 'react';

/** Each call marks older requests stale and returns a guard for the new request. */
export function useLatestRequest() {
  const version = useRef(0);
  const start = useCallback(() => {
    const current = ++version.current;
    return () => current === version.current;
  }, []);
  useEffect(() => () => { start(); }, [start]);
  return start;
}
