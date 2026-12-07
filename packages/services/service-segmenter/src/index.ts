// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

export { SEARCH_TERM_BUNDLE_ID, SEARCH_TERM_KEY_HOOK_PACKAGE, SegmenterServicePlugin, searchTermNavItem } from './segmenter-service-plugin.js';
export type { SegmenterServicePluginOptions } from './segmenter-service-plugin.js';
export { SegmenterService, SERVED_PURPOSES, createSegmenterService, keyOf } from './segmenter-service.js';
export { JIEBA_CUT_MODE, isNotInstalled, jiebaLoader } from './jieba-loader.js';
export type { DictionarySegmenter, JiebaCutMode, SegmenterLoad, SegmenterLoader } from './jieba-loader.js';
export { PLATFORM_STOP_WORDS, PLATFORM_WORDS } from './platform-words.js';
