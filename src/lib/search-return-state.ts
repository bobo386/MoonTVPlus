import { PansouSearchResult } from '@/lib/pansou.client';
import { SearchResult } from '@/lib/types';

export const SEARCH_RETURN_SNAPSHOT_KEY = 'search_return_snapshot_v1';
export const PANSOU_RETURN_SNAPSHOT_KEY = 'pansou_return_snapshot_v1';
export const TV_SEARCH_RETURN_SNAPSHOT_KEY = 'tv_search_return_snapshot_v1';

const SOURCE_SEARCH_SNAPSHOT_KEYS = [
  'source_search_state',
  'source_search_state_special',
];

const SEARCH_CACHE_KEY_PREFIX = 'search_cache_';
const SPECIAL_SOURCE_BASE = '/under';
const SNAPSHOT_TTL_MS = 30 * 60 * 1000;
const REMOUNT_GRACE_MS = 1500;
const MAX_COMPACT_DESC_LENGTH = 96;

const IDB_NAME = 'moontv_search_return_db';
const IDB_VERSION = 1;
const IDB_SNAPSHOT_STORE = 'snapshots';
const IDB_LATEST_SEARCH_KEY = 'latest_search_snapshot';

let idbOpQueue: Promise<unknown> = Promise.resolve();

function enqueueIdbOp<T>(op: () => Promise<T>): Promise<T> {
  const next = idbOpQueue.then(op, op);
  idbOpQueue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

export function buildSearchCacheKey(
  query: string,
  options?: { isSpecial?: boolean; privateLibraryOnly?: boolean }
): string {
  const suffixParts = [
    options?.isSpecial ? 'special' : '',
    options?.privateLibraryOnly ? 'private' : '',
  ].filter(Boolean);
  const suffix = suffixParts.length > 0 ? `_${suffixParts.join('_')}` : '';
  return `${SEARCH_CACHE_KEY_PREFIX}${query.trim()}${suffix}`;
}

const MOBILE_BREAKPOINT_PX = 768;
const MOBILE_MIN_TOP_OFFSET_PX = 64;
const DESKTOP_MIN_TOP_OFFSET_PX = 20;
const MOBILE_BOTTOM_RESERVE_PX = 140;
const DESKTOP_BOTTOM_RESERVE_PX = 120;
const MOBILE_DEFAULT_TOP_OFFSET_PX = 96;
const DESKTOP_DEFAULT_TOP_OFFSET_PX = 108;

export interface SearchFilterValues {
  source: string;
  title: string;
  year: string;
  yearOrder: 'none' | 'asc' | 'desc';
}

export interface SearchReturnSnapshot {
  version: 1;
  searchBase: string;
  query: string;
  rawQuery?: string;
  activeTab: 'video' | 'pansou' | 'acg';
  privateLibraryOnly: boolean;
  exactSearch: boolean;
  viewMode: 'agg' | 'all';
  resultDisplayMode: 'card' | 'list';
  filterAll: SearchFilterValues;
  filterAgg: SearchFilterValues;
  expandedSourceTags: Record<string, boolean>;
  results: SearchResult[];
  totalSources: number;
  completedSources: number;
  scrollTop: number;
  viewportWidth: number;
  viewportHeight: number;
  focusedItemKey: string | null;
  focusedIndex: number | null;
  focusedItemOffsetTop: number | null;
  savedAt: number;
}

export interface PansouReturnSnapshot {
  version: 1;
  keyword: string;
  cloudTypesKey: string;
  results: PansouSearchResult;
  selectedType: string;
  scrollTop: number;
  focusedLinkUrl: string | null;
  focusedOffsetTop: number | null;
  savedAt: number;
}

export interface TVSearchReturnSnapshot {
  version: 1;
  searched: string;
  results: SearchResult[];
  focusedItemKey: string | null;
  scrollTop: number;
  savedAt: number;
}

let inMemorySearchSnapshot: SearchReturnSnapshot | null = null;
let inMemoryPansouSnapshot: PansouReturnSnapshot | null = null;
let inMemoryTVSearchSnapshot: TVSearchReturnSnapshot | null = null;
let recentConsumedSearchSnapshot: {
  snapshot: SearchReturnSnapshot;
  consumedAt: number;
} | null = null;

export function getPageScrollTop(): number {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return 0;
  }
  return Math.max(
    window.scrollY || 0,
    window.pageYOffset || 0,
    document.scrollingElement?.scrollTop || 0,
    document.documentElement?.scrollTop || 0,
    document.body?.scrollTop || 0
  );
}

