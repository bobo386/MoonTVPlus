'use client';

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { getPageScrollTop, scrollPageTo } from '@/lib/search-return-state';

interface VirtualScrollableGridProps {
  children: React.ReactNode[];
  gridClassName: string;
  /** extra rows rendered above/below viewport */
  overscanRows?: number;
  /** < 640px columns */
  mobileColumns?: number;
  /** >= 640px min card width (px) to derive columns */
  minItemWidth?: number;
  /** >= 640px max content width (px) to derive columns */
  maxContentWidth?: number;
  /** Optional index of item to mount & scroll into view before first paint */
  initialTargetIndex?: number | null;
  /** Desired viewport offset (px) for initialTargetIndex */
  initialTargetOffsetTop?: number | null;
  /** Optional saved scrollTop to restore when returning from playback */
  initialScrollTop?: number | null;
}

const clamp = (n: number, min: number, max: number) =>
  Math.min(max, Math.max(min, n));

const DEFAULT_ROW_HEIGHT = 320;
const MAX_MEASURE_ITEMS = 24;
const SAME_ROW_TOLERANCE = 1;

const useIsomorphicLayoutEffect =
  typeof window === 'undefined' ? useEffect : useLayoutEffect;

interface LayoutMetrics {
  columns: number;
  rowHeight: number;
  totalRows: number;
}

const parsePixelValue = (value?: string) => {
  const parsed = Number.parseFloat(value ?? '');
  return Number.isFinite(parsed) ? parsed : 0;
};

function sanitizeMeasureChild(node: React.ReactNode): React.ReactNode {
  if (Array.isArray(node)) {
    return node.map((item) => sanitizeMeasureChild(item));
  }
  if (!React.isValidElement(node)) {
    return node;
  }
  const element = node as React.ReactElement<Record<string, unknown>>;
  const hasChildren =
    element.props != null &&
    Object.prototype.hasOwnProperty.call(element.props, 'children');
  const sanitizedChildren = hasChildren
    ? sanitizeMeasureChild(element.props.children as React.ReactNode)
    : undefined;

  if (element.type === React.Fragment) {
    return hasChildren
      ? React.cloneElement(element, undefined, sanitizedChildren)
      : element;
  }

  // React.cloneElement ignores `ref: undefined` and preserves the original ref;
  // pass `ref: null` explicitly so hidden measure nodes never attach refs.
  const overrideProps: Record<string, unknown> = {
    ref: null,
    'data-search-item-key': undefined,
    'data-testid': undefined,
  };
  return hasChildren
    ? React.cloneElement(element, overrideProps, sanitizedChildren)
    : React.cloneElement(element, overrideProps);
}

