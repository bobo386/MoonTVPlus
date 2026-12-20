import {
  buildSearchCacheKey,
  clearPansouReturnSnapshot,
  clearSearchReturnSnapshot,
  clearTVSearchReturnSnapshot,
  compactResultsForStorage,
  computeDesiredViewportOffset,
  consumePansouReturnSnapshot,
  consumeSearchReturnSnapshot,
  consumeSearchReturnSnapshotFromIndexedDB,
  consumeTVSearchReturnSnapshot,
  getPageScrollTop,
  getPendingSearchReturnUrl,
  handlePlaybackSearchNavClick,
  hasPendingReturnToSearch,
  mergeRestoredResultsWithCache,
  PANSOU_RETURN_SNAPSHOT_KEY,
  savePansouReturnSnapshot,
  saveSearchReturnSnapshot,
  saveTVSearchReturnSnapshot,
  scrollPageTo,
  SEARCH_RETURN_SNAPSHOT_KEY,
  SearchReturnSnapshot,
} from '@/lib/search-return-state';
import { SearchResult } from '@/lib/types';

function makeMovie(overrides: Partial<SearchResult> = {}): SearchResult {
  return {
    id: '101',
    title: '庆余年第二季',
    poster: 'https://img.example.com/poster.jpg',
    episodes: [
      'https://cdn.example.com/ep1.m3u8',
      'https://cdn.example.com/ep2.m3u8',
      'https://cdn.example.com/ep3.m3u8',
    ],
    episodes_titles: ['第1集', '第2集', '第3集'],
    source: 'dyttzy',
    source_name: '电影天堂',
    year: '2024',
    desc: '古装传奇剧',
    type_name: '国产剧',
    ...overrides,
  };
}

function makeSnapshot(
  overrides: Partial<SearchReturnSnapshot> = {}
): SearchReturnSnapshot {
  return {
    version: 1,
    searchBase: '/search',
    query: '庆余年',
    rawQuery: '庆余年',
    activeTab: 'video',
    privateLibraryOnly: false,
    exactSearch: true,
    viewMode: 'agg',
    resultDisplayMode: 'card',
    filterAll: { source: 'all', title: 'all', year: 'all', yearOrder: 'none' },
    filterAgg: { source: 'all', title: '2024', year: 'all', yearOrder: 'desc' },
    expandedSourceTags: {},
    results: [makeMovie()],
    totalSources: 12,
    completedSources: 8,
    scrollTop: 1840,
    viewportWidth: 1280,
    viewportHeight: 820,
    focusedItemKey: 'agg-庆余年第二季-tv-2024',
    focusedIndex: 17,
    focusedItemOffsetTop: 216,
    savedAt: Date.now(),
    ...overrides,
  };
}

