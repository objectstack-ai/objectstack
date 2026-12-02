// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { Plugin, PluginContext } from '@objectstack/core';
import { SEGMENTER_SERVICE } from '@objectstack/spec/contracts';
import { SysSearchTerm } from '@objectstack/platform-objects/system';
import type { SegmenterLoader } from './jieba-loader.js';
import { createSegmenterService } from './segmenter-service.js';

/** The manifest bundle that registers `sys_search_term` (检索词条). */
export const SEARCH_TERM_BUNDLE_ID = 'com.objectstack.service.segmenter.search-terms';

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
 * and answers by sliding windows, with supplied words still kept whole; the
 * log tells "not installed" (install the optional `@node-rs/jieba`) apart
 * from "failed to load" (its error is named).
 *
 * It also registers the administrator's search words, the 检索词条 object
 * `sys_search_term` (`@objectstack/platform-objects`), on the manifest
 * service, as the queue plugin registers `sys_job_queue`: the object exists
 * only where the segmenter is mounted. No Setup entry comes with it yet.
 *
 * Nothing reads the slot or the object yet: the knowledge adapters keep their
 * own terms until they are wired to the slot, and the knowledge service passes
 * the object's records as entries then (objectstack#38710, step 2), which is
 * also when the object gets its Setup entry. A record changes no search
 * before that, so no administrator is shown a screen that does nothing.
 */
export class SegmenterServicePlugin implements Plugin {
  name = 'com.objectstack.service.segmenter';
  /** Services init() registers on every path (ADR-0116). */
  providesServices = [SEGMENTER_SERVICE];
  /**
   * init() asks the manifest service (ObjectQL's) to register
   * `sys_search_term`. Declared tolerance (ADR-0116): without the engine the
   * service still registers and the object is not registered, said at info.
   */
  optionalDependencies = ['com.objectstack.engine.objectql'];
  version = '1.0.0';
  type = 'standard' as const;

  private readonly options: SegmenterServicePluginOptions;

  constructor(options: SegmenterServicePluginOptions = {}) {
    this.options = options;
  }

  async init(ctx: PluginContext): Promise<void> {
    registerSearchTermObject(ctx, this.version);
    const service = await createSegmenterService({ loader: this.options.loader });
    ctx.registerService(SEGMENTER_SERVICE, service);
    const status = service.status();
    if (status.engine === 'dictionary') {
      ctx.logger.info(`SegmenterServicePlugin: Han text is cut by ${status.segmenter} (dictionary segmentation)`);
    } else if (status.fallbackReason === 'not_installed') {
      ctx.logger.warn(
        'SegmenterServicePlugin: @node-rs/jieba is not installed, so Han text is cut by sliding windows ' +
          '(supplied words are still kept whole). Install the optional dependency @node-rs/jieba ' +
          'to cut it into dictionary words.',
      );
    } else {
      ctx.logger.warn(
        `SegmenterServicePlugin: @node-rs/jieba is installed but failed to load (${status.error}), so Han text is ` +
          'cut by sliding windows (supplied words are still kept whole). Check that the prebuilt ' +
          'binary for this platform was installed.',
      );
    }
  }
}

/**
 * Register `sys_search_term` on the manifest service. A kernel with no
 * manifest service (a lean kernel, a test host) registers nothing: nothing
 * reads the object yet, so that is said once at info, not warned.
 */
function registerSearchTermObject(ctx: PluginContext, version: string): void {
  let manifest: { register?(m: unknown): void } | undefined;
  try {
    manifest = ctx.getService<{ register?(m: unknown): void }>('manifest');
  } catch {
    manifest = undefined;
  }
  if (typeof manifest?.register !== 'function') {
    ctx.logger.info('SegmenterServicePlugin: no manifest service, so sys_search_term (search terms) is not registered');
    return;
  }
  manifest.register({
    id: SEARCH_TERM_BUNDLE_ID,
    namespace: 'sys',
    version,
    type: 'plugin',
    scope: 'system',
    name: 'Segmenter Service — search terms',
    description: "Registers sys_search_term: the administrator's search words, one set for the deployment.",
    objects: [SysSearchTerm],
  });
}
