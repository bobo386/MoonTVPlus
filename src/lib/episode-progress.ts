const EPISODE_PROGRESS_PREFIX = 'moontv_episode_progress:';
const EPISODE_PROGRESS_MAX_SHOWS = 20;
const EPISODE_PROGRESS_MAX_AGE_MS = 1000 * 60 * 60 * 24 * 120;
const EPISODE_PROGRESS_SCHEMA_VERSION = 2;
const EPISODE_PROGRESS_MAX_SOURCE_KEYS = 20;

export interface LocalEpisodeProgressRecord {
  playTime: number;
  totalTime: number;
  updatedAt: number;
}

interface EpisodeProgressContentIdentity {
  doubanId?: number | string;
  tmdbId?: number | string;
  source?: string;
  id?: string;
  totalEpisodes?: number;
  isSpecialSource?: boolean;
  title?: string;
  year?: string;
  searchType?: string;
}

interface LocalEpisodeProgressStore {
  version?: number;
  updatedAt: number;
  sourceKeys?: string[];
  episodes: Record<string, LocalEpisodeProgressRecord>;
}

function isBrowser() {
  return typeof window !== 'undefined';
}

function isStrongContentIdKey(contentKey: string) {
  return contentKey.startsWith('douban:') || contentKey.startsWith('tmdb:');
}

function isItemScopedContentKey(contentKey: string) {
  return contentKey.startsWith('item:');
}

function extractSourceFromStorageKey(storageKey: string): string {
  const separatorIndex = storageKey.indexOf('+');
  return separatorIndex > 0 ? storageKey.slice(0, separatorIndex) : storageKey;
}

function normalizeSourceKeys(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }

  const normalized = Array.from(
    new Set(
      value
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim())
        .filter(Boolean)
    )
  ).slice(-EPISODE_PROGRESS_MAX_SOURCE_KEYS);

  return normalized.length > 0 ? normalized : undefined;
}

function isQuotaExceededError(error: unknown) {
  return (
    error instanceof DOMException &&
    (error.name === 'QuotaExceededError' || error.name === 'NS_ERROR_DOM_QUOTA_REACHED')
  );
}

function parseEpisodeProgressRecord(
  value: unknown
): LocalEpisodeProgressRecord | null {
  if (!value || typeof value !== 'object') {
    return null;
  }

  const parsed = value as Partial<LocalEpisodeProgressRecord>;
  const playTime = Number(parsed.playTime);
  const totalTime = Number(parsed.totalTime);
  const updatedAt = Number(parsed.updatedAt);

  if (!Number.isFinite(playTime) || playTime <= 0) {
    return null;
  }

  return {
    playTime: Math.floor(playTime),
    totalTime: Number.isFinite(totalTime) && totalTime >= 0 ? Math.floor(totalTime) : 0,
    updatedAt: Number.isFinite(updatedAt) && updatedAt > 0 ? updatedAt : 0,
  };
}

function normalizeEpisodeProgressStore(
  value: unknown,
  contentKey?: string
): { store: LocalEpisodeProgressStore | null; changed: boolean } {
  if (!value || typeof value !== 'object') {
    return { store: null, changed: false };
  }

  const parsed = value as Partial<LocalEpisodeProgressStore>;
  const rawVersion = Number(parsed.version);
  const version =
    Number.isFinite(rawVersion) && rawVersion >= 1
      ? Math.floor(rawVersion)
      : undefined;

  // Discard unversioned legacy title-based entries created by older builds that
  // keyed local episode progress by search keyword (`stitle`), preventing stale
  // cross-video jumps after upgrading.
  if (
    contentKey &&
    !isStrongContentIdKey(contentKey) &&
    !isItemScopedContentKey(contentKey) &&
    (version ?? 0) < EPISODE_PROGRESS_SCHEMA_VERSION
  ) {
    return { store: null, changed: true };
  }

  const rawEpisodes = parsed.episodes;
  if (!rawEpisodes || typeof rawEpisodes !== 'object') {
    return { store: null, changed: false };
  }

  const now = Date.now();
  const episodes: Record<string, LocalEpisodeProgressRecord> = {};
  let latestUpdatedAt = 0;
  let changed = false;

  for (const [episodeIndex, entry] of Object.entries(rawEpisodes)) {
    const normalized = parseEpisodeProgressRecord(entry);
    if (!normalized) {
      changed = true;
      continue;
    }

    if (
      normalized.updatedAt > 0 &&
      now - normalized.updatedAt > EPISODE_PROGRESS_MAX_AGE_MS
    ) {
      changed = true;
      continue;
    }

    episodes[episodeIndex] = normalized;
    latestUpdatedAt = Math.max(latestUpdatedAt, normalized.updatedAt);
  }

  if (Object.keys(episodes).length === 0) {
    return { store: null, changed: true };
  }

  const rootUpdatedAt = Number(parsed.updatedAt);
  const normalizedUpdatedAt =
    Number.isFinite(rootUpdatedAt) && rootUpdatedAt > 0
      ? Math.max(rootUpdatedAt, latestUpdatedAt)
      : latestUpdatedAt;

  if (normalizedUpdatedAt !== rootUpdatedAt) {
    changed = true;
  }

  const sourceKeys = normalizeSourceKeys(parsed.sourceKeys);

  return {
    store: {
      ...(version ? { version } : {}),
      updatedAt: normalizedUpdatedAt,
      ...(sourceKeys ? { sourceKeys } : {}),
      episodes,
    },
    changed,
  };
}

