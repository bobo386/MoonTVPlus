import {
  buildEpisodeProgressContentKey,
  clearLocalEpisodeProgressForDeletedPlayRecords,
  getEpisodeProgressStorageKey,
  loadCrossSourceLocalEpisodeProgress,
  loadLocalEpisodeProgress,
  pruneLocalEpisodeProgressStorage,
  saveLocalEpisodeProgress,
} from '@/lib/episode-progress';

describe('episode-progress', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('isolates local playback progress between different movies from the same search keyword', () => {
    const movieAKey = buildEpisodeProgressContentKey({
      doubanId: 0,
      title: '名侦探柯南：百万美元的五棱星',
      year: '2024',
      searchType: 'movie',
    });
    const movieBKey = buildEpisodeProgressContentKey({
      doubanId: 0,
      title: '名侦探柯南：黑铁的鱼影',
      year: '2024',
      searchType: 'movie',
    });

    expect(movieAKey).not.toBeNull();
    expect(movieBKey).not.toBeNull();
    expect(movieAKey).not.toBe(movieBKey);

    saveLocalEpisodeProgress(movieAKey, 0, 1845, 6600);

    expect(loadLocalEpisodeProgress(movieAKey, 0)).toBe(1845);
    expect(loadLocalEpisodeProgress(movieBKey, 0)).toBeNull();
  });

  it('normalizes unknown and empty year consistently for the same title', () => {
    const unknownYearKey = buildEpisodeProgressContentKey({
      title: '庆余年第二季',
      year: 'unknown',
      searchType: 'tv',
    });
    const emptyYearKey = buildEpisodeProgressContentKey({
      title: '庆余年第二季',
      year: '',
      searchType: 'tv',
    });

    expect(unknownYearKey).toBe(emptyYearKey);
    saveLocalEpisodeProgress(unknownYearKey, 2, 920, 2700);
    expect(loadLocalEpisodeProgress(emptyYearKey, 2)).toBe(920);
  });

  it('keeps Japanese kana and Korean hangul titles distinct when they share a year or digits', () => {
    const animeA = buildEpisodeProgressContentKey({
      title: 'ドラゴンボール 2024',
      year: '2024',
      searchType: 'tv',
    });
    const animeB = buildEpisodeProgressContentKey({
      title: 'ワンピース 2024',
      year: '2024',
      searchType: 'tv',
    });
    const koreanA = buildEpisodeProgressContentKey({
      title: '오징어게임 2',
      year: '2024',
      searchType: 'tv',
    });
    const koreanB = buildEpisodeProgressContentKey({
      title: '더글로리 2',
      year: '2024',
      searchType: 'tv',
    });

    expect(animeA).not.toBe(animeB);
    expect(koreanA).not.toBe(koreanB);
  });

  it('isolates single-episode, special-source, and directplay videos without canonical IDs by source+id', () => {
    const singleA = buildEpisodeProgressContentKey({
      doubanId: 0,
      source: '155zy2.com',
      id: '165570',
      totalEpisodes: 1,
      title: '探花精选',
      year: '2026',
    });
    const singleB = buildEpisodeProgressContentKey({
      doubanId: 0,
      source: '155zy2.com',
      id: '165574',
      totalEpisodes: 1,
      title: '探花精选',
      year: '2026',
    });
    const specialSeriesA = buildEpisodeProgressContentKey({
      doubanId: 0,
      source: '155zy2.com',
      id: '20001',
      totalEpisodes: 6,
      isSpecialSource: true,
      title: '同名合集',
      year: '2026',
    });
    const specialSeriesB = buildEpisodeProgressContentKey({
      doubanId: 0,
      source: '155zy2.com',
      id: '20002',
      totalEpisodes: 6,
      isSpecialSource: true,
      title: '同名合集',
      year: '2026',
    });
    const directA = buildEpisodeProgressContentKey({
      source: 'directplay',
      id: 'abc123',
      title: '直链播放',
    });
    const directB = buildEpisodeProgressContentKey({
      source: 'directplay',
      id: 'xyz789',
      title: '直链播放',
    });

    expect(singleA).toBe('item:155zy2.com+165570');
    expect(singleB).toBe('item:155zy2.com+165574');
    expect(specialSeriesA).toBe('item:155zy2.com+20001');
    expect(specialSeriesB).toBe('item:155zy2.com+20002');
    expect(directA).toBe('item:directplay+abc123');
    expect(directB).toBe('item:directplay+xyz789');

    saveLocalEpisodeProgress(singleA, 0, 1398, 2857, '155zy2.com+165570');
    expect(loadLocalEpisodeProgress(singleB, 0)).toBeNull();
  });

  it('discards legacy unversioned title-based entries poisoned by older builds while keeping douban/tmdb keys', () => {
    const legacyPoisonedKey = getEpisodeProgressStorageKey('探花|2026|');
    const legacyDoubanKey = getEpisodeProgressStorageKey('douban:123456');

    localStorage.setItem(
      legacyPoisonedKey,
      JSON.stringify({
        updatedAt: Date.now(),
        episodes: {
          '0': { playTime: 1398, totalTime: 2857, updatedAt: Date.now() },
        },
      })
    );
    localStorage.setItem(
      legacyDoubanKey,
      JSON.stringify({
        updatedAt: Date.now(),
        episodes: {
          '0': { playTime: 640, totalTime: 2700, updatedAt: Date.now() },
        },
      })
    );

    expect(loadLocalEpisodeProgress('探花|2026|', 0)).toBeNull();
    expect(localStorage.getItem(legacyPoisonedKey)).toBeNull();
    expect(loadLocalEpisodeProgress('douban:123456', 0)).toBe(640);

    // Pruning also sweeps any unvisited legacy title-based entries.
    localStorage.setItem(
      getEpisodeProgressStorageKey('旧搜索词|2026|'),
      JSON.stringify({
        updatedAt: Date.now(),
        episodes: {
          '0': { playTime: 500, totalTime: 1000, updatedAt: Date.now() },
        },
      })
    );
    pruneLocalEpisodeProgressStorage();
    expect(
      localStorage.getItem(getEpisodeProgressStorageKey('旧搜索词|2026|'))
    ).toBeNull();
    expect(localStorage.getItem(legacyDoubanKey)).not.toBeNull();
  });

  it('only resumes cross-source local progress when another source still has an active play record', () => {
    const showKey = buildEpisodeProgressContentKey({
      doubanId: 0,
      source: 'sourceA',
      id: '101',
      totalEpisodes: 24,
      title: '庆余年第二季',
      year: '2024',
      searchType: 'tv',
    });

    saveLocalEpisodeProgress(showKey, 0, 815, 2700, 'sourceA+101');

    // Different item on the SAME source without its own record must NOT resume.
    expect(
      loadCrossSourceLocalEpisodeProgress(showKey, 0, 'sourceA', {
        'sourceA+101': { title: '庆余年第二季' },
      })
    ).toBeNull();

    // Same work opened from a DIFFERENT source while sourceA+101 is active DOES resume.
    expect(
      loadCrossSourceLocalEpisodeProgress(showKey, 0, 'sourceB', {
        'sourceA+101': { title: '庆余年第二季' },
      })
    ).toBe(815);

    // Once sourceA+101 is deleted (even on another device), cross-source resume stops.
    expect(
      loadCrossSourceLocalEpisodeProgress(showKey, 0, 'sourceB', {
        'otherSource+999': { title: '其他剧集' },
      })
    ).toBeNull();

    // Item-scoped keys never resume when their play record is missing.
    const itemKey = buildEpisodeProgressContentKey({
      source: '155zy2.com',
      id: '165570',
      totalEpisodes: 1,
      title: '视频A',
      year: '2026',
    });
    saveLocalEpisodeProgress(itemKey, 0, 1398, 2857, '155zy2.com+165570');
    expect(
      loadCrossSourceLocalEpisodeProgress(itemKey, 0, '155zy2.com', {
        'other+1': { title: '其他' },
      })
    ).toBeNull();
  });

  it('clears local episode progress when play records are deleted', () => {
    const itemKey = buildEpisodeProgressContentKey({
      source: '155zy2.com',
      id: '165570',
      totalEpisodes: 1,
      title: '视频A',
      year: '2026',
    });
    const doubanKey = buildEpisodeProgressContentKey({
      doubanId: 25845392,
      source: 'sourceA',
      id: '1',
      totalEpisodes: 36,
      title: '庆余年',
      year: '2024',
    });

    saveLocalEpisodeProgress(itemKey, 0, 1398, 2857, '155zy2.com+165570');
    saveLocalEpisodeProgress(doubanKey, 0, 420, 2700, 'sourceA+1');
    saveLocalEpisodeProgress(doubanKey, 1, 610, 2700, 'sourceB+2');

    // Deleting itemKey's play record wipes its local progress.
    clearLocalEpisodeProgressForDeletedPlayRecords(['155zy2.com+165570'], {
      'sourceA+1': { title: '庆余年' },
      'sourceB+2': { title: '庆余年' },
    });
    expect(loadLocalEpisodeProgress(itemKey, 0)).toBeNull();
    expect(loadLocalEpisodeProgress(doubanKey, 0)).toBe(420);

    // Deleting one of two sources keeps the shared douban store until all are deleted.
    clearLocalEpisodeProgressForDeletedPlayRecords(['sourceA+1'], {
      'sourceB+2': { title: '庆余年' },
    });
    expect(loadLocalEpisodeProgress(doubanKey, 1)).toBe(610);

    clearLocalEpisodeProgressForDeletedPlayRecords(['sourceB+2'], {
      'unrelated+9': { title: '其他影片' },
    });
    expect(loadLocalEpisodeProgress(doubanKey, 1)).toBeNull();
  });
});
