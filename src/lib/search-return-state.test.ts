import {
  clearPansouReturnSnapshot,
  clearSearchReturnSnapshot,
  clearTVSearchReturnSnapshot,
  compactResultsForStorage,
  computeDesiredViewportOffset,
  consumePansouReturnSnapshot,
  consumeSearchReturnSnapshot,
  consumeTVSearchReturnSnapshot,
  getPageScrollTop,
  hasPendingReturnToSearch,
  mergeRestoredResultsWithCache,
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

    it('falls back to metadata-only snapshot when sessionStorage hits quota on full list', () => {
      const originalSetItem = Storage.prototype.setItem;
      let callCount = 0;
      jest
        .spyOn(Storage.prototype, 'setItem')
        .mockImplementation(function (this: Storage, key: string, val: string) {
          callCount += 1;
          if (callCount === 1) {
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
});
