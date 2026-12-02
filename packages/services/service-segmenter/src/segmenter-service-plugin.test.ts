// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it, vi } from 'vitest';
import { LiteKernel } from '@objectstack/core';
import { SEGMENTER_SERVICE, type ISegmenterService } from '@objectstack/spec/contracts';
import { SegmenterServicePlugin } from './segmenter-service-plugin.js';
import type { SegmenterLoader } from './jieba-loader.js';
import { PLATFORM_SEARCH_WORDS } from '@objectstack/platform-objects/system';
import { PLATFORM_WORDS } from './platform-words.js';

function context() {
  const services = new Map<string, unknown>();
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return {
    ctx: { registerService: vi.fn((name: string, s: unknown) => services.set(name, s)), logger } as any,
    services,
    logger,
  };
}

const notInstalled: SegmenterLoader = async () => ({ ok: false, reason: 'not_installed', error: "Cannot find package '@node-rs/jieba'" });
const loadFailed: SegmenterLoader = async () => ({ ok: false, reason: 'load_failed', error: 'Cannot find native binding' });

describe('SegmenterServicePlugin', () => {
  it('registers the service under segmenter and says it cuts by jieba', async () => {
    const { ctx, services, logger } = context();
    await new SegmenterServicePlugin().init(ctx);
    const service = services.get(SEGMENTER_SERVICE) as ISegmenterService;
    expect(service.status().engine).toBe('dictionary');
    expect(service.keywordTerms('一年有几天年假')).toContain('年假');
    expect(logger.info).toHaveBeenCalledWith(expect.stringContaining('cut by jieba'));
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('still registers on the sliding-window fallback, and tells not installed from failed to load', async () => {
    const missing = context();
    await new SegmenterServicePlugin({ loader: notInstalled }).init(missing.ctx);
    expect((missing.services.get(SEGMENTER_SERVICE) as ISegmenterService).status()).toMatchObject({
      engine: 'sliding_window', fallbackReason: 'not_installed',
    });
    expect(missing.logger.warn).toHaveBeenCalledWith(expect.stringContaining('is not installed'));

    const broken = context();
    await new SegmenterServicePlugin({ loader: loadFailed }).init(broken.ctx);
    expect((broken.services.get(SEGMENTER_SERVICE) as ISegmenterService).status()).toMatchObject({
      engine: 'sliding_window', fallbackReason: 'load_failed', error: 'Cannot find native binding',
    });
    expect(broken.logger.warn).toHaveBeenCalledWith(expect.stringContaining('failed to load (Cannot find native binding)'));
    expect(broken.logger.warn).not.toHaveBeenCalledWith(expect.stringContaining('is not installed'));
  });

  it('says at info, never warns, that a kernel with no manifest service gets no search-term object', async () => {
    const { ctx, logger } = context();
    await new SegmenterServicePlugin().init(ctx);
    expect(logger.info).toHaveBeenCalledWith(expect.stringContaining('sys_search_term (search terms) is not registered'));
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('reads its platform words from the search-term object, one list for both', () => {
    expect(PLATFORM_WORDS).toBe(PLATFORM_SEARCH_WORDS);
  });

  it('boots on a kernel and fills the slot it declares', async () => {
    const kernel = new LiteKernel();
    kernel.use(new SegmenterServicePlugin());
    await kernel.bootstrap();
    const service = kernel.getService<ISegmenterService>(SEGMENTER_SERVICE);
    expect(service.keywordTerms('应急采购需要走什么流程')).toEqual(['应急采购', '流程']);
    await kernel.shutdown();
  });
});
