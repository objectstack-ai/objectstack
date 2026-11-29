// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// #37753 — `ai/BuildProgressFrame` (`phase`, `hop`, `tool`), the payload floor
// of the `data-build-progress` stream frame, leaves with the whole
// `ai/build-progress.zod.ts` module (ADR-0049 enforce-or-remove; the #3950
// rule: an exported schema with no consumer reads as a capability). Its one
// reader, the plugin-chatbot build panel, was deleted by the build retirement
// (#37720), and its producer, the cloud AI-studio build loop, by cloud#5046.
// It was a stream payload, never authored metadata, so no source or stored
// row carries it and there is nothing for `migrate meta` to rewrite. D3:
// `ai-build-progress-frame-retired`.
export const entry = 'ai/BuildProgressFrame';