export function scrollPageTo(top: number): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return;
  }
  const normalizedTop = Math.max(0, Math.round(top));
  if (document.body) {
    document.body.scrollTop = normalizedTop;
  }
  if (document.documentElement) {
    document.documentElement.scrollTop = normalizedTop;
  }
  if (
    document.scrollingElement &&
    document.scrollingElement !== document.body &&
    document.scrollingElement !== document.documentElement
  ) {
    document.scrollingElement.scrollTop = normalizedTop;
  }
  if (typeof window.scrollTo === 'function') {
    try {
      window.scrollTo({ top: normalizedTop, left: 0, behavior: 'auto' });
    } catch {
      window.scrollTo(0, normalizedTop);
    }
  }
}

export function computeDesiredViewportOffset(
  savedOffsetTop: number | null | undefined,
  viewportHeight: number,
  viewportWidth: number
): number {
  const isMobile = viewportWidth < MOBILE_BREAKPOINT_PX;
  const minOffset = isMobile
    ? MOBILE_MIN_TOP_OFFSET_PX
    : DESKTOP_MIN_TOP_OFFSET_PX;
  const bottomReserve = isMobile
    ? MOBILE_BOTTOM_RESERVE_PX
    : DESKTOP_BOTTOM_RESERVE_PX;
  const safeHeight = Math.max(320, viewportHeight || 720);
  const maxOffset = Math.max(minOffset + 40, safeHeight - bottomReserve);
  const fallback = isMobile
    ? MOBILE_DEFAULT_TOP_OFFSET_PX
    : DESKTOP_DEFAULT_TOP_OFFSET_PX;

  if (savedOffsetTop == null || !Number.isFinite(savedOffsetTop)) {
    return Math.min(maxOffset, Math.max(minOffset, fallback));
  }

  return Math.min(maxOffset, Math.max(minOffset, Math.round(savedOffsetTop)));
}

export function compactResultsForStorage(
  results: SearchResult[],
  options?: { omitDesc?: boolean }
): SearchResult[] {
  const omitDesc = Boolean(options?.omitDesc);
  return results.map((item) => {
    const episodeLen = item.episodes?.length || 0;
    const firstEpisodeTitle = item.episodes_titles?.[0];
    const trimmedDesc = omitDesc
      ? undefined
      : item.desc && item.desc.length > MAX_COMPACT_DESC_LENGTH
      ? item.desc.slice(0, MAX_COMPACT_DESC_LENGTH)
      : item.desc;

    return {
      ...item,
      desc: trimmedDesc,
      episodes: [],
      episodes_titles: firstEpisodeTitle ? [firstEpisodeTitle] : [],
      vod_total: episodeLen > 0 ? episodeLen : item.vod_total,
      subtitles: undefined,
      lines: undefined,
    };
  });
}

function getEvictionCandidates(
  excludeKeys: Set<string>
): Array<{ key: string; updatedAt: number; size: number }> {
  if (typeof window === 'undefined') return [];
  const candidates: Array<{ key: string; updatedAt: number; size: number }> = [];
  try {
    for (let i = 0; i < sessionStorage.length; i += 1) {
      const key = sessionStorage.key(i);
      if (
        !key ||
        !key.startsWith(SEARCH_CACHE_KEY_PREFIX) ||
        excludeKeys.has(key)
      ) {
        continue;
      }
      const raw = sessionStorage.getItem(key) || '';
      let updatedAt = 0;
      try {
        const parsed = JSON.parse(raw) as { updatedAt?: number };
        updatedAt = Number(parsed?.updatedAt) || 0;
      } catch {
        updatedAt = 0;
      }
      candidates.push({ key, updatedAt, size: raw.length });
    }
    candidates.sort((a, b) => a.updatedAt - b.updatedAt || b.size - a.size);
  } catch {
    // Ignore storage enumeration errors
  }
  return candidates;
}

