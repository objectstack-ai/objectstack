// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Node.js specific exports for @objectstack/metadata
 */

export * from './index.js';
export { NodeMetadataManager, type NodeMetadataManagerOptions } from './node-metadata-manager.js';
export { FilesystemLoader, type FilesystemLoaderOptions } from './loaders/filesystem-loader.js';
export { DatabaseLoader, type DatabaseLoaderOptions } from './loaders/database-loader.js';
export { ARTIFACT_RELOAD_SERVICE, MetadataPlugin } from './plugin.js';
export type { ArtifactReloadService } from './plugin.js';
