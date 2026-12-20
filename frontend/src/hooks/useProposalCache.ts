import { useState, useCallback, useEffect, useRef } from 'react';

interface CacheEntry<T> {
  data: T;
  timestamp: number;
  ttl?: number; // Time to live in milliseconds
}

interface ProposalCache {
  [key: string]: CacheEntry<unknown>;
}

const DEFAULT_CACHE_TTL = 5 * 60 * 1000; // 5 minutes

const useMountedCheck = () => {
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  return useCallback(() => mounted.current, []);
};

/**
 * useProposalCache provides client-side caching for proposal data
 * to reduce API calls and improve performance
 */
export const useProposalCache = <T,>(cacheName: string = 'proposals', ttl = DEFAULT_CACHE_TTL) => {
  const isMounted = useMountedCheck();
  const [cache, setCache] = useState<ProposalCache>(() => {
    if (typeof window === 'undefined') return {};
    try {
      const cached = sessionStorage.getItem(`proposal_cache_${cacheName}`);
      return cached ? JSON.parse(cached) : {};
    } catch (e) {
      console.warn('Failed to read cache:', e);
      return {};
    }
  });

  // Save cache to sessionStorage when it changes
  useEffect(() => {
    if (!isMounted()) return;
    if (typeof window === 'undefined') return;
    try {
      sessionStorage.setItem(`proposal_cache_${cacheName}`, JSON.stringify(cache));
    } catch (e) {
      console.warn('Failed to save cache:', e);
    }
  }, [cache, cacheName, isMounted]);

  const get = useCallback(
    (key: string): T | null => {
      const entry = cache[key] as CacheEntry<T> | undefined;
      if (!entry) return null;

      // Check if entry has expired
      if (entry.ttl !== undefined) {
        const age = Date.now() - entry.timestamp;
        if (age >= entry.ttl) {
          if (isMounted()) {
            setCache((prev) => {
              const updated = { ...prev };
              delete updated[key];
              return updated;
            });
          }
          return null;
        }
      }

      return entry.data;
    },
    [cache, isMounted]
  );

  const set = useCallback((key: string, data: T, customTtl?: number) => {
    if (!isMounted()) return;
    setCache((prev) => ({
      ...prev,
      [key]: {
        data,
        timestamp: Date.now(),
        ttl: customTtl ?? ttl,
      },
    }));
  }, [isMounted, ttl]);

  const clear = useCallback((key?: string) => {
    if (!isMounted()) return;
    if (key) {
      setCache((prev) => {
        const updated = { ...prev };
        delete updated[key];
        return updated;
      });
    } else {
      setCache({});
    }
  }, [isMounted]);

  const has = useCallback((key: string): boolean => {
    return get(key) !== null;
  }, [get]);

  return { get, set, clear, has };
};

/**
 * Progressive loading helper for loading initial batch of items
 * and then progressively loading more
 */
export const useProgressiveLoading = <T,>(items: T[], pageSize: number = 20) => {
  const isMounted = useMountedCheck();
  const [displayCount, setDisplayCount] = useState(pageSize);

  const displayedItems = items.slice(0, displayCount);
  const hasMore = displayCount < items.length;

  const loadMore = useCallback(() => {
    if (!isMounted()) return;
    setDisplayCount((prev) => Math.min(prev + pageSize, items.length));
  }, [isMounted, items.length, pageSize]);

  const reset = useCallback(() => {
    if (!isMounted()) return;
    setDisplayCount(pageSize);
  }, [isMounted, pageSize]);

  return { displayedItems, hasMore, loadMore, reset };
};

/**
 * Batch loading helper for fetching data in batches
 */
export const useBatchLoading = <T,>(
  items: T[],
  batchSize: number = 50,
  onBatchLoad?: (items: T[], batchIndex: number) => void
) => {
  const isMounted = useMountedCheck();
  const [loadedBatches, setLoadedBatches] = useState<Set<number>>(new Set([0]));

  const totalBatches = Math.ceil(items.length / batchSize);

  const loadBatch = useCallback(
    (batchIndex: number) => {
      if (!isMounted()) return;
      if (
        batchIndex !== loadedBatches.size ||
        batchIndex >= totalBatches ||
        loadedBatches.has(batchIndex)
      ) {
        return;
      }

      const start = batchIndex * batchSize;
      const end = Math.min(start + batchSize, items.length);
      const batchItems = items.slice(start, end);

      onBatchLoad?.(batchItems, batchIndex);

      setLoadedBatches((prev) => new Set(prev).add(batchIndex));
    },
    [batchSize, items, loadedBatches, totalBatches, onBatchLoad, isMounted]
  );

  return { loadedBatches, totalBatches, loadBatch };
};
