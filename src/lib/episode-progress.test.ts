import {
  buildEpisodeProgressContentKey,
  loadLocalEpisodeProgress,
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
});
