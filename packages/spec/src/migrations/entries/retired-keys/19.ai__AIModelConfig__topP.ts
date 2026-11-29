// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// #38396 — ADR-0049 enforce-or-remove: an agent's `model.topP` was parsed and
// never read. The cloud AI runtime, the one runtime that executes agents,
// builds a model request from the model name, `temperature` and `maxTokens` of
// the block and nothing else, so no `topP` ever reached a model. Tombstoned
// with `retiredKey()` on the strict `AIModelConfigSchema`; D2 conversion
// `agent-model-top-p-removed` (lossless delete, retired from the load path);
// D3 semantic entry `agent-model-top-p-retired`. Registered under 19, the spec
// package's own major.
export const entry = 'ai/AIModelConfig:topP';