export function evictStaleSearchCaches(excludeKey?: string): number {
  if (typeof window === 'undefined') return 0;
  let removed = 0;
  const excludeKeys = new Set<string>();
  if (excludeKey) {
    excludeKeys.add(excludeKey);
  }
  try {
    const candidates = getEvictionCandidates(excludeKeys);
    for (const entry of candidates) {
      sessionStorage.removeItem(entry.key);
      removed += 1;
    }
  } catch {
    // Ignore storage removal errors
  }
  return removed;
}

export function setSessionStorageWithCacheEviction(
  key: string,
  value: string,
  preserveCacheKey?: string,
  options?: { allowEvictPreserveKey?: boolean }
): boolean {
  if (typeof window === 'undefined') return false;
  try {
    sessionStorage.setItem(key, value);
    return true;
  } catch {
    const excludeKeys = new Set<string>([key]);
    if (preserveCacheKey) {
      excludeKeys.add(preserveCacheKey);
    }
    const candidates = getEvictionCandidates(excludeKeys);
    for (const entry of candidates) {
      try {
        sessionStorage.removeItem(entry.key);
        sessionStorage.setItem(key, value);
        return true;
      } catch {
        // Continue evicting older/larger cache entries incrementally
      }
    }
    if (preserveCacheKey && options?.allowEvictPreserveKey !== false) {
      try {
        sessionStorage.removeItem(preserveCacheKey);
        sessionStorage.setItem(key, value);
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }
}

function openSnapshotIndexedDB(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    let settled = false;
    const done = (db: IDBDatabase | null) => {
      if (settled) {
        db?.close();
        return;
      }
      settled = true;
      resolve(db);
    };
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_SNAPSHOT_STORE)) {
          db.createObjectStore(IDB_SNAPSHOT_STORE);
        }
      };
      req.onsuccess = () => done(req.result);
      req.onerror = () => done(null);
      req.onblocked = () => done(null);
    } catch {
      done(null);
    }
  });
}

function writeSnapshotToIndexedDB(
  snapshot: SearchReturnSnapshot
): Promise<void> {
  return enqueueIdbOp(async () => {
    const db = await openSnapshotIndexedDB();
    if (!db) return;
    await new Promise<void>((resolve) => {
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        try {
          db.close();
        } catch {
          // Ignore close errors
        }
        resolve();
      };
      try {
        const tx = db.transaction(IDB_SNAPSHOT_STORE, 'readwrite');
        tx.objectStore(IDB_SNAPSHOT_STORE).put(snapshot, IDB_LATEST_SEARCH_KEY);
        tx.oncomplete = finish;
        tx.onerror = finish;
        tx.onabort = finish;
      } catch {
        finish();
      }
    });
  });
}

function deleteSnapshotFromIndexedDB(): Promise<void> {
  return enqueueIdbOp(async () => {
    const db = await openSnapshotIndexedDB();
    if (!db) return;
    await new Promise<void>((resolve) => {
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        try {
          db.close();
        } catch {
          // Ignore close errors
        }
        resolve();
      };
      try {
        const tx = db.transaction(IDB_SNAPSHOT_STORE, 'readwrite');
        tx.objectStore(IDB_SNAPSHOT_STORE).delete(IDB_LATEST_SEARCH_KEY);
        tx.oncomplete = finish;
        tx.onerror = finish;
        tx.onabort = finish;
      } catch {
        finish();
      }
    });
  });
}