function readEpisodeProgressStore(contentKey: string): LocalEpisodeProgressStore | null {
  if (!isBrowser()) {
    return null;
  }

  const key = getEpisodeProgressStorageKey(contentKey);
  const raw = localStorage.getItem(key);
  if (!raw) {
    return null;
  }

  try {
    const parsed = JSON.parse(raw);
    const { store, changed } = normalizeEpisodeProgressStore(parsed, contentKey);

    if (!store) {
      localStorage.removeItem(key);
      return null;
    }

    if (changed) {
      localStorage.setItem(key, JSON.stringify(store));
    }

    return store;
  } catch {
    localStorage.removeItem(key);
    return null;
  }
}

function collectEpisodeProgressEntries() {
  if (!isBrowser()) {
    return [];
  }

  const keys = Array.from({ length: localStorage.length }, (_, index) =>
    localStorage.key(index)
  ).filter((key): key is string => Boolean(key));

  const entries: Array<{
    key: string;
    contentKey: string;
    updatedAt: number;
    store: LocalEpisodeProgressStore;
  }> = [];

  for (const key of keys) {
    if (!key.startsWith(EPISODE_PROGRESS_PREFIX)) {
      continue;
    }

    const contentKey = key.slice(EPISODE_PROGRESS_PREFIX.length);
    const raw = localStorage.getItem(key);
    if (!raw) {
      localStorage.removeItem(key);
      continue;
    }

    try {
      const parsed = JSON.parse(raw);
      const { store, changed } = normalizeEpisodeProgressStore(
        parsed,
        contentKey
      );
      if (!store) {
        localStorage.removeItem(key);
        continue;
      }

      if (changed) {
        localStorage.setItem(key, JSON.stringify(store));
      }

      entries.push({
        key,
        contentKey,
        updatedAt: store.updatedAt,
        store,
      });
    } catch {
      localStorage.removeItem(key);
    }
  }

  return entries;
}

function normalizeContentTitle(title: string) {
  return title
    .replace(/\s+/g, '')
    .replace(/[\uff01-\uff5e]/g, (char) =>
      String.fromCharCode(char.charCodeAt(0) - 0xfee0)
    )
    .replace(/[()（）[\]【】{}「」『』<>《》]/g, '')
    .replace(/[^\w\u4e00-\u9fa5\u3040-\u30ff\uac00-\ud7af]/g, '')
    .toLowerCase();
}

function normalizeContentIdentityId(value: unknown) {
  const numericValue = Number(value);
  if (Number.isFinite(numericValue) && numericValue > 0) {
    return String(Math.floor(numericValue));
  }

  const text = String(value || '').trim();
  if (/^[1-9]\d*$/.test(text)) {
    return text;
  }

  return null;
}

function buildLegacyEpisodeProgressContentKey(
  identity: EpisodeProgressContentIdentity
) {
  const title = normalizeContentTitle(identity.title || '');
  const rawYear = String(identity.year || '').trim();
  const year = rawYear.toLowerCase() === 'unknown' ? '' : rawYear;
  const searchType = String(identity.searchType || '').trim().toLowerCase();

  if (!title) {
    return null;
  }

  return `${title}|${year}|${searchType}`;
}

