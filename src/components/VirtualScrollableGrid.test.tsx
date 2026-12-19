import { render } from '@testing-library/react';
import React from 'react';

import VirtualScrollableGrid from '@/components/VirtualScrollableGrid';

describe('VirtualScrollableGrid restoration', () => {
  beforeEach(() => {
    document.body.scrollTop = 0;
    document.documentElement.scrollTop = 0;
    window.scrollTo = jest.fn();
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: 1200,
    });
    Object.defineProperty(window, 'innerHeight', {
      configurable: true,
      writable: true,
      value: 800,
    });
  });

  it('mounts target row slice and restores scrollTop before user scroll on large virtualized lists', () => {
    const items = Array.from({ length: 180 }, (_, index) => (
      <div key={`card-${index}`} data-testid={`card-${index}`}>
        Card {index}
      </div>
    ));

    const { queryByTestId } = render(
      <VirtualScrollableGrid
        gridClassName='grid grid-cols-6'
        minItemWidth={180}
        maxContentWidth={1200}
        initialTargetIndex={96}
        initialTargetOffsetTop={120}
        initialScrollTop={5000}
      >
        {items}
      </VirtualScrollableGrid>
    );

    expect(queryByTestId('card-96')).not.toBeNull();
    expect(document.body.scrollTop).toBeGreaterThan(0);
  });
});
