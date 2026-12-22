// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { load } = vi.hoisted(() => ({ load: vi.fn<() => Promise<unknown>>() }));
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/react')>()),
  loadSpecUiRenderSchemas: load,
}));

import { startSpecUiRenderSchemas } from './start-spec-ui-render-schemas';

/** A window with an address of its own, so no case touches the real one. */
function windowAt(search: string): Window {
  const target = new EventTarget() as EventTarget & { location: { search: string } };
  target.location = { search };
  return target as unknown as Window;
}

beforeEach(() => {
  load.mockReset();
  load.mockResolvedValue({});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('when the console starts loading the schemas a render parses with (#42813)', () => {
  it.each(['?uf__filter=%7B%7D', '?tab=1&uf__sort=%5B%5D', '?uf__group=x'])('at boot for an address that carries list state: %s', (search) => {
    startSpecUiRenderSchemas(windowAt(search));
    expect(load).toHaveBeenCalledTimes(1);
  });

  it.each(['pointerdown', 'keydown'])('otherwise at the first %s, once', (type) => {
    const target = windowAt('?uf_status=open');
    startSpecUiRenderSchemas(target);
    expect(load).not.toHaveBeenCalled();

    target.dispatchEvent(new Event(type));
    expect(load).toHaveBeenCalledTimes(1);

    target.dispatchEvent(new Event('pointerdown'));
    target.dispatchEvent(new Event('keydown'));
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('absorbs a failed load: the render that needs the schemas asks again', async () => {
    load.mockRejectedValue(new Error('chunk failed'));
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    startSpecUiRenderSchemas(windowAt('?uf__sort=x'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    process.off('unhandledRejection', unhandled);
    expect(load).toHaveBeenCalledTimes(1);
    expect(unhandled).not.toHaveBeenCalled();
  });
});
