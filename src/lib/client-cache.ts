/**
 * INVENTRA ERP - Fast Client-Side Multi-Tier Cache (L1 Memory + L2 SessionStorage)
 * Eliminates skeleton loading delays and network round-trips during navigation.
 * Implements an instant Stale-While-Revalidate caching pattern for authenticated portal views.
 */

interface CacheEntry<T> {
  data: T;
  timestamp: number;
}

const memoryCache = new Map<string, CacheEntry<any>>();
const inFlightRequests = new Map<string, Promise<any>>();
function getSessionStorageCache<T>(key: string): CacheEntry<T> | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(`inventra_cache_${key}`);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function setSessionStorageCache<T>(key: string, entry: CacheEntry<T>) {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.setItem(`inventra_cache_${key}`, JSON.stringify(entry));
  } catch {
    // Ignore quota or disabled storage
  }
}

function removeSessionStorageCache(prefix?: string) {
  if (typeof window === "undefined") return;
  try {
    if (!prefix) {
      const keys = Object.keys(sessionStorage).filter((k) => k.startsWith("inventra_cache_"));
      keys.forEach((k) => sessionStorage.removeItem(k));
    } else {
      const target = `inventra_cache_${prefix}`;
      const keys = Object.keys(sessionStorage).filter((k) => k.startsWith(target));
      keys.forEach((k) => sessionStorage.removeItem(k));
    }
  } catch {
    // Ignore
  }
}

/**
 * Fetches data with instant multi-tier caching.
 * If data exists in memory or sessionStorage, returns it immediately (0ms).
 * If the cached data is older than ttlMs, it transparently revalidates in the background.
 */
export async function fetchWithClientCache<T = any>(
  url: string,
  options?: {
    ttlMs?: number;
    forceRefresh?: boolean;
    onBackgroundUpdate?: (freshData: T) => void;
  }
): Promise<T> {
  const cached = memoryCache.get(url) ?? getSessionStorageCache<T>(url);
  const refresh = () => {
    const pending = inFlightRequests.get(url);
    if (pending && !options?.forceRefresh) return pending as Promise<T>;

    // Only the latest read may populate this key, even if a pre-save read finishes last.
    const request: Promise<T> = fetch(url, { cache: "no-store" })
      .then(async (res) => {
        const json = await res.json();
        if (inFlightRequests.get(url) !== request) {
          return inFlightRequests.get(url) ?? memoryCache.get(url)?.data ??
            fetchWithClientCache<T>(url, { forceRefresh: true });
        }
        if (!res.ok || !json.success) {
          throw new Error(json.error?.message || "Failed to load " + url);
        }
        const entry = { data: json.data, timestamp: Date.now() };
        memoryCache.set(url, entry);
        setSessionStorageCache(url, entry);
        return json.data;
      })
      .finally(() => {
        if (inFlightRequests.get(url) === request) inFlightRequests.delete(url);
      });
    inFlightRequests.set(url, request);
    return request;
  };

  if (!cached || options?.forceRefresh) return refresh();
  memoryCache.set(url, cached);
  if (Date.now() - cached.timestamp >= Math.min(options?.ttlMs ?? 5000, 5000)) {
    if (!options?.onBackgroundUpdate) return refresh();
    void refresh().then(options.onBackgroundUpdate).catch(() => {});
  }
  return cached.data;
}

/**
 * Invalidate cache entries matching a URL prefix (e.g. after POST/PUT/DELETE mutations).
 */
export function invalidateClientCache(urlPrefix?: string) {
  // Dashboard totals depend on operational and financial writes across modules.
  const dependencies = ["/api/v1/dashboard", "/api/v1/inventory/", "/api/v1/notifications"];
  if (urlPrefix?.startsWith("/api/v1/customers/")) dependencies.push("/api/v1/customers");
  const affected = (key: string) => !urlPrefix || key.startsWith(urlPrefix) ||
    dependencies.some((prefix) => key.startsWith(prefix));
  for (const key of inFlightRequests.keys()) {
    if (affected(key)) {
      inFlightRequests.delete(key);
    }
  }
  if (!urlPrefix) {
    memoryCache.clear();
    removeSessionStorageCache();
  } else {
    for (const key of Array.from(memoryCache.keys())) {
      if (affected(key)) {
        memoryCache.delete(key);
      }
    }
    removeSessionStorageCache(urlPrefix);
    dependencies.forEach(removeSessionStorageCache);
  }

  // Notify mounted components in this window for instant live refresh
  if (typeof window !== "undefined") {
    try {
      window.dispatchEvent(
        new CustomEvent("inventra:cache-invalidated", { detail: { prefix: urlPrefix || "*" } })
      );
    } catch {}
  }
}
