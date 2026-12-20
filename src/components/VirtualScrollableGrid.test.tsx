import { act, render } from '@testing-library/react';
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

  it('does not attach outer or nested refs, data-search-item-key, or data-testid in hidden measureGrid', () => {
    const registeredNodes = new Map<string, HTMLElement>();
    const nestedNodes = new Map<string, HTMLElement>();
    const refAttachCounts = new Map<string, number>();

    const items = Array.from({ length: 120 }, (_, index) => (
      <div
        key={`card-${index}`}
        ref={(el) => {
          if (el) {
            registeredNodes.set(`key-${index}`, el);
            refAttachCounts.set(
              `key-${index}`,
              (refAttachCounts.get(`key-${index}`) || 0) + 1
            );
          }
        }}
        data-search-item-key={`key-${index}`}
        data-testid={`card-${index}`}
        style={{ pointerEvents: 'auto' }}
      >
        <span
          ref={(el) => {
            if (el) nestedNodes.set(`nested-${index}`, el);
          }}
        >
          Card {index}
        </span>
      </div>
    ));

    const { container, getAllByTestId } = render(
      <VirtualScrollableGrid
        gridClassName='grid grid-cols-6'
        minItemWidth={180}
        maxContentWidth={1200}
        initialTargetIndex={60}
        initialTargetOffsetTop={120}
        initialScrollTop={3200}
      >
        {items}
      </VirtualScrollableGrid>
    );

    // Item 0 is rendered in measureGrid (first 24 items) but NOT in visible slice:
    // neither outer nor nested refs should ever fire for it.
    expect(registeredNodes.get('key-0')).toBeUndefined();
    expect(nestedNodes.get('nested-0')).toBeUndefined();
    expect(refAttachCounts.get('key-0')).toBeUndefined();
    expect(
      container.querySelectorAll('[data-search-item-key="key-0"]')
    ).toHaveLength(0);

    // Visible target item should mount once with both outer & nested refs attached
    expect(getAllByTestId('card-60')).toHaveLength(1);
    expect(
      container.querySelectorAll('[data-search-item-key="key-60"]')
    ).toHaveLength(1);
    expect(refAttachCounts.get('key-60')).toBe(1);
    expect(
      registeredNodes.get('key-60')?.closest('[data-virtual-measure-item]')
    ).toBeNull();
    expect(nestedNodes.get('nested-60')).toBeDefined();

    const measureWrapper = container
      .querySelector('[data-virtual-measure-item]')
      ?.closest('[aria-hidden="true"]') as HTMLElement | null;
    expect(measureWrapper?.style.visibility).toBe('hidden');
    expect(measureWrapper?.style.pointerEvents).toBe('none');
  });

  it('ignores non-document descendant scroll events captured on document', () => {
    const rafSpy = jest
      .spyOn(window, 'requestAnimationFrame')
      .mockImplementation(() => 1);

    const items = Array.from({ length: 180 }, (_, index) => (
      <div key={`card-${index}`} data-testid={`card-${index}`}>
        Card {index}
      </div>
    ));

    const { getByTestId } = render(
      <div>
        <div data-testid='unrelated-scroller' />
        <VirtualScrollableGrid
          gridClassName='grid grid-cols-6'
          minItemWidth={180}
          maxContentWidth={1200}
        >
          {items}
        </VirtualScrollableGrid>
      </div>
    );

    rafSpy.mockClear();

    act(() => {
      getByTestId('unrelated-scroller').dispatchEvent(
        new Event('scroll', { bubbles: false })
      );
    });
    expect(rafSpy).not.toHaveBeenCalled();

    act(() => {
      document.body.dispatchEvent(new Event('scroll', { bubbles: false }));
    });
    expect(rafSpy).toHaveBeenCalledTimes(1);

    jest.restoreAllMocks();
  });

  it('updates virtual slice when non-bubbling scroll event fires on document.body (WebKit)', () => {
    const rafQueue: FrameRequestCallback[] = [];
    jest
      .spyOn(window, 'requestAnimationFrame')
      .mockImplementation((cb: FrameRequestCallback) => {
        rafQueue.push(cb);
        return rafQueue.length;
      });

    const items = Array.from({ length: 180 }, (_, index) => (
      <div key={`card-${index}`} data-testid={`card-${index}`}>
        Card {index}
      </div>
    ));

    const { container, queryByTestId } = render(
      <VirtualScrollableGrid
        gridClassName='grid grid-cols-6'
        minItemWidth={180}
        maxContentWidth={1200}
      >
        {items}
      </VirtualScrollableGrid>
    );

    const gridRoot = container.firstElementChild as HTMLElement;
    jest.spyOn(gridRoot, 'getBoundingClientRect').mockImplementation(() => ({
      top: 120 - document.body.scrollTop,
      bottom: 10000 - document.body.scrollTop,
      left: 0,
      right: 1200,
      width: 1200,
      height: 9880,
      x: 0,
      y: 120 - document.body.scrollTop,
      toJSON: () => ({}),
    }));

    expect(queryByTestId('card-120')).toBeNull();

    act(() => {
      document.body.scrollTop = 6400;
      document.body.dispatchEvent(new Event('scroll', { bubbles: false }));
      while (rafQueue.length > 0) {
        const next = rafQueue.shift();
        next?.(16);
      }
    });

    expect(queryByTestId('card-120')).not.toBeNull();
    jest.restoreAllMocks();
  });

  it('never wedges RAF scheduling when children stream in while a scroll/resize frame is pending', () => {
    const rafCallbacks = new Map<number, FrameRequestCallback>();
    let nextId = 1;
    jest
      .spyOn(window, 'requestAnimationFrame')
      .mockImplementation((cb: FrameRequestCallback) => {
        const id = nextId++;
        rafCallbacks.set(id, cb);
        return id;
      });
    jest
      .spyOn(window, 'cancelAnimationFrame')
      .mockImplementation((id: number) => {
        rafCallbacks.delete(id);
      });

    const makeItems = (count: number) =>
      Array.from({ length: count }, (_, index) => (
        <div key={`card-${index}`} data-testid={`card-${index}`}>
          Card {index}
        </div>
      ));

    const { container, rerender, queryByTestId } = render(
      <VirtualScrollableGrid
        gridClassName='grid grid-cols-6'
        minItemWidth={180}
        maxContentWidth={1200}
        overscanRows={3}
      >
        {makeItems(130)}
      </VirtualScrollableGrid>
    );

    const gridRoot = container.firstElementChild as HTMLElement;
    jest.spyOn(gridRoot, 'getBoundingClientRect').mockImplementation(() => ({
      top: 120 - document.body.scrollTop,
      bottom: 15000 - document.body.scrollTop,
      left: 0,
      right: 1200,
      width: 1200,
      height: 14880,
      x: 0,
      y: 120 - document.body.scrollTop,
      toJSON: () => ({}),
    }));

    // Queue a pending RAF before streaming update + config update triggers effect cleanup
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(rafCallbacks.size).toBe(1);

    // Rerender with more streamed items AND updated overscanRows (triggers effect cleanup while RAF is pending)
    rerender(
      <VirtualScrollableGrid
        gridClassName='grid grid-cols-6'
        minItemWidth={180}
        maxContentWidth={1200}
        overscanRows={2}
      >
        {makeItems(200)}
      </VirtualScrollableGrid>
    );

    // Now scroll deep into the list and flush RAF
    act(() => {
      document.body.scrollTop = 6400;
      document.body.dispatchEvent(new Event('scroll', { bubbles: false }));
      for (const [id, cb] of Array.from(rafCallbacks.entries())) {
        rafCallbacks.delete(id);
        cb(32);
      }
    });

    expect(queryByTestId('card-120')).not.toBeNull();
    jest.restoreAllMocks();
  });
});