export function consumeSearchReturnSnapshotFromIndexedDB(
  params: {
    searchBase: string;
    query: string;
    activeTab: 'video' | 'pansou' | 'acg';
  },
  options?: { allowRemountGrace?: boolean }
): Promise<SearchReturnSnapshot | null> {
  const normalizedQuery = params.query.trim();
  if (!normalizedQuery) return Promise.resolve(null);

  return enqueueIdbOp(async () => {
    if (
      options?.allowRemountGrace &&
      recentConsumedSearchSnapshot &&
      Date.now() - recentConsumedSearchSnapshot.consumedAt <= REMOUNT_GRACE_MS &&
      recentConsumedSearchSnapshot.snapshot.results.length > 0 &&
      doesSnapshotMatchParams(recentConsumedSearchSnapshot.snapshot, params)
    ) {
      return recentConsumedSearchSnapshot.snapshot;
    }

    const db = await openSnapshotIndexedDB();
    if (!db) return null;

    return await new Promise<SearchReturnSnapshot | null>((resolve) => {
      let finished = false;
      let matchedSnapshot: SearchReturnSnapshot | null = null;
      const finish = (result: SearchReturnSnapshot | null) => {
        if (finished) return;
        finished = true;
        try {
          db.close();
        } catch {
          // Ignore close errors
        }
        resolve(result);
      };

      try {
        const tx = db.transaction(IDB_SNAPSHOT_STORE, 'readwrite');
        const store = tx.objectStore(IDB_SNAPSHOT_STORE);
        const req = store.get(IDB_LATEST_SEARCH_KEY);
        req.onsuccess = () => {
          const stored = (req.result as SearchReturnSnapshot) || null;
          if (!stored || !isValidSearchSnapshot(stored)) {
            return;
          }
          if (!isFreshTimestamp(stored.savedAt)) {
            store.delete(IDB_LATEST_SEARCH_KEY);
            return;
          }
          if (!doesSnapshotMatchParams(stored, params)) {
            return;
          }
          matchedSnapshot = stored;
          store.delete(IDB_LATEST_SEARCH_KEY);
        };
        req.onerror = () => {
          matchedSnapshot = null;
        };
        tx.oncomplete = () => {
          if (matchedSnapshot) {
            recentConsumedSearchSnapshot = {
              snapshot: matchedSnapshot,
              consumedAt: Date.now(),
            };
          }
          finish(matchedSnapshot);
        };
        tx.onerror = () => finish(null);
        tx.onabort = () => finish(null);
      } catch {
        finish(null);
      }
    });
  });
}

function makeResultIdentityKey(item: SearchResult): string {
  return `${item.source || ''}::${item.id || ''}`;
}

export function mergeRestoredResultsWithCache(
  snapshotResults: SearchResult[],
  cachedResults: SearchResult[] | null
): SearchResult[] {
  if (!cachedResults || cachedResults.length === 0) {
    return snapshotResults;
  }
  if (snapshotResults.length === 0) {
    return cachedResults;
  }

  const cachedMap = new Map<string, SearchResult>();
  cachedResults.forEach((item) => {
    cachedMap.set(makeResultIdentityKey(item), item);
  });

  const seenKeys = new Set<string>();
  const merged = snapshotResults.map((item) => {
    const key = makeResultIdentityKey(item);
    seenKeys.add(key);
    const cachedItem = cachedMap.get(key);
    if (!cachedItem) {
      return item;
    }
    return {
      ...item,
      desc: item.desc ?? cachedItem.desc,
      episodes:
        (item.episodes?.length || 0) === 0 && cachedItem.episodes?.length > 0
          ? cachedItem.episodes
          : item.episodes,
      episodes_titles:
        (item.episodes_titles?.length || 0) <= 1 &&
        (cachedItem.episodes_titles?.length || 0) > 1
          ? cachedItem.episodes_titles
          : item.episodes_titles,
      subtitles: item.subtitles ?? cachedItem.subtitles,
      lines: item.lines ?? cachedItem.lines,
    };
  });

  cachedResults.forEach((item) => {
    const key = makeResultIdentityKey(item);
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      merged.push(item);
    }
  });

  return merged;
}

function isFreshTimestamp(savedAt: number, now = Date.now()): boolean {
  return Number.isFinite(savedAt) && now - savedAt <= SNAPSHOT_TTL_MS;
}