describe('search-return-state', () => {
  beforeEach(() => {
    sessionStorage.clear();
    clearSearchReturnSnapshot();
    clearPansouReturnSnapshot();
    clearTVSearchReturnSnapshot();
    document.body.scrollTop = 0;
    document.documentElement.scrollTop = 0;
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('saveSearchReturnSnapshot & consumeSearchReturnSnapshot', () => {
    it('restores matching snapshot once and consumes it afterwards', () => {
      const saved = makeSnapshot();
      saveSearchReturnSnapshot(saved);

      expect(hasPendingReturnToSearch()).toBe(true);

      const restored = consumeSearchReturnSnapshot({
        searchBase: '/search',
        query: '庆余年',
        activeTab: 'video',
      });

      expect(restored).not.toBeNull();
      expect(restored?.scrollTop).toBe(1840);
      expect(restored?.focusedItemKey).toBe('agg-庆余年第二季-tv-2024');
      expect(restored?.focusedIndex).toBe(17);
      expect(restored?.filterAgg.yearOrder).toBe('desc');
      expect(hasPendingReturnToSearch()).toBe(false);

      const secondRead = consumeSearchReturnSnapshot({
        searchBase: '/search',
        query: '庆余年',
        activeTab: 'video',
      });
      expect(secondRead).toBeNull();
    });

    it('does not consume snapshot when searchBase or query differs', () => {
      saveSearchReturnSnapshot(makeSnapshot({ searchBase: '/under' }));

      const wrongBase = consumeSearchReturnSnapshot({
        searchBase: '/search',
        query: '庆余年',
        activeTab: 'video',
      });
      expect(wrongBase).toBeNull();

      const wrongQuery = consumeSearchReturnSnapshot({
        searchBase: '/under',
        query: '三体',
        activeTab: 'video',
      });
      expect(wrongQuery).toBeNull();

      const matching = consumeSearchReturnSnapshot({
        searchBase: '/under',
        query: '庆余年',
        activeTab: 'video',
      });
      expect(matching?.focusedItemKey).toBe('agg-庆余年第二季-tv-2024');
    });

    it('recovers from sessionStorage after full page reload while preserving episode count', () => {
      const snapshot = makeSnapshot({
        results: [
          makeMovie({
            id: '888',
            episodes: ['u1', 'u2', 'u3', 'u4'],
            episodes_titles: ['第1话', '第2话', '第3话', '第4话'],
          }),
        ],
      });
      saveSearchReturnSnapshot(snapshot);
      const rawJson = sessionStorage.getItem(SEARCH_RETURN_SNAPSHOT_KEY);
      expect(rawJson).toBeTruthy();

      // Simulate full page reload clearing module memory
      clearSearchReturnSnapshot();
      sessionStorage.setItem(SEARCH_RETURN_SNAPSHOT_KEY, rawJson as string);

      const restored = consumeSearchReturnSnapshot({
        searchBase: '/search',
        query: '庆余年',
        activeTab: 'video',
      });

      expect(restored).not.toBeNull();
      expect(restored?.results[0].episodes).toEqual([]);
      expect(restored?.results[0].vod_total).toBe(4);
      expect(restored?.results[0].episodes_titles).toEqual(['第1话']);
    });

    it('evicts stale search_cache_* entries when sessionStorage hits quota so compact results still persist', () => {
      const originalSetItem = Storage.prototype.setItem;
      sessionStorage.setItem(
        'search_cache_旧词',
        JSON.stringify({ updatedAt: 1000, data: 'x'.repeat(2048) })
      );

      jest
        .spyOn(Storage.prototype, 'setItem')
        .mockImplementation(function (this: Storage, key: string, val: string) {
          if (
            key === SEARCH_RETURN_SNAPSHOT_KEY &&
            sessionStorage.getItem('search_cache_旧词') !== null
          ) {
            throw new DOMException('QuotaExceededError');
          }
          return originalSetItem.call(this, key, val);
        });

      saveSearchReturnSnapshot(makeSnapshot({ scrollTop: 3120 }));
      expect(sessionStorage.getItem('search_cache_旧词')).toBeNull();

      const storedRaw = sessionStorage.getItem(SEARCH_RETURN_SNAPSHOT_KEY);
      clearSearchReturnSnapshot();
      sessionStorage.setItem(SEARCH_RETURN_SNAPSHOT_KEY, storedRaw as string);

      const restored = consumeSearchReturnSnapshot({
        searchBase: '/search',
        query: '庆余年',
        activeTab: 'video',
      });

      expect(restored?.scrollTop).toBe(3120);
      expect(restored?.results).toHaveLength(1);

      jest.restoreAllMocks();
    });

    it('falls back to tier-2 ultra-compact (omitDesc) when tier-1 with desc exceeds quota', () => {
      const originalSetItem = Storage.prototype.setItem;
      const longDesc = '剧情简介'.repeat(40);
      jest
        .spyOn(Storage.prototype, 'setItem')
        .mockImplementation(function (this: Storage, key: string, val: string) {
          if (key === SEARCH_RETURN_SNAPSHOT_KEY && val.includes('剧情简介')) {
            throw new DOMException('QuotaExceededError');
          }
          return originalSetItem.call(this, key, val);
        });

      saveSearchReturnSnapshot(
        makeSnapshot({
          scrollTop: 1980,
          results: [
            makeMovie({
              desc: longDesc,
              lines: [
                {
                  name: '线路1',
                  episodes: ['u1', 'u2'],
                  episodes_titles: ['第1集', '第2集'],
                },
              ],
            }),
          ],
        })
      );

      const storedRaw = sessionStorage.getItem(SEARCH_RETURN_SNAPSHOT_KEY);
      clearSearchReturnSnapshot();
      sessionStorage.setItem(SEARCH_RETURN_SNAPSHOT_KEY, storedRaw as string);

      const restored = consumeSearchReturnSnapshot({
        searchBase: '/search',
        query: '庆余年',
        activeTab: 'video',
      });

      expect(restored?.scrollTop).toBe(1980);
      expect(restored?.results).toHaveLength(1);
      expect(restored?.results[0].desc).toBeUndefined();
      expect(restored?.results[0].lines).toBeUndefined();

      jest.restoreAllMocks();
    });

    it('evicts stale caches incrementally and preserves special/private current query cache across tier fallback', () => {
      const originalSetItem = Storage.prototype.setItem;
      const currentCacheKey = buildSearchCacheKey('庆余年', {
        isSpecial: true,
        privateLibraryOnly: true,
      });
      expect(currentCacheKey).toBe('search_cache_庆余年_special_private');

      sessionStorage.setItem(
        'search_cache_最旧词',
        JSON.stringify({ updatedAt: 100, data: 'old' })
      );
      sessionStorage.setItem(
        'search_cache_较新词',
        JSON.stringify({ updatedAt: 500, data: 'newer' })
      );
      sessionStorage.setItem(
        currentCacheKey,
        JSON.stringify({ updatedAt: 900, status: 'complete', results: [] })
      );

      jest
        .spyOn(Storage.prototype, 'setItem')
        .mockImplementation(function (this: Storage, key: string, val: string) {
          if (key === SEARCH_RETURN_SNAPSHOT_KEY) {
            if (val.includes('剧情简介')) {
              throw new DOMException('QuotaExceededError');
            }
            if (sessionStorage.getItem('search_cache_最旧词') !== null) {
              throw new DOMException('QuotaExceededError');
            }
          }
          return originalSetItem.call(this, key, val);
        });

      saveSearchReturnSnapshot(
        makeSnapshot({
          searchBase: '/under',
          privateLibraryOnly: true,
          results: [makeMovie({ desc: '剧情简介'.repeat(20) })],
        })
      );

      // Oldest stale cache evicted, newer cache and current special/private cache preserved
      expect(sessionStorage.getItem('search_cache_最旧词')).toBeNull();
      expect(sessionStorage.getItem('search_cache_较新词')).not.toBeNull();
      expect(sessionStorage.getItem(currentCacheKey)).not.toBeNull();

      jest.restoreAllMocks();
    });

    it('falls back to metadata-only snapshot when sessionStorage hits quota on all non-empty result tiers', () => {
      const originalSetItem = Storage.prototype.setItem;
      jest
        .spyOn(Storage.prototype, 'setItem')
        .mockImplementation(function (this: Storage, key: string, val: string) {
          if (key === SEARCH_RETURN_SNAPSHOT_KEY && val.includes('"id":"101"')) {
            throw new DOMException('QuotaExceededError');
          }
          return originalSetItem.call(this, key, val);
        });

      saveSearchReturnSnapshot(makeSnapshot({ scrollTop: 2560 }));
      const storedRaw = sessionStorage.getItem(SEARCH_RETURN_SNAPSHOT_KEY);
      clearSearchReturnSnapshot();
      sessionStorage.setItem(SEARCH_RETURN_SNAPSHOT_KEY, storedRaw as string);

      const restored = consumeSearchReturnSnapshot({
        searchBase: '/search',
        query: '庆余年',
        activeTab: 'video',
      });

      expect(restored?.scrollTop).toBe(2560);
      expect(restored?.results).toEqual([]);

      jest.restoreAllMocks();
    });

    it('supports allowRemountGrace for React double-mount transitions without affecting standard single-consume', () => {
      saveSearchReturnSnapshot(makeSnapshot({ scrollTop: 1480 }));

      const first = consumeSearchReturnSnapshot(
        {
          searchBase: '/search',
          query: '庆余年',
          activeTab: 'video',
        },
        { allowRemountGrace: true }
      );
      expect(first?.scrollTop).toBe(1480);

      const secondWithGrace = consumeSearchReturnSnapshot(
        {
          searchBase: '/search',
          query: '庆余年',
          activeTab: 'video',
        },
        { allowRemountGrace: true }
      );
      expect(secondWithGrace?.scrollTop).toBe(1480);

      const withoutGrace = consumeSearchReturnSnapshot({
        searchBase: '/search',
        query: '庆余年',
        activeTab: 'video',
      });
      expect(withoutGrace).toBeNull();
    });

    it('builds pending return URLs across video search, special entry, pansou, and source-search', () => {
      expect(getPendingSearchReturnUrl()).toBeNull();

      saveSearchReturnSnapshot(
        makeSnapshot({
          searchBase: '/search',
          query: '凡人修仙传',
          rawQuery: '凡人修仙传',
          activeTab: 'video',
        })
      );
      expect(getPendingSearchReturnUrl()).toBe(
        `/search?q=${encodeURIComponent('凡人修仙传')}&type=video`
      );

      saveSearchReturnSnapshot(
        makeSnapshot({
          searchBase: '/under',
          query: '测试词',
          rawQuery: '测试词',
          activeTab: 'video',
        })
      );
      expect(getPendingSearchReturnUrl()).toBe(
        `/under?q=${encodeURIComponent('测试词')}`
      );

      clearSearchReturnSnapshot();
      sessionStorage.setItem('source_search_state', '{"q":"abc"}');
      expect(getPendingSearchReturnUrl()).toBe('/source-search');
      expect(getPendingSearchReturnUrl({ includeSourceSearch: false })).toBeNull();
    });

    it('enforces TTL for pansou and source-search snapshots and prevents Search nav from hijacking to source-search', () => {
      const expiredAt = Date.now() - 31 * 60 * 1000;
      sessionStorage.setItem(
        PANSOU_RETURN_SNAPSHOT_KEY,
        JSON.stringify({
          version: 1,
          keyword: '过期网盘',
          cloudTypesKey: '',
          results: { total: 0, merged_by_type: {} },
          selectedType: 'all',
          scrollTop: 0,
          focusedLinkUrl: null,
          focusedOffsetTop: null,
          savedAt: expiredAt,
        })
      );
      expect(hasPendingReturnToSearch()).toBe(false);
      expect(sessionStorage.getItem(PANSOU_RETURN_SNAPSHOT_KEY)).toBeNull();

      sessionStorage.setItem(
        'source_search_state',
        JSON.stringify({ videos: [], savedAt: expiredAt })
      );
      expect(hasPendingReturnToSearch()).toBe(false);
      expect(getPendingSearchReturnUrl()).toBeNull();
      expect(sessionStorage.getItem('source_search_state')).toBeNull();

      // Fresh source_search_state is returned by Back fallback, NOT by Search nav button
      sessionStorage.setItem(
        'source_search_state',
        JSON.stringify({ videos: [makeMovie()], savedAt: Date.now() })
      );
      const push = jest.fn();
      const preventDefault = jest.fn();
      const interceptedForSourceSearch = handlePlaybackSearchNavClick(
        {
          metaKey: false,
          ctrlKey: false,
          shiftKey: false,
          altKey: false,
          button: 0,
          preventDefault,
        },
        '/play',
        push
      );
      expect(interceptedForSourceSearch).toBe(false);
      expect(push).not.toHaveBeenCalled();

      // Fresh video search snapshot intercepts plain click on /play but not with modifier keys
      saveSearchReturnSnapshot(makeSnapshot({ query: '三体', rawQuery: '三体' }));
      const interceptedWithMeta = handlePlaybackSearchNavClick(
        {
          metaKey: true,
          ctrlKey: false,
          shiftKey: false,
          altKey: false,
          button: 0,
          preventDefault,
        },
        '/play',
        push
      );
      expect(interceptedWithMeta).toBe(false);

      const intercepted = handlePlaybackSearchNavClick(
        {
          metaKey: false,
          ctrlKey: false,
          shiftKey: false,
          altKey: false,
          button: 0,
          preventDefault,
        },
        '/play',
        push
      );
      expect(intercepted).toBe(true);
      expect(preventDefault).toHaveBeenCalledTimes(1);
      expect(push).toHaveBeenCalledWith(
        `/search?q=${encodeURIComponent('三体')}&type=video`
      );
    });

    it('discards expired snapshots past TTL', () => {
      saveSearchReturnSnapshot(
        makeSnapshot({ savedAt: Date.now() - 31 * 60 * 1000 })
      );

      expect(hasPendingReturnToSearch()).toBe(false);
      expect(
        consumeSearchReturnSnapshot({
          searchBase: '/search',
          query: '庆余年',
          activeTab: 'video',
        })
      ).toBeNull();
    });
  });

  describe('mergeRestoredResultsWithCache', () => {
    it('keeps snapshot streaming order intact while appending new cached items and backfilling episodes', () => {
      const itemC = makeMovie({ source: 's3', id: 'c', title: 'C' });
      const itemA = makeMovie({ source: 's1', id: 'a', title: 'A' });
      const itemB = makeMovie({ source: 's2', id: 'b', title: 'B' });
      const itemD = makeMovie({ source: 's4', id: 'd', title: 'D' });

      const compactedSnapshot = compactResultsForStorage([itemC, itemA, itemB]);
      const fullCacheInDifferentOrder = [itemA, itemD, itemB, itemC];

      const merged = mergeRestoredResultsWithCache(
        compactedSnapshot,
        fullCacheInDifferentOrder
      );

      expect(merged.map((item) => `${item.source}:${item.id}`)).toEqual([
        's3:c',
        's1:a',
        's2:b',
        's4:d',
      ]);
      expect(merged[0].episodes.length).toBe(3);
    });
  });

  describe('computeDesiredViewportOffset & scroll helpers', () => {
    it('preserves exact visible card offset on desktop and clamps mobile fixed bars', () => {
      expect(computeDesiredViewportOffset(210, 900, 1440)).toBe(210);
      expect(computeDesiredViewportOffset(180, 844, 390)).toBe(180);
      // Clamped below 48px mobile fixed header
      expect(computeDesiredViewportOffset(12, 844, 390)).toBe(64);
      // Clamped above mobile bottom navigation bar
      expect(computeDesiredViewportOffset(810, 844, 390)).toBe(704);
    });

    it('reads and writes document.body.scrollTop as well as documentElement', () => {
      window.scrollTo = jest.fn();
      scrollPageTo(1420.4);

      expect(document.body.scrollTop).toBe(1420);
      expect(document.documentElement.scrollTop).toBe(1420);
      expect(getPageScrollTop()).toBe(1420);
    });
  });

  describe('Pansou & TV search snapshots', () => {
    it('saves and consumes Pansou netdisk search snapshot matching keyword and cloudTypes', () => {
      savePansouReturnSnapshot({
        version: 1,
        keyword: '流浪地球',
        cloudTypesKey: 'baidu,quark',
        results: { total: 1, merged_by_type: { quark: [] } },
        selectedType: 'quark',
        scrollTop: 640,
        focusedLinkUrl: 'https://pan.quark.cn/s/abc',
        focusedOffsetTop: 160,
        savedAt: Date.now(),
      });

      expect(hasPendingReturnToSearch()).toBe(true);
      const restored = consumePansouReturnSnapshot({
        keyword: '流浪地球',
        cloudTypes: ['quark', 'baidu'],
      });
      expect(restored?.selectedType).toBe('quark');
      expect(restored?.scrollTop).toBe(640);
    });

    it('saves and consumes TV search snapshot', () => {
      saveTVSearchReturnSnapshot({
        version: 1,
        searched: '繁花',
        results: [makeMovie({ title: '繁花' })],
        focusedItemKey: '繁花-tv-2023',
        scrollTop: 520,
        savedAt: Date.now(),
      });

      const restored = consumeTVSearchReturnSnapshot();
      expect(restored?.searched).toBe('繁花');
      expect(restored?.focusedItemKey).toBe('繁花-tv-2023');
      expect(consumeTVSearchReturnSnapshot()).toBeNull();
    });
  });

  describe('IndexedDB fallback & remount grace', () => {
    const originalIndexedDB = (globalThis as Record<string, unknown>).indexedDB;

    function installMockIndexedDB(options?: { abortRead?: boolean }) {
      const storeMap = new Map<string, unknown>();
      let closeCount = 0;

      const mockIDB = {
        open: () => {
          const openReq: Record<string, unknown> = {};
          const db = {
            objectStoreNames: { contains: () => true },
            createObjectStore: jest.fn(),
            close: () => {
              closeCount += 1;
            },
            transaction: () => {
              const tx: Record<string, unknown> = {};
              const objectStore = () => ({
                put: (value: unknown, key: string) => {
                  storeMap.set(key, value);
                  queueMicrotask(() => {
                    (tx.oncomplete as (() => void) | undefined)?.();
                  });
                },
                delete: (key: string) => {
                  storeMap.delete(key);
                  queueMicrotask(() => {
                    (tx.oncomplete as (() => void) | undefined)?.();
                  });
                },
                get: (key: string) => {
                  const getReq: Record<string, unknown> = {};
                  queueMicrotask(() => {
                    if (options?.abortRead) {
                      (tx.onabort as (() => void) | undefined)?.();
                      return;
                    }
                    getReq.result = storeMap.get(key);
                    (getReq.onsuccess as (() => void) | undefined)?.();
                    queueMicrotask(() => {
                      (tx.oncomplete as (() => void) | undefined)?.();
                    });
                  });
                  return getReq;
                },
              });
              tx.objectStore = objectStore;
              return tx;
            },
          };
          openReq.result = db;
          queueMicrotask(() => {
            (openReq.onsuccess as (() => void) | undefined)?.();
          });
          return openReq;
        },
      };

      Object.defineProperty(globalThis, 'indexedDB', {
        configurable: true,
        writable: true,
        value: mockIDB,
      });

      return {
        storeMap,
        getCloseCount: () => closeCount,
      };
    }

    afterEach(() => {
      Object.defineProperty(globalThis, 'indexedDB', {
        configurable: true,
        writable: true,
        value: originalIndexedDB,
      });
    });

    it('hydrates full snapshot from IndexedDB across concurrent StrictMode remounts', async () => {
      installMockIndexedDB();

      const originalSetItem = Storage.prototype.setItem;
      jest
        .spyOn(Storage.prototype, 'setItem')
        .mockImplementation(function (this: Storage, key: string, val: string) {
          if (key === SEARCH_RETURN_SNAPSHOT_KEY && val.includes('"id":"101"')) {
            throw new DOMException('QuotaExceededError');
          }
          return originalSetItem.call(this, key, val);
        });

      saveSearchReturnSnapshot(makeSnapshot({ scrollTop: 2800 }));
      const storedMetaRaw = sessionStorage.getItem(SEARCH_RETURN_SNAPSHOT_KEY);

      // Simulate full MPA reload clearing in-memory snapshot while keeping IDB & sessionStorage metadata
      clearSearchReturnSnapshot({ keepRemountGrace: true });
      sessionStorage.setItem(SEARCH_RETURN_SNAPSHOT_KEY, storedMetaRaw as string);

      const meta = consumeSearchReturnSnapshot(
        { searchBase: '/search', query: '庆余年', activeTab: 'video' },
        { allowRemountGrace: true }
      );
      expect(meta?.results).toEqual([]);

      // Simulate React 18 StrictMode firing two back-to-back IDB hydration calls
      const [firstHydration, secondHydration] = await Promise.all([
        consumeSearchReturnSnapshotFromIndexedDB(
          { searchBase: '/search', query: '庆余年', activeTab: 'video' },
          { allowRemountGrace: true }
        ),
        consumeSearchReturnSnapshotFromIndexedDB(
          { searchBase: '/search', query: '庆余年', activeTab: 'video' },
          { allowRemountGrace: true }
        ),
      ]);

      expect(firstHydration?.results).toHaveLength(1);
      expect(secondHydration?.results).toHaveLength(1);
      expect(secondHydration?.scrollTop).toBe(2800);

      // Without grace window, IDB has already been consumed and returns null
      const thirdWithoutGrace = await consumeSearchReturnSnapshotFromIndexedDB({
        searchBase: '/search',
        query: '庆余年',
        activeTab: 'video',
      });
      expect(thirdWithoutGrace).toBeNull();

      jest.restoreAllMocks();
    });

    it('serializes save followed by clear so delete always wins over prior write', async () => {
      const { storeMap } = installMockIndexedDB();

      saveSearchReturnSnapshot(makeSnapshot({ scrollTop: 1200 }));
      clearSearchReturnSnapshot();

      const restored = await consumeSearchReturnSnapshotFromIndexedDB({
        searchBase: '/search',
        query: '庆余年',
        activeTab: 'video',
      });
      expect(restored).toBeNull();
      expect(storeMap.size).toBe(0);
    });

    it('resolves null and closes DB handle when IndexedDB transaction aborts', async () => {
      const { getCloseCount } = installMockIndexedDB({ abortRead: true });

      const restored = await consumeSearchReturnSnapshotFromIndexedDB({
        searchBase: '/search',
        query: '庆余年',
        activeTab: 'video',
      });
      expect(restored).toBeNull();
      expect(getCloseCount()).toBeGreaterThanOrEqual(1);
    });
  });
});