export function buildEpisodeProgressContentKey(
  identity: EpisodeProgressContentIdentity
) {
  const source = String(identity.source || '').trim();
  const id = String(identity.id || '').trim();

  // Direct play URLs share a static title ("直链播放"); isolate strictly by item.
  if (source === 'directplay' && id) {
    return `item:${source}+${id}`;
  }

  const doubanId = normalizeContentIdentityId(identity.doubanId);
  if (doubanId) {
    return `douban:${doubanId}`;
  }

  const tmdbId = normalizeContentIdentityId(identity.tmdbId);
  if (tmdbId) {
    const searchType = String(identity.searchType || '').trim().toLowerCase();
    return searchType ? `tmdb:${searchType}:${tmdbId}` : `tmdb:${tmdbId}`;
  }

  const isSingleEpisode =
    typeof identity.totalEpisodes === 'number' &&
    Number.isFinite(identity.totalEpisodes) &&
    identity.totalEpisodes > 0 &&
    identity.totalEpisodes <= 1;

  // Videos without a canonical Douban/TMDB ID that are single-episode or from
  // special sources often share generic/similar titles across distinct items.
  if (source && id && (identity.isSpecialSource || isSingleEpisode)) {
    return `item:${source}+${id}`;
  }

  return buildLegacyEpisodeProgressContentKey(identity);
}

export function getEpisodeProgressStorageKey(contentKey: string) {
  return `${EPISODE_PROGRESS_PREFIX}${contentKey}`;
}

export function loadAllLocalEpisodeProgressRecords(contentKey: string | null) {
  if (!contentKey) {
    return {};
  }

  return readEpisodeProgressStore(contentKey)?.episodes || {};
}

export function loadLocalEpisodeProgressRecord(
  contentKey: string | null,
  episodeIndex: number
) {
  const episodes = loadAllLocalEpisodeProgressRecords(contentKey);
  return episodes[String(episodeIndex)] || null;
}

export function loadLocalEpisodeProgress(
  contentKey: string | null,
  episodeIndex: number
) {
  const record = loadLocalEpisodeProgressRecord(contentKey, episodeIndex);
  if (!record) {
    return null;
  }

  return Number.isFinite(record.playTime) && record.playTime > 1
    ? Math.floor(record.playTime)
    : null;
}

/**
 * Loads local episode progress for a video that does NOT have its own entry in
 * `activePlayRecords[currentSource+currentId]`. Only allows resuming when the
 * stored progress belongs to an active, non-deleted play record from another
 * source for the same canonical work (preventing brand-new or deleted videos
 * from jumping to another item's timestamp).
 */
export function loadCrossSourceLocalEpisodeProgressRecord(
  contentKey: string | null,
  episodeIndex: number,
  currentSource: string,
  activePlayRecords: Record<string, unknown>
): LocalEpisodeProgressRecord | null {
  if (!contentKey || isItemScopedContentKey(contentKey)) {
    return null;
  }

  const store = readEpisodeProgressStore(contentKey);
  if (!store) {
    return null;
  }

  const record = store.episodes[String(episodeIndex)] || null;
  if (!record) {
    return null;
  }

  const activeKeys = Object.keys(activePlayRecords || {});
  if (activeKeys.length === 0) {
    return null;
  }

  if (store.sourceKeys && store.sourceKeys.length > 0) {
    const normalizedCurrentSource = currentSource.trim();
    const hasOtherActiveSource = store.sourceKeys.some((savedKey) => {
      if (!Object.prototype.hasOwnProperty.call(activePlayRecords, savedKey)) {
        return false;
      }
      return (
        !normalizedCurrentSource ||
        extractSourceFromStorageKey(savedKey) !== normalizedCurrentSource
      );
    });
    return hasOtherActiveSource ? record : null;
  }

  // Pre-sourceKeys strong ID entries (`douban:` / `tmdb:`) remain resumable
  // while the user still has active play records.
  return isStrongContentIdKey(contentKey) ? record : null;
}

