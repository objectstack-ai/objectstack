// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { Plugin, PluginContext } from '@objectstack/core';
import { SEGMENTER_SERVICE } from '@objectstack/spec/contracts';
import { SysSearchTerm } from '@objectstack/platform-objects/system';
import type { SegmenterLoader } from './jieba-loader.js';
import { createSegmenterService, keyOf } from './segmenter-service.js';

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
 * `sys_search_term` (`@objectstack/platform-objects`), with its Setup entry,
 * on the manifest service, as the queue plugin registers `sys_job_queue`: the
 * object exists only where the segmenter is mounted. The knowledge service
 * reads its records and passes them as the entries of each search's cut
 * (objectstack#38710, step 2), so the screen lands with its reader. Its hooks
 * on the engine store each record's normalised key (`term_key`, {@link keyOf})
 * and an empty source as `''`, which the object's unique index reads: one
 * entry per term and source, on every write door.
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
    bindSearchTermKey(ctx);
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
 * Register `sys_search_term` and its Setup entry on the manifest service. A
 * kernel with no manifest service (a lean kernel, a test host) registers
 * nothing, said once at info: the knowledge service then cuts with the
 * platform words alone.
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
    navigationContributions: [
      // [#47491] In the folded Integrations & Developer group, right after
      // Public Forms (500); Knowledge Sync Status follows (511).
      { app: 'setup', group: 'group_integrations_dev', priority: 510, items: [searchTermNavItem()] },
    ],
  });
}

/** The Setup entry of 检索词条, for the platform administrator. */
export function searchTermNavItem(): Record<string, unknown> {
  return {
    id: 'nav_search_terms',
    type: 'object',
    label: 'Search Terms',
    objectName: SEARCH_TERM_OBJECT,
    icon: 'text-search',
    requiresObject: SEARCH_TERM_OBJECT,
    requiredPermissions: ['manage_platform_settings'],
  };
}

const SEARCH_TERM_OBJECT = 'sys_search_term';

/** The hook registry's package id for the key hooks. */
export const SEARCH_TERM_KEY_HOOK_PACKAGE = 'service-segmenter:search-term-key';

interface KeyHookEngine {
  registerHook?(event: string, handler: (context: unknown) => void, options?: { object?: string; packageId?: string }): void;
  unregisterHooksByPackage?(packageId: string): number;
}

/**
 * Store each record's key, so the unique index on `term_key` and
 * `knowledge_source` holds one entry per term and source on every write door
 * (the Setup grid, the API, a CSV import): `term_key` is {@link keyOf} of the
 * term, and an empty source is stored as `''` (NULL would be distinct to
 * every unique index). An update that leaves `term` out leaves its key alone.
 */
function bindSearchTermKey(ctx: PluginContext): void {
  let engine: KeyHookEngine | undefined;
  try {
    engine = ctx.getService<KeyHookEngine>('objectql');
  } catch {
    engine = undefined;
  }
  if (typeof engine?.registerHook !== 'function') return; // no engine: the object is not registered either
  engine.unregisterHooksByPackage?.(SEARCH_TERM_KEY_HOOK_PACKAGE);
  const keyed = (insert: boolean) => (context: unknown): void => {
    const data = (context as { input?: { data?: Record<string, unknown> } } | undefined)?.input?.data;
    if (!data || typeof data !== 'object') return;
    if (typeof data.term === 'string') data.term_key = keyOf(data.term);
    if (typeof data.knowledge_source === 'string') data.knowledge_source = data.knowledge_source.trim();
    else if (insert || 'knowledge_source' in data) data.knowledge_source = '';
  };
  const options = { object: SEARCH_TERM_OBJECT, packageId: SEARCH_TERM_KEY_HOOK_PACKAGE };
  engine.registerHook('beforeInsert', keyed(true), options);
  engine.registerHook('beforeUpdate', keyed(false), options);
}
