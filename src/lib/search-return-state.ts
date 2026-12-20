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
const SNAPSHOT_TTL_MS = 30 * 60 * 1000;
const REMOUNT_GRACE_MS = 1500;
const MAX_COMPACT_DESC_LENGTH = 96;

const IDB_NAME = 'moontv_search_return_db';
const IDB_VERSION = 1;
const IDB_SNAPSHOT_STORE = 'snapshots';
const IDB_LATEST_SEARCH_KEY = 'latest_search_snapshot';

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

export function evictStaleSearchCaches(excludeKey?: string): number {
  if (typeof window === 'undefined') return 0;
  let removed = 0;
  try {
    const candidates: Array<{ key: string; updatedAt: number; size: number }> =
      [];
    for (let i = 0; i < sessionStorage.length; i += 1) {
      const key = sessionStorage.key(i);
      if (!key || !key.startsWith(SEARCH_CACHE_KEY_PREFIX) || key === excludeKey) {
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
    for (const entry of candidates) {
      sessionStorage.removeItem(entry.key);
      removed += 1;
    }
  } catch {
    // Ignore storage enumeration errors
  }
  return removed;
}

export function setSessionStorageWithCacheEviction(
  key: string,
  value: string,
  preserveCacheKey?: string
): boolean {
  if (typeof window === 'undefined') return false;
  try {
    sessionStorage.setItem(key, value);
    return true;
  } catch {
    evictStaleSearchCaches(preserveCacheKey);
    try {
      sessionStorage.setItem(key, value);
      return true;
    } catch {
      if (preserveCacheKey) {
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
}

function openSnapshotIndexedDB(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_SNAPSHOT_STORE)) {
          db.createObjectStore(IDB_SNAPSHOT_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function writeSnapshotToIndexedDB(
  snapshot: SearchReturnSnapshot
): Promise<void> {
  const db = await openSnapshotIndexedDB();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_SNAPSHOT_STORE, 'readwrite');
      tx.objectStore(IDB_SNAPSHOT_STORE).put(snapshot, IDB_LATEST_SEARCH_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
      tx.onabort = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

async function deleteSnapshotFromIndexedDB(): Promise<void> {
  const db = await openSnapshotIndexedDB();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_SNAPSHOT_STORE, 'readwrite');
      tx.objectStore(IDB_SNAPSHOT_STORE).delete(IDB_LATEST_SEARCH_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function consumeSearchReturnSnapshotFromIndexedDB(params: {
  searchBase: string;
  query: string;
  activeTab: 'video' | 'pansou' | 'acg';
}): Promise<SearchReturnSnapshot | null> {
  const normalizedQuery = params.query.trim();
  if (!normalizedQuery) return null;

  const db = await openSnapshotIndexedDB();
  if (!db) return null;

  const stored = await new Promise<SearchReturnSnapshot | null>((resolve) => {
    try {
      const tx = db.transaction(IDB_SNAPSHOT_STORE, 'readonly');
      const req = tx.objectStore(IDB_SNAPSHOT_STORE).get(IDB_LATEST_SEARCH_KEY);
      req.onsuccess = () => {
        db.close();
        resolve((req.result as SearchReturnSnapshot) || null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });

  if (!stored || !isValidSearchSnapshot(stored)) {
    return null;
  }
  if (!isFreshTimestamp(stored.savedAt)) {
    void deleteSnapshotFromIndexedDB();
    return null;
  }
  if (!doesSnapshotMatchParams(stored, params)) {
    return null;
  }

  void deleteSnapshotFromIndexedDB();
  return stored;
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

  const preserveKey = `${SEARCH_CACHE_KEY_PREFIX}${snapshot.query.trim()}`;
  if (
    setSessionStorageWithCacheEviction(
      SEARCH_RETURN_SNAPSHOT_KEY,
      JSON.stringify(compactSnapshot),
      preserveKey
    )
  ) {
    return;
  }

  // Tier 2: omit descriptions so even 2,000+ results fit well under Safari's 5MB UTF-16 quota
  const ultraCompactSnapshot: SearchReturnSnapshot = {
    ...snapshot,
    results: compactResultsForStorage(snapshot.results, { omitDesc: true }),
  };
  if (
    setSessionStorageWithCacheEviction(
      SEARCH_RETURN_SNAPSHOT_KEY,
      JSON.stringify(ultraCompactSnapshot)
    )
  ) {
    return;
  }

  // Tier 3: metadata-only fallback in sessionStorage (IndexedDB or progressive search restore handles results)
  try {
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

export function getPendingSearchReturnUrl(): string | null {
  const searchCandidate = readStoredSearchSnapshot();
  if (searchCandidate && isFreshTimestamp(searchCandidate.savedAt)) {
    const q = (searchCandidate.rawQuery || searchCandidate.query).trim();
    if (q) {
      const base = searchCandidate.searchBase || '/search';
      const tabParam =
        base === '/under' ? '' : `&type=${searchCandidate.activeTab || 'video'}`;
      return `${base}?q=${encodeURIComponent(q)}${tabParam}`;
    }
  }

  let pansouCandidate = inMemoryPansouSnapshot;
  if (!pansouCandidate && typeof window !== 'undefined') {
    try {
      const raw = sessionStorage.getItem(PANSOU_RETURN_SNAPSHOT_KEY);
      if (raw) {
        pansouCandidate = JSON.parse(raw) as PansouReturnSnapshot;
      }
    } catch {
      pansouCandidate = null;
    }
  }
  if (
    pansouCandidate &&
    isFreshTimestamp(pansouCandidate.savedAt) &&
    pansouCandidate.keyword?.trim()
  ) {
    return `/search?q=${encodeURIComponent(
      pansouCandidate.keyword.trim()
    )}&type=pansou`;
  }

  if (typeof window !== 'undefined') {
    try {
      if (sessionStorage.getItem('source_search_state_special')) {
        return '/source-search?special=1';
      }
      if (sessionStorage.getItem('source_search_state')) {
        return '/source-search';
      }
    } catch {
      // Ignore storage access errors
    }
  }

  return null;
}

export function hasPendingReturnToSearch(): boolean {
  const searchCandidate = readStoredSearchSnapshot();
  if (searchCandidate && isFreshTimestamp(searchCandidate.savedAt)) {
    return true;
  }
  if (inMemoryPansouSnapshot && isFreshTimestamp(inMemoryPansouSnapshot.savedAt)) {
    return true;
  }
  if (typeof window === 'undefined') return false;

  try {
    if (sessionStorage.getItem(PANSOU_RETURN_SNAPSHOT_KEY)) {
      return true;
    }
    return SOURCE_SEARCH_SNAPSHOT_KEYS.some(
      (key) => !!sessionStorage.getItem(key)
    );
  } catch {
    return false;
  }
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

  let candidate = inMemoryPansouSnapshot;
  if (!candidate && typeof window !== 'undefined') {
    try {
      const raw = sessionStorage.getItem(PANSOU_RETURN_SNAPSHOT_KEY);
      if (raw) {
        candidate = JSON.parse(raw) as PansouReturnSnapshot;
      }
    } catch {
      candidate = null;
    }
  }
  if (!candidate) return null;

  if (!isFreshTimestamp(candidate.savedAt)) {
    clearPansouReturnSnapshot();
    return null;
  }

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
