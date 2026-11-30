// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { Plugin, PluginContext } from '@objectstack/core';
import { SEGMENTER_SERVICE } from '@objectstack/spec/contracts';
import type { SegmenterLoader } from './jieba-loader.js';
import { createSegmenterService } from './segmenter-service.js';

export interface SegmenterServicePluginOptions {
  /** How the dictionary segmenter is loaded. Default: `@node-rs/jieba`. For tests. */
  loader?: SegmenterLoader;
}

/**
 * SegmenterServicePlugin — registers {@link ISegmenterService} under
 * `segmenter` (`SEGMENTER_SERVICE`) during init, on every path.
 *
 * It loads its dictionary segmenter once, in init, and never retries: the
 * boot log says which segmentation the process runs, and `status()` answers
 * the same for its life. Without the segmenter the service still registers
 * and answers by sliding windows, with the layered words still kept whole; the
 * log tells "not installed" (install the optional `@node-rs/jieba`) apart
 * from "failed to load" (its error is named).
 *
 * Nothing reads the slot yet: the knowledge adapters keep their own terms
 * until they are wired to it (objectstack#38710, step 2).
 */
export class SegmenterServicePlugin implements Plugin {
  name = 'com.objectstack.service.segmenter';
  /** Services init() registers on every path (ADR-0116). */
  providesServices = [SEGMENTER_SERVICE];
  version = '1.0.0';
  type = 'standard' as const;

  private readonly options: SegmenterServicePluginOptions;

  constructor(options: SegmenterServicePluginOptions = {}) {
    this.options = options;
  }

  async init(ctx: PluginContext): Promise<void> {
    const service = await createSegmenterService({ loader: this.options.loader });
    ctx.registerService(SEGMENTER_SERVICE, service);
    const status = service.status();
    if (status.engine === 'dictionary') {
      ctx.logger.info(`SegmenterServicePlugin: Han text is cut by ${status.segmenter} (dictionary segmentation)`);
    } else if (status.fallbackReason === 'not_installed') {
      ctx.logger.warn(
        'SegmenterServicePlugin: @node-rs/jieba is not installed, so Han text is cut by sliding windows ' +
          '(supplied and platform words are still kept whole). Install the optional dependency @node-rs/jieba ' +
          'to cut it into dictionary words.',
      );
    } else {
      ctx.logger.warn(
        `SegmenterServicePlugin: @node-rs/jieba is installed but failed to load (${status.error}), so Han text is ` +
          'cut by sliding windows (supplied and platform words are still kept whole). Check that the prebuilt ' +
          'binary for this platform was installed.',
      );
    }
  }
}
