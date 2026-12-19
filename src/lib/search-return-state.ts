import { PansouSearchResult } from '@/lib/pansou.client';
import { SearchResult } from '@/lib/types';

export const SEARCH_RETURN_SNAPSHOT_KEY = 'search_return_snapshot_v1';
export const PANSOU_RETURN_SNAPSHOT_KEY = 'pansou_return_snapshot_v1';
export const TV_SEARCH_RETURN_SNAPSHOT_KEY = 'tv_search_return_snapshot_v1';

const SOURCE_SEARCH_SNAPSHOT_KEYS = [
  'source_search_state',
  'source_search_state_special',
];

const SNAPSHOT_TTL_MS = 30 * 60 * 1000;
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

export function getPageScrollTop(): number {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return 0;
  }
  return Math.max(
    window.scrollY || 0,
    window.pageYOffset || 0,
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
  results: SearchResult[]
): SearchResult[] {
  return results.map((item) => {
    const episodeLen = item.episodes?.length || 0;
    const firstEpisodeTitle = item.episodes_titles?.[0];
    return {
      ...item,
      episodes: [],
      episodes_titles: firstEpisodeTitle ? [firstEpisodeTitle] : [],
      vod_total: episodeLen > 0 ? episodeLen : item.vod_total,
      subtitles: undefined,
    };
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
    if ((item.episodes?.length || 0) === 0 && cachedItem.episodes?.length > 0) {
      return {
        ...item,
        episodes: cachedItem.episodes,
        episodes_titles: cachedItem.episodes_titles,
        subtitles: cachedItem.subtitles,
      };
    }
    return item;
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

export function saveSearchReturnSnapshot(snapshot: SearchReturnSnapshot): void {
  inMemorySearchSnapshot = snapshot;
  if (typeof window === 'undefined') return;

  const compactSnapshot: SearchReturnSnapshot = {
    ...snapshot,
    results: compactResultsForStorage(snapshot.results),
  };

  try {
    sessionStorage.setItem(
      SEARCH_RETURN_SNAPSHOT_KEY,
      JSON.stringify(compactSnapshot)
    );
  } catch {
    // Quota fallback: persist view & scroll metadata so cached results still restore position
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
}

export function clearSearchReturnSnapshot(): void {
  inMemorySearchSnapshot = null;
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.removeItem(SEARCH_RETURN_SNAPSHOT_KEY);
  } catch {
    // Ignore storage cleanup errors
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
    const parsed = JSON.parse(raw) as SearchReturnSnapshot;
    if (
      parsed?.version !== 1 ||
      typeof parsed.query !== 'string' ||
      !Array.isArray(parsed.results)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function consumeSearchReturnSnapshot(params: {
  searchBase: string;
  query: string;
  activeTab: 'video' | 'pansou' | 'acg';
}): SearchReturnSnapshot | null {
  const normalizedQuery = params.query.trim();
  if (!normalizedQuery) {
    clearSearchReturnSnapshot();
    return null;
  }

  const candidate = readStoredSearchSnapshot();
  if (!candidate) return null;

  if (!isFreshTimestamp(candidate.savedAt)) {
    clearSearchReturnSnapshot();
    return null;
  }

  const queryMatches =
    candidate.query.trim() === normalizedQuery ||
    (candidate.rawQuery && candidate.rawQuery.trim() === normalizedQuery);

  if (
    candidate.searchBase !== params.searchBase ||
    candidate.activeTab !== params.activeTab ||
    !queryMatches
  ) {
    return null;
  }

  clearSearchReturnSnapshot();
  return candidate;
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
  try {
    sessionStorage.setItem(
      PANSOU_RETURN_SNAPSHOT_KEY,
      JSON.stringify(snapshot)
    );
  } catch {
    // Keep in-memory snapshot for SPA back navigation
  }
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
    results: compactResultsForStorage(snapshot.results),
  };
  try {
    sessionStorage.setItem(
      TV_SEARCH_RETURN_SNAPSHOT_KEY,
      JSON.stringify(compact)
    );
  } catch {
    // Keep in-memory snapshot for SPA back navigation
  }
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