function isValidSearchSnapshot(
  parsed: unknown
): parsed is SearchReturnSnapshot {
  if (!parsed || typeof parsed !== 'object') return false;
  const candidate = parsed as SearchReturnSnapshot;
  return (
    candidate.version === 1 &&
    typeof candidate.query === 'string' &&
    Array.isArray(candidate.results)
  );
}

function doesSnapshotMatchParams(
  candidate: SearchReturnSnapshot,
  params: {
    searchBase: string;
    query: string;
    activeTab: 'video' | 'pansou' | 'acg';
  }
): boolean {
  const normalizedQuery = params.query.trim();
  const queryMatches =
    candidate.query.trim() === normalizedQuery ||
    Boolean(candidate.rawQuery && candidate.rawQuery.trim() === normalizedQuery);

  return (
    candidate.searchBase === params.searchBase &&
    candidate.activeTab === params.activeTab &&
    queryMatches
  );
}

export function saveSearchReturnSnapshot(snapshot: SearchReturnSnapshot): void {
  inMemorySearchSnapshot = snapshot;
  recentConsumedSearchSnapshot = null;
  if (typeof window === 'undefined') return;

  const compactSnapshot: SearchReturnSnapshot = {
    ...snapshot,
    results: compactResultsForStorage(snapshot.results),
  };

  // Asynchronously back up compact snapshot in IndexedDB (survives Safari 5MB sessionStorage limit & MPA fallback)
  void writeSnapshotToIndexedDB(compactSnapshot);

  const preserveKey = buildSearchCacheKey(snapshot.query, {
    isSpecial: snapshot.searchBase === SPECIAL_SOURCE_BASE,
    privateLibraryOnly: snapshot.privateLibraryOnly,
  });

  // Tier 1: try direct write with truncated desc (zero cache eviction)
  const compactJson = JSON.stringify(compactSnapshot);
  try {
    sessionStorage.setItem(SEARCH_RETURN_SNAPSHOT_KEY, compactJson);
    return;
  } catch {
    // Fall through to compact / eviction tiers
  }

  // Tier 2: omit descriptions so even 2,000+ results fit under Safari's 5MB UTF-16 quota.
  // Try direct write + incremental stale-cache eviction while preserving current query cache first,
  // then allow evicting preserveKey as a last resort before metadata-only fallback.
  const ultraCompactJson = JSON.stringify({
    ...snapshot,
    results: compactResultsForStorage(snapshot.results, { omitDesc: true }),
  });
  if (
    setSessionStorageWithCacheEviction(
      SEARCH_RETURN_SNAPSHOT_KEY,
      ultraCompactJson,
      preserveKey,
      { allowEvictPreserveKey: false }
    ) ||
    setSessionStorageWithCacheEviction(
      SEARCH_RETURN_SNAPSHOT_KEY,
      ultraCompactJson,
      preserveKey,
      { allowEvictPreserveKey: true }
    )
  ) {
    return;
  }

  // Tier 3: metadata-only fallback in sessionStorage (IndexedDB or progressive search restore handles results)
  try {
    sessionStorage.removeItem(SEARCH_RETURN_SNAPSHOT_KEY);
    const metadataOnly: SearchReturnSnapshot = {
      ...snapshot,
      results: [],
    };
    sessionStorage.setItem(
      SEARCH_RETURN_SNAPSHOT_KEY,
      JSON.stringify(metadataOnly)
    );
  } catch {
    // Ignore when storage is completely disabled
  }
}

export function clearSearchReturnSnapshot(options?: {
  keepRemountGrace?: boolean;
}): void {
  inMemorySearchSnapshot = null;
  if (!options?.keepRemountGrace) {
    recentConsumedSearchSnapshot = null;
  }
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.removeItem(SEARCH_RETURN_SNAPSHOT_KEY);
  } catch {
    // Ignore storage cleanup errors
  }
  if (!options?.keepRemountGrace) {
    void deleteSnapshotFromIndexedDB();
  }
}

