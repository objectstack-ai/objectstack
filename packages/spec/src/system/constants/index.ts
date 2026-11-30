// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ObjectStack Convention Constants
 * 
 * This package defines the "Law of Location" - where things must be in ObjectStack packages.
 * These paths are used by the ObjectStack runtime, CLI, and Studio IDE.
 * 
 * Guiding Principle: "Strict Types, No Logic"
 * This package has NO database connections, NO UI components, and NO runtime business logic.
 */

export * from './paths';
export * from './system-names';
export * from './platform-object-names';
export * from './platform-tool-names';
export * from './platform-app-names';
