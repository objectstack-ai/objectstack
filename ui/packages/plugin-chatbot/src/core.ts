/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 * `@object-ui/plugin-chatbot/core` — the side-effect-free half of this package
 * (objectui#13410).
 *
 * The package root re-exports `./renderer`, which registers the chat components
 * with `ComponentRegistry` when it is evaluated, and it statically reaches the
 * whole chat UI (`streamdown`, `shiki`, `motion`, the AI Elements). A host that
 * imports one helper from the root therefore keeps all of it. The console shell
 * did exactly that for the agent catalog and a few pure parsers, and the
 * `plugin-chatbot` chunk (169.6 KB gzipped) rode in every first page load.
 *
 * ⛔ Nothing exported here may import a chat UI module, `./renderer` or the
 * package root, directly or through a neighbour: the subpath is only worth
 * having while its closure stays the hooks and parsers below. The same names
 * are still exported from the package root, unchanged.
 */

// The agent catalog hook (talks to @objectstack/service-ai).
export { useAgents, resolveDefaultAgentName, PLATFORM_DEFAULT_AGENT, agentHasCapability } from './useAgents';
export type {
  UseAgentsOptions,
  UseAgentsReturn,
  AgentDescriptor,
  AgentCapabilities,
} from './useAgents';

// Agent alias resolution — friendly console routes ↔ built-in agent ids.
export {
  AGENT_ALIAS_GROUPS,
  agentAliasGroup,
  agentRouteName,
  resolveAgentParam,
  isBuiltinAgentName,
  isBuildAgent,
  isAskAgent,
} from './agentAliases';

// ADR-0057 #8 — the AI-usage-indicator refresh seam.
export { AI_USAGE_REFRESH_EVENT, emitAiUsageRefresh } from './aiUsageEvents';

// ADR-0038 L3 — the publish-health parse every publish-drafts host shares.
export { publishHealthFromResponse } from './publishHealth';
export type { PublishHealth } from './publishHealth';

// The pending-approval envelope parse the app-shell hydration mapper shares
// with the live one (objectui#8442). `toolResultParsers` holds only an
// `import type` edge back into the chat UI, which is erased.
export { detectPendingApproval } from './toolResultParsers';

// objectstack#25908 — the chart reader the hydration mapper and the message
// cache share with the live one, so a stored chart has one dialect.
export { chartsFromParts, chartAnswerParts } from './toolResultParsers';
export type { ChartAnswerPart } from './toolResultParsers';

// objectstack#37487 — the one allow-list of the data parts a stored answer
// keeps (charts + verified record citations), and its writer, which the
// message cache shares with the `useObjectChat` store rebuild.
export { storedAnswerParts, STORED_ANSWER_DATA_PARTS } from './toolResultParsers';

// objectstack#40182 — the live result table part: its type, its column cap and
// its one reader, shared by the live mapper, the cache and the history rebuild.
export { extractTables, TABLE_PART_TYPE, CHAT_TABLE_MAX_COLUMNS } from './toolResultParsers';
export type { StoredAnswerData, StoredAnswerPart } from './toolResultParsers';

// objectstack#30223 — the HITL continuation marker. The chat transcript, the
// conversation list preview and the conversation-language probe all skip a
// user turn that `useHitlInChat` composed for the model.
export { isHitlContinuation } from './hitlContinuation';

// objectstack#39249 — a user turn's parts as the conversation store and the
// message cache keep them, and the readers the hydration mapper shares with
// the live one. `chat/userTurn` imports types only.
export {
  storedUserTurnParts,
  userTurnPartsOf,
  userTurnHasExtras,
  isModelNotePart,
  extractModelNote,
  extractFileAttachments,
  extractLocalAttachments,
} from './chat/userTurn';

// The localStorage prefix of the question card's skip marks, for a host's
// sign-out cleanup.
export { QUESTION_SKIP_STORAGE_PREFIX } from './chat/questionSkip';

// The composer's accept list, size limit and refusal notice, for a host's own
// question box that attaches files outside the chat chunk (the workbench ask
// box). `chat/composerAttachments` reaches `chat/composerNotices` and
// `tool-display`, neither of which imports a chat UI module.
export {
  CHAT_COMPOSER_ACCEPTED_FILE_TYPES,
  CHAT_COMPOSER_MAX_FILE_SIZE,
  sortComposerFiles,
  useAttachmentRefusalNotice,
  AttachmentRefusedNotice,
} from './chat/composerAttachments';
export type { ComposerAttachmentRefusal } from './chat/composerAttachments';