export default function VirtualScrollableGrid({
  children,
  gridClassName,
  overscanRows = 3,
  mobileColumns = 3,
  minItemWidth = 176,
  maxContentWidth = 1400,
  initialTargetIndex = null,
  initialTargetOffsetTop = null,
  initialScrollTop = null,
}: VirtualScrollableGridProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const measureGridRef = useRef<HTMLDivElement>(null);
  const childrenRef = useRef(children);
  const rafRef = useRef<number | null>(null);
  const needsMeasureRef = useRef(true);
  const restoredInitialRef = useRef(false);
  const pendingScrollTopRef = useRef<number | null>(null);

  childrenRef.current = children;

  const computeFallbackColumns = () => {
    if (typeof window === 'undefined') return Math.max(1, mobileColumns);
    if (window.innerWidth < 640) return Math.max(1, mobileColumns);

    const measuredClientWidth = containerRef.current?.clientWidth || 0;
    const containerWidth = Math.min(
      measuredClientWidth > 0
        ? measuredClientWidth
        : Math.max(320, window.innerWidth - 32),
      maxContentWidth
    );

    return Math.max(
      1,
      Math.max(mobileColumns, Math.floor(containerWidth / minItemWidth))
    );
  };

  const [layout, setLayout] = useState<LayoutMetrics>(() => {
    const cols = computeFallbackColumns();
    return {
      columns: cols,
      rowHeight: DEFAULT_ROW_HEIGHT,
      totalRows: Math.ceil(children.length / cols),
    };
  });
  const layoutRef = useRef<LayoutMetrics>(layout);

  const [range, setRange] = useState(() => {
    const cols = Math.max(1, layout.columns);
    const totalRows = Math.ceil(children.length / cols);
    if (totalRows <= 0) {
      return { startRow: 0, endRow: 0 };
    }
    if (
      initialTargetIndex != null &&
      initialTargetIndex >= 0 &&
      initialTargetIndex < children.length
    ) {
      const targetRow = Math.floor(initialTargetIndex / cols);
      const startRow = clamp(targetRow - overscanRows - 1, 0, totalRows - 1);
      const endRow = clamp(
        targetRow + overscanRows + 3,
        startRow,
        totalRows - 1
      );
      return { startRow, endRow };
    }
    if (initialScrollTop != null && initialScrollTop > 0) {
      const approxRow = Math.floor(initialScrollTop / DEFAULT_ROW_HEIGHT);
      const startRow = clamp(approxRow - overscanRows - 1, 0, totalRows - 1);
      const endRow = clamp(
        approxRow + overscanRows + 4,
        startRow,
        totalRows - 1
      );
      return { startRow, endRow };
    }
    return {
      startRow: 0,
      endRow: Math.min(totalRows - 1, overscanRows * 2),
    };
  });

  const readLayout = (): LayoutMetrics => {
    const currentChildren = childrenRef.current;

    if (currentChildren.length === 0) {
      return {
        columns: Math.max(1, mobileColumns),
        rowHeight: DEFAULT_ROW_HEIGHT,
        totalRows: 0,
      };
    }

    const measureGrid = measureGridRef.current;
    const measureItems = measureGrid
      ? Array.from(
          measureGrid.querySelectorAll<HTMLElement>(
            '[data-virtual-measure-item]'
          )
        )
      : [];

    let columns = computeFallbackColumns();
    let rowHeight = DEFAULT_ROW_HEIGHT;

    if (measureItems.length > 0) {
      const firstRect = measureItems[0].getBoundingClientRect();
      if (firstRect.width > 0 && firstRect.height > 0) {
        const firstTop = measureItems[0].offsetTop;
        let detectedColumns = 0;
        let nextRowTop: number | null = null;

        for (const item of measureItems) {
          if (Math.abs(item.offsetTop - firstTop) <= SAME_ROW_TOLERANCE) {
            detectedColumns += 1;
            continue;
          }

          nextRowTop = item.offsetTop;
          break;
        }

        if (detectedColumns > 0) {
          columns = Math.max(1, detectedColumns);
        }

        const rowGap = measureGrid
          ? parsePixelValue(window.getComputedStyle(measureGrid).rowGap)
          : 0;

        if (nextRowTop != null && nextRowTop > firstTop) {
          rowHeight = Math.max(120, Math.round(nextRowTop - firstTop));
        } else {
          rowHeight = Math.max(120, Math.round(firstRect.height + rowGap));
        }
      }
    }

    return {
      columns,
      rowHeight,
      totalRows: Math.ceil(currentChildren.length / Math.max(1, columns)),
    };
  };

  const computeRangeAtScrollTop = (
    nextLayout: LayoutMetrics,
    targetScrollTop?: number
  ) => {
    if (nextLayout.totalRows <= 0 || typeof window === 'undefined') {
      return { startRow: 0, endRow: 0 };
    }

    const el = containerRef.current;
    if (!el || nextLayout.rowHeight <= 0) {
      return {
        startRow: 0,
        endRow: Math.min(nextLayout.totalRows - 1, overscanRows * 2),
      };
    }

    const currentScrollTop = getPageScrollTop();
    const containerTop = el.getBoundingClientRect().top + currentScrollTop;
    const effectiveScrollTop =
      targetScrollTop != null ? targetScrollTop : currentScrollTop;
    const viewportBottom = effectiveScrollTop + window.innerHeight;

    const startRow =
      Math.floor((effectiveScrollTop - containerTop) / nextLayout.rowHeight) -
      overscanRows;
    const endRow =
      Math.ceil((viewportBottom - containerTop) / nextLayout.rowHeight) +
      overscanRows;

    const clampedStart = clamp(
      startRow,
      0,
      Math.max(0, nextLayout.totalRows - 1)
    );
    const clampedEnd = clamp(
      endRow,
      clampedStart,
      Math.max(0, nextLayout.totalRows - 1)
    );

    return { startRow: clampedStart, endRow: clampedEnd };
  };

  const syncRange = (nextLayout: LayoutMetrics, targetScrollTop?: number) => {
    const nextRange = computeRangeAtScrollTop(nextLayout, targetScrollTop);
    setRange((prev) => {
      if (
        prev.startRow === nextRange.startRow &&
        prev.endRow === nextRange.endRow
      ) {
        return prev;
      }

      return nextRange;
    });
  };

  const syncMeasuredLayout = (targetScrollTop?: number) => {
    const nextLayout = readLayout();
    layoutRef.current = nextLayout;

    setLayout((prev) => {
      if (
        prev.columns === nextLayout.columns &&
        prev.rowHeight === nextLayout.rowHeight &&
        prev.totalRows === nextLayout.totalRows
      ) {
        return prev;
      }

      return nextLayout;
    });

    syncRange(nextLayout, targetScrollTop);
  };

  const scheduleUpdate = (measure = false) => {
    if (typeof window === 'undefined') return;
    if (measure) {
      needsMeasureRef.current = true;
    }
    if (rafRef.current != null) return;

    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;

      if (needsMeasureRef.current) {
        needsMeasureRef.current = false;
        syncMeasuredLayout();
        return;
      }

      syncRange(layoutRef.current);
    });
  };

  useIsomorphicLayoutEffect(() => {
    if (typeof window === 'undefined') return;

    const nextLayout = readLayout();
    layoutRef.current = nextLayout;
    needsMeasureRef.current = false;

    const hasRestoreRequest =
      !restoredInitialRef.current &&
      childrenRef.current.length > 0 &&
      (initialTargetIndex != null || initialScrollTop != null);

    let resolvedTargetScrollTop: number | undefined;

    if (hasRestoreRequest) {
      restoredInitialRef.current = true;
      const currentScrollTop = getPageScrollTop();
      const containerTop =
        (containerRef.current?.getBoundingClientRect().top ?? 0) +
        currentScrollTop;

      if (
        initialTargetIndex != null &&
        initialTargetIndex >= 0 &&
        initialTargetIndex < childrenRef.current.length
      ) {
        const targetRow = Math.floor(
          initialTargetIndex / Math.max(1, nextLayout.columns)
        );
        const desiredOffset = initialTargetOffsetTop ?? 108;
        const rowScrollTop = Math.max(
          0,
          Math.round(
            containerTop + targetRow * nextLayout.rowHeight - desiredOffset
          )
        );
        if (
          initialScrollTop != null &&
          Math.abs(rowScrollTop - initialScrollTop) <=
            nextLayout.rowHeight * 0.65
        ) {
          resolvedTargetScrollTop = Math.max(0, Math.round(initialScrollTop));
        } else {
          resolvedTargetScrollTop = rowScrollTop;
        }
      } else if (initialScrollTop != null) {
        resolvedTargetScrollTop = Math.max(0, Math.round(initialScrollTop));
      }

      if (resolvedTargetScrollTop != null) {
        pendingScrollTopRef.current = resolvedTargetScrollTop;
      }
    }

    setLayout((prev) => {
      if (
        prev.columns === nextLayout.columns &&
        prev.rowHeight === nextLayout.rowHeight &&
        prev.totalRows === nextLayout.totalRows
      ) {
        return prev;
      }
      return nextLayout;
    });

    syncRange(nextLayout, resolvedTargetScrollTop);
  }, [
    children.length,
    gridClassName,
    overscanRows,
    mobileColumns,
    minItemWidth,
    maxContentWidth,
    initialTargetIndex,
    initialTargetOffsetTop,
    initialScrollTop,
  ]);

  useIsomorphicLayoutEffect(() => {
    const target = pendingScrollTopRef.current;
    if (target == null) return;
    pendingScrollTopRef.current = null;
    scrollPageTo(target);
  }, [layout, range]);

  useEffect(() => {
    const handleScroll = (event: Event) => {
      const target = event.target;
      if (
        target &&
        target !== document &&
        target !== window &&
        target !== document.body &&
        target !== document.documentElement &&
        target !== document.scrollingElement
      ) {
        return;
      }
      scheduleUpdate();
    };

    const handleResize = () => {
      scheduleUpdate(true);
    };

    const bodyEl = document.body;
    const documentEl = document.documentElement;

    document.addEventListener('scroll', handleScroll, {
      capture: true,
      passive: true,
    });
    window.addEventListener('scroll', handleScroll, { passive: true });
    bodyEl.addEventListener('scroll', handleScroll, { passive: true });
    documentEl.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener('resize', handleResize);
    window.addEventListener('orientationchange', handleResize);

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        scheduleUpdate(true);
      });

      if (containerRef.current) {
        resizeObserver.observe(containerRef.current);
      }
      if (measureGridRef.current) {
        resizeObserver.observe(measureGridRef.current);
      }
    }

    return () => {
      document.removeEventListener('scroll', handleScroll, { capture: true });
      window.removeEventListener('scroll', handleScroll);
      bodyEl.removeEventListener('scroll', handleScroll);
      documentEl.removeEventListener('scroll', handleScroll);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('orientationchange', handleResize);
      resizeObserver?.disconnect();
      if (rafRef.current != null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    gridClassName,
    overscanRows,
    mobileColumns,
    minItemWidth,
    maxContentWidth,
  ]);

  const columns = layout.columns;
  const totalRows = layout.totalRows;
  const rowHeight = layout.rowHeight;

  const startIndex = range.startRow * columns;
  const endIndexExclusive = Math.min(
    children.length,
    (range.endRow + 1) * columns
  );
  const visibleChildren = children.slice(startIndex, endIndexExclusive);

  const topSpacerHeight = range.startRow * rowHeight;
  const bottomSpacerHeight = Math.max(
    0,
    (totalRows - range.endRow - 1) * rowHeight
  );

  return (
    <div ref={containerRef} className='relative w-full'>
      {/* Hidden measuring grid: visibility:hidden preserves full grid box geometry while preventing descendant pointerEvents:'auto' from intercepting clicks */}
      <div
        className='pointer-events-none absolute left-0 top-0 -z-10 w-full opacity-0'
        style={{ pointerEvents: 'none', visibility: 'hidden' }}
        aria-hidden='true'
      >
        <div ref={measureGridRef} className={gridClassName}>
          {children
            .slice(0, Math.min(children.length, MAX_MEASURE_ITEMS))
            .map((child, idx) => (
              <div key={`measure-${idx}`} data-virtual-measure-item>
                {sanitizeMeasureChild(child)}
              </div>
            ))}
        </div>
      </div>

      <div style={{ height: topSpacerHeight }} />
      <div className={gridClassName}>{visibleChildren}</div>
      <div style={{ height: bottomSpacerHeight }} />
    </div>
  );
}
