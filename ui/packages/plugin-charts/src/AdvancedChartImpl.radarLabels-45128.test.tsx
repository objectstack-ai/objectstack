/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * A radar's category names stay inside the drawing. Recharts prints them outside
 * a circle sized without them, so on a phone's card the names at the sides were
 * cut: "rgent" for "Urgent". The circle makes room down to half its usual size;
 * a name that still does not fit ends in an ellipsis and keeps its full text.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, cleanup, fireEvent, act } from '@testing-library/react';

const box = vi.hoisted(() => ({ width: 316, height: 350 }));

vi.mock('recharts', async () => {
  const actual = await vi.importActual<any>('recharts');
  return {
    ...actual,
    ResponsiveContainer: ({ children }: any) => React.cloneElement(children, { ...box }),
  };
});

import AdvancedChartImpl from './AdvancedChartImpl';

afterEach(cleanup);

/** The dashboard tile's drawing on a 390 px phone and on a 1440 px desktop. */
const PHONE = 316;
const DESKTOP = 510;

const LONG = 'Urgent and blocking the whole quarter release';

const draw = (names: string[], width: number) => {
  box.width = width;
  return render(
    <AdvancedChartImpl
      chartType="radar"
      xAxisKey="priority"
      series={[{ dataKey: 'tasks' }] as any}
      config={{ tasks: { label: 'Tasks' } } as any}
      data={names.map((priority, i) => ({ priority, tasks: i + 1 })) as any}
      isAnimationActive={false}
    />,
  ).container;
};

/**
 * A painted width that is safe to assert against without a layout engine: at
 * the 12 px tick font, 7.5 px for a Latin letter (the "Medium" measured in the
 * console is 44.7 px, 7.45 a letter) and 12 px for a Chinese one.
 */
const paintedWidth = (text: string) =>
  [...text].reduce((sum, glyph) => sum + (/\p{Script=Han}/u.test(glyph) ? 12 : 7.5), 0);

const namesOf = (container: HTMLElement) =>
  [...container.querySelectorAll('.recharts-polar-angle-axis-tick')].map((tick) => {
    const text = tick.querySelector('text')!;
    const x = Number(text.getAttribute('x'));
    const width = paintedWidth(text.textContent!);
    const left = { start: x, middle: x - width / 2, end: x - width }[text.getAttribute('text-anchor')!]!;
    return { shown: text.textContent!, title: tick.querySelector('title')?.textContent, left, right: left + width };
  });

const expectInside = (names: ReturnType<typeof namesOf>, width: number) => {
  for (const name of names) {
    expect(name.left, `${name.shown} starts left of the drawing`).toBeGreaterThanOrEqual(0);
    expect(name.right, `${name.shown} ends right of the drawing`).toBeLessThanOrEqual(width);
  }
};

/** Half the width of the outermost grid ring. */
const radiusOf = (container: HTMLElement) => {
  const spokes = [...container.querySelectorAll('.recharts-polar-grid-angle line')];
  expect(spokes.length).toBeGreaterThan(0);
  return Math.max(...spokes.map((line) =>
    Math.hypot(Number(line.getAttribute('x2')) - Number(line.getAttribute('x1')), Number(line.getAttribute('y2')) - Number(line.getAttribute('y1')))));
};

describe('radar category names', () => {
  it.each([
    ['English', ['Low', 'Medium', 'High', 'Urgent']],
    ['Chinese', ['低优先级', '中优先级', '高优先级', '紧急处理']],
  ])('draws every %s name whole on a phone', (_language, names) => {
    const drawn = namesOf(draw(names, PHONE));
    expect(drawn.map((name) => name.shown)).toEqual(names);
    expectInside(drawn, PHONE);
  });

  it.each([3, 5, 7, 8])('keeps the names of %i spokes inside', (count) => {
    const drawn = namesOf(draw(Array.from({ length: count }, (_, i) => `Category ${i}`), PHONE));
    expect(drawn).toHaveLength(count);
    expectInside(drawn, PHONE);
  });

  it.each([1, 3])('ends a name that cannot fit in an ellipsis, on spoke %i', (spoke) => {
    const names = ['Low', 'Medium', 'High', 'Done'];
    names[spoke] = LONG;
    const container = draw(names, PHONE);
    const drawn = namesOf(container);
    expectInside(drawn, PHONE);
    expect(drawn[spoke].shown).toMatch(/^Urgent.*…$/u);
    expect(drawn[spoke].title).toBe(LONG);
    expect(drawn.filter((_, i) => i !== spoke).map((name) => name.shown)).toEqual(names.filter((_, i) => i !== spoke));
    // Half the usual circle, and no smaller: the shape stays readable.
    expect(radiusOf(container)).toBeGreaterThan(50);
  });

  it('names the cut category in full in the tooltip', async () => {
    const container = draw(['Low', 'Medium', 'High', LONG], PHONE);
    const at = { clientX: 130, clientY: 175 };
    const surface = container.querySelector('.recharts-surface')!;
    fireEvent.mouseOver(surface, at);
    fireEvent.mouseMove(surface, at);
    await act(async () => {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    });
    expect(container.querySelector('.recharts-tooltip-wrapper')!.textContent).toContain(LONG);
  });

  it('keeps two categories of one name on spokes of their own', () => {
    const drawn = namesOf(draw(['Low', 'Urgent', 'High', 'Urgent'], PHONE));
    expect(drawn.map((name) => name.shown)).toEqual(['Low', 'Urgent', 'High', 'Urgent']);
    expectInside(drawn, PHONE);
  });

  it('leaves the circle at its usual size where the names already fit', () => {
    const usual = radiusOf(draw(['A', 'B', 'C', 'D'], DESKTOP));
    cleanup();
    expect(radiusOf(draw(['Low', 'Medium', 'High', 'Urgent'], DESKTOP))).toBe(usual);
  });
});