function readStoredSearchSnapshot(): SearchReturnSnapshot | null {
  if (inMemorySearchSnapshot) {
    return inMemorySearchSnapshot;
  }
  if (typeof window === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(SEARCH_RETURN_SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!isValidSearchSnapshot(parsed)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function consumeSearchReturnSnapshot(
  params: {
    searchBase: string;
    query: string;
    activeTab: 'video' | 'pansou' | 'acg';
  },
  options?: { allowRemountGrace?: boolean }
): SearchReturnSnapshot | null {
  const normalizedQuery = params.query.trim();
  if (!normalizedQuery) {
    clearSearchReturnSnapshot();
    return null;
  }

  const candidate = readStoredSearchSnapshot();
  if (!candidate) {
    if (
      options?.allowRemountGrace &&
      recentConsumedSearchSnapshot &&
      Date.now() - recentConsumedSearchSnapshot.consumedAt <= REMOUNT_GRACE_MS &&
      doesSnapshotMatchParams(recentConsumedSearchSnapshot.snapshot, params)
    ) {
      return recentConsumedSearchSnapshot.snapshot;
    }
    return null;
  }

  if (!isFreshTimestamp(candidate.savedAt)) {
    clearSearchReturnSnapshot();
    return null;
  }

  if (!doesSnapshotMatchParams(candidate, params)) {
    return null;
  }

  recentConsumedSearchSnapshot = {
    snapshot: candidate,
    consumedAt: Date.now(),
  };
  const keepIdbForHydration = candidate.results.length === 0;
  clearSearchReturnSnapshot({ keepRemountGrace: true });
  if (!keepIdbForHydration) {
    void deleteSnapshotFromIndexedDB();
  }
  return candidate;
}

function readStoredPansouSnapshot(): PansouReturnSnapshot | null {
  let candidate = inMemoryPansouSnapshot;
  if (!candidate && typeof window !== 'undefined') {
    try {
      const raw = sessionStorage.getItem(PANSOU_RETURN_SNAPSHOT_KEY);
      if (raw) {
        candidate = JSON.parse(raw) as PansouReturnSnapshot;
      }
    } catch {
      clearPansouReturnSnapshot();
      return null;
    }
  }
  if (!candidate) return null;
  if (
    candidate.version !== 1 ||
    typeof candidate.keyword !== 'string' ||
    !isFreshTimestamp(candidate.savedAt)
  ) {
    clearPansouReturnSnapshot();
    return null;
  }
  return candidate;
}

function readValidSourceSearchReturnUrl(): string | null {
  if (typeof window === 'undefined') return null;
  const entries: Array<{ key: string; url: string }> = [
    { key: SOURCE_SEARCH_SNAPSHOT_KEYS[1], url: '/source-search?special=1' },
    { key: SOURCE_SEARCH_SNAPSHOT_KEYS[0], url: '/source-search' },
  ];

  for (const entry of entries) {
    try {
      const raw = sessionStorage.getItem(entry.key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as { savedAt?: number } | null;
      if (!parsed || typeof parsed !== 'object') {
        sessionStorage.removeItem(entry.key);
        continue;
      }
      if (
        typeof parsed.savedAt === 'number' &&
        !isFreshTimestamp(parsed.savedAt)
      ) {
        sessionStorage.removeItem(entry.key);
        continue;
      }
      return entry.url;
    } catch {
      try {
        sessionStorage.removeItem(entry.key);
      } catch {
        // Ignore storage cleanup errors
      }
    }
  }
  return null;
}

export function getPendingSearchReturnUrl(options?: {
  includeSourceSearch?: boolean;
}): string | null {
  const includeSourceSearch = options?.includeSourceSearch !== false;

  const searchCandidate = readStoredSearchSnapshot();
  if (searchCandidate && isFreshTimestamp(searchCandidate.savedAt)) {
    const q = (searchCandidate.rawQuery || searchCandidate.query).trim();
    if (q) {
      const base = searchCandidate.searchBase || '/search';
      const tabParam =
        base === SPECIAL_SOURCE_BASE
          ? ''
          : `&type=${searchCandidate.activeTab || 'video'}`;
      return `${base}?q=${encodeURIComponent(q)}${tabParam}`;
    }
  }

  const pansouCandidate = readStoredPansouSnapshot();
  if (pansouCandidate && pansouCandidate.keyword.trim()) {
    return `/search?q=${encodeURIComponent(
      pansouCandidate.keyword.trim()
    )}&type=pansou`;
  }

  if (includeSourceSearch) {
    return readValidSourceSearchReturnUrl();
  }

  return null;
}

export function hasPendingReturnToSearch(): boolean {
  return getPendingSearchReturnUrl({ includeSourceSearch: true }) !== null;
}

export function handlePlaybackSearchNavClick(
  e: {
    metaKey: boolean;
    ctrlKey: boolean;
    shiftKey: boolean;
    altKey: boolean;
    button: number;
    preventDefault: () => void;
  },
  pathname: string,
  push: (href: string) => void
): boolean {
  if (
    e.metaKey ||
    e.ctrlKey ||
    e.shiftKey ||
    e.altKey ||
    e.button !== 0 ||
    (pathname !== '/play' && pathname !== '/duanju/play')
  ) {
    return false;
  }
  // Clicking the Search nav button should only restore /search or /under queries,
  // never hijack users into /source-search.
  const pendingUrl = getPendingSearchReturnUrl({ includeSourceSearch: false });
  if (!pendingUrl) {
    return false;
  }
  e.preventDefault();
  push(pendingUrl);
  return true;
}

export function savePansouReturnSnapshot(snapshot: PansouReturnSnapshot): void {
  inMemoryPansouSnapshot = snapshot;
  if (typeof window === 'undefined') return;
  setSessionStorageWithCacheEviction(
    PANSOU_RETURN_SNAPSHOT_KEY,
    JSON.stringify(snapshot)
  );
}

export function clearPansouReturnSnapshot(): void {
  inMemoryPansouSnapshot = null;
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.removeItem(PANSOU_RETURN_SNAPSHOT_KEY);
  } catch {
    // Ignore storage cleanup errors
  }
}

export function consumePansouReturnSnapshot(params: {
  keyword: string;
  cloudTypes: string[];
}): PansouReturnSnapshot | null {
  const normalizedKeyword = params.keyword.trim();
  if (!normalizedKeyword) {
    clearPansouReturnSnapshot();
    return null;
  }

  const candidate = readStoredPansouSnapshot();
  if (!candidate) return null;

  const cloudTypesKey = params.cloudTypes.slice().sort().join(',');
  if (
    candidate.keyword.trim() !== normalizedKeyword ||
    candidate.cloudTypesKey !== cloudTypesKey
  ) {
    return null;
  }

  clearPansouReturnSnapshot();
  return candidate;
}

export function saveTVSearchReturnSnapshot(
  snapshot: TVSearchReturnSnapshot
): void {
  inMemoryTVSearchSnapshot = snapshot;
  if (typeof window === 'undefined') return;
  const compact: TVSearchReturnSnapshot = {
    ...snapshot,
    results: compactResultsForStorage(snapshot.results, { omitDesc: true }),
  };
  setSessionStorageWithCacheEviction(
    TV_SEARCH_RETURN_SNAPSHOT_KEY,
    JSON.stringify(compact)
  );
}

export function clearTVSearchReturnSnapshot(): void {
  inMemoryTVSearchSnapshot = null;
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.removeItem(TV_SEARCH_RETURN_SNAPSHOT_KEY);
  } catch {
    // Ignore storage cleanup errors
  }
}

export function consumeTVSearchReturnSnapshot(): TVSearchReturnSnapshot | null {
  let candidate = inMemoryTVSearchSnapshot;
  if (!candidate && typeof window !== 'undefined') {
    try {
      const raw = sessionStorage.getItem(TV_SEARCH_RETURN_SNAPSHOT_KEY);
      if (raw) {
        candidate = JSON.parse(raw) as TVSearchReturnSnapshot;
      }
    } catch {
      candidate = null;
    }
  }
  if (!candidate) return null;

  clearTVSearchReturnSnapshot();
  if (
    candidate.version !== 1 ||
    !candidate.searched?.trim() ||
    !Array.isArray(candidate.results) ||
    !isFreshTimestamp(candidate.savedAt)
  ) {
    return null;
  }

  return candidate;
}
