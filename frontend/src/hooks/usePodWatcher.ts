import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../context/AuthContext';
import { api } from '../services/api';

export function usePodWatcher(interval: number | false) {
  const { user } = useAuth();
  const options = { refetchInterval: interval, retry: false, gcTime: 0 };
  const pods = useQuery({
    ...options, queryKey: ['watcher-pods', user?.id], queryFn: api.getWatcherPods,
  });
  const status = useQuery({
    ...options, queryKey: ['watcher-status', user?.id], queryFn: api.getWatcherStatus,
  });
  return { pods, status };
}