export function loadCrossSourceLocalEpisodeProgress(
  contentKey: string | null,
  episodeIndex: number,
  currentSource: string,
  activePlayRecords: Record<string, unknown>
): number | null {
  const record = loadCrossSourceLocalEpisodeProgressRecord(
    contentKey,
    episodeIndex,
    currentSource,
    activePlayRecords
  );
  if (!record) {
    return null;
  }

  return Number.isFinite(record.playTime) && record.playTime > 1
    ? Math.floor(record.playTime)
    : null;
}

export function clearLocalEpisodeProgressForDeletedPlayRecords(
  deletedStorageKeys: string[],
  remainingRecords?: Record<string, { title?: string; year?: string }>
) {
  if (!isBrowser()) {
    return;
  }

  const deletedSet = new Set(
    deletedStorageKeys.map((key) => key.trim()).filter(Boolean)
  );
  if (deletedSet.size === 0) {
    return;
  }

  const entries = collectEpisodeProgressEntries();
  if (remainingRecords && Object.keys(remainingRecords).length === 0) {
    entries.forEach(({ key }) => {
      localStorage.removeItem(key);
    });
    return;
  }

  entries.forEach(({ key, contentKey, store }) => {
    if (isItemScopedContentKey(contentKey)) {
      const itemStorageKey = contentKey.slice('item:'.length);
      if (deletedSet.has(itemStorageKey)) {
        localStorage.removeItem(key);
      }
      return;
    }

    if (!store.sourceKeys || store.sourceKeys.length === 0) {
      return;
    }

    const nextSourceKeys = store.sourceKeys.filter(
      (sourceKey) => !deletedSet.has(sourceKey)
    );
    if (nextSourceKeys.length === store.sourceKeys.length) {
      return;
    }

    if (nextSourceKeys.length === 0) {
      localStorage.removeItem(key);
      return;
    }

    try {
      localStorage.setItem(
        key,
        JSON.stringify({
          ...store,
          sourceKeys: nextSourceKeys,
        })
      );
    } catch {
      localStorage.removeItem(key);
    }
  });
}

export function pruneLocalEpisodeProgressStorage(
  maxShows = EPISODE_PROGRESS_MAX_SHOWS
) {
  if (!isBrowser()) {
    return;
  }

  const entries = collectEpisodeProgressEntries().sort(
    (a, b) => b.updatedAt - a.updatedAt
  );

  if (entries.length <= maxShows) {
    return;
  }

  entries.slice(maxShows).forEach(({ key }) => {
    localStorage.removeItem(key);
  });
}

export function saveLocalEpisodeProgress(
  contentKey: string | null,
  episodeIndex: number,
  playTime: number,
  totalTime: number,
  sourceKey?: string
) {
  if (
    !isBrowser() ||
    !contentKey ||
    !Number.isFinite(playTime) ||
    playTime <= 0
  ) {
    return;
  }

  const key = getEpisodeProgressStorageKey(contentKey);
  const now = Date.now();
  const currentStore = readEpisodeProgressStore(contentKey);
  const shouldPruneAfterSave = !currentStore;
  const normalizedSourceKey = sourceKey?.trim();
  const mergedSourceKeys = normalizeSourceKeys([
    ...(currentStore?.sourceKeys || []),
    ...(normalizedSourceKey ? [normalizedSourceKey] : []),
  ]);
  const nextStore: LocalEpisodeProgressStore = {
    version: EPISODE_PROGRESS_SCHEMA_VERSION,
    updatedAt: now,
    ...(mergedSourceKeys ? { sourceKeys: mergedSourceKeys } : {}),
    episodes: {
      ...(currentStore?.episodes || {}),
      [String(episodeIndex)]: {
        playTime: Math.floor(playTime),
        totalTime: Number.isFinite(totalTime) && totalTime >= 0 ? Math.floor(totalTime) : 0,
        updatedAt: now,
      },
    },
  };

  const payload = JSON.stringify(nextStore);

  try {
    localStorage.setItem(key, payload);
    if (shouldPruneAfterSave) {
      pruneLocalEpisodeProgressStorage();
    }
  } catch (error) {
    if (!isQuotaExceededError(error)) {
      throw error;
    }

    pruneLocalEpisodeProgressStorage(
      Math.max(10, Math.floor(EPISODE_PROGRESS_MAX_SHOWS / 2))
    );
    localStorage.setItem(key, payload);
    pruneLocalEpisodeProgressStorage();
  }
}
