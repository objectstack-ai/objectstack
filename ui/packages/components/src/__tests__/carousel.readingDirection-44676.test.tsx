/**
 * objectstack#44676 — a carousel follows the reading direction.
 *
 * In a right-to-left page the first slide is on the right and the next one is
 * to its left: the engine is told so, the ← key goes on and → goes back, and
 * the buttons stand on the reader's sides. A caller's own `direction` wins.
 */
import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const engine = vi.hoisted(() => ({
  options: undefined as { direction?: string } | undefined,
  api: { canScrollPrev: () => true, canScrollNext: () => true, scrollPrev: vi.fn(), scrollNext: vi.fn(), on: vi.fn(), off: vi.fn() },
}));
vi.mock('embla-carousel-react', () => ({
  default: (options: { direction?: string }) => {
    engine.options = options;
    return [() => {}, engine.api];
  },
}));
const page = vi.hoisted(() => ({ direction: 'ltr' as 'ltr' | 'rtl' }));
vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({ t: (key: string) => key, language: 'en', direction: page.direction }),
}));

import { Carousel, CarouselContent, CarouselItem, CarouselNext, CarouselPrevious } from '../ui/carousel';

function show(props: Partial<React.ComponentProps<typeof Carousel>> = {}) {
  render(
    <Carousel data-testid="carousel" {...props}>
      <CarouselContent>
        <CarouselItem>One</CarouselItem>
        <CarouselItem>Two</CarouselItem>
      </CarouselContent>
      <CarouselPrevious />
      <CarouselNext />
    </Carousel>,
  );
  return screen.getByTestId('carousel');
}

beforeEach(() => {
  engine.api.scrollPrev.mockClear();
  engine.api.scrollNext.mockClear();
});
afterEach(cleanup);

describe.each([
  { dir: 'ltr', onward: 'ArrowRight', back: 'ArrowLeft' },
  { dir: 'rtl', onward: 'ArrowLeft', back: 'ArrowRight' },
] as const)('a carousel in a $dir page (objectstack#44676)', ({ dir, onward, back }) => {
  beforeEach(() => {
    page.direction = dir;
  });

  it('tells the engine, and the arrow keys go to the side they point at', () => {
    const carousel = show();
    expect(engine.options?.direction).toBe(dir);
    fireEvent.keyDown(carousel, { key: onward });
    expect(engine.api.scrollNext).toHaveBeenCalledTimes(1);
    expect(engine.api.scrollPrev).not.toHaveBeenCalled();
    fireEvent.keyDown(carousel, { key: back });
    expect(engine.api.scrollPrev).toHaveBeenCalledTimes(1);
  });

  it("a caller's own direction wins", () => {
    const own = dir === 'ltr' ? 'rtl' : 'ltr';
    show({ opts: { direction: own } });
    expect(engine.options?.direction).toBe(own);
  });
});

it('the buttons and the slides take the reading sides, and only a horizontal arrow turns (objectstack#44676)', () => {
  show();
  const previous = screen.getByRole('button', { name: 'Previous slide' });
  const next = screen.getByRole('button', { name: 'Next slide' });
  expect(previous).toHaveClass('-start-12');
  expect(next).toHaveClass('-end-12');
  expect(previous.querySelector('svg')).toHaveClass('rtl:rotate-180');
  expect(screen.getByText('One')).toHaveClass('ps-4');
  cleanup();
  show({ orientation: 'vertical' });
  expect(screen.getByRole('button', { name: 'Previous slide' }).querySelector('svg')).not.toHaveClass('rtl:rotate-180');
});
