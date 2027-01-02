// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * @objectstack/mcp
 *
 * ObjectStack as an MCP server. Exposes your app's objects (and registered AI
 * tools, data resources, agent prompts) over the Model Context Protocol — via
 * stdio (local) and Streamable HTTP (remote agents: Claude, Cursor, Codex,
 * Gemini, Copilot, …). The inbound sibling (consuming external MCP servers) is
 * `@objectstack/connector-mcp`.
 */

export { MCPServerPlugin } from './plugin.js';
export type { MCPServerPluginOptions } from './plugin.js';
export { MCPServerRuntime } from './mcp-server-runtime.js';
// [#35633] The app-docs answer-order rule and the reader pick it names, for a
// host that writes its own `initialize` text; the open server sends the same.
export {
  packageDocAnswerRule,
  definitionReaderOf,
  DEFINITION_READER_TOOL_NAMES,
} from './mcp-server-runtime.js';
export type { MCPServerRuntimeConfig, McpHttpCaller } from './mcp-server-runtime.js';
// [#26464] The host-injected authoring bridge behind `metadata:write`: the
// shapes a host passes to `handleHttpRequest` (`authoring`) and the door
// constant its access check branches on.
export { MCP_TOOL_DOOR } from './types.js';
export type {
  McpToolDoor,
  McpTokenPrincipal,
  McpAuthoringToolContext,
  McpAuthoringToolRegistry,
  McpAuthoringInjection,
} from './types.js';
// [#31605] The host-installed tool-call interceptor
// (`MCPServerRuntime.setToolInterceptor`): what it is told about each call,
// and the verdicts it may return.
export type {
  McpToolInterceptor,
  McpToolCallContext,
  McpToolCallPrincipal,
  McpToolCallRefusal,
  McpToolCallResult,
  McpToolTransport,
  McpPrincipalKind,
} from './types.js';
export type { McpCallerExecutionContext } from './tool-call-interceptor.js';
// The capped-list truncation flag the read tools share, and `query_records`'
// one-row-per-group form a bridge receives.
export type { McpLatestPer } from './types.js';
export {
  registerObjectTools,
  registerActionTools,
  registerFederationTools,
  grantsAuthoringTools,
  // [#35633] Whether both doc tools register: where the rule above is sent.
  packageDocToolsServed,
} from './mcp-http-tools.js';
export type {
  McpDataBridge,
  McpFieldVisibility,
  McpObjectSummary,
  RegisterObjectToolsOptions,
  McpActionBridge,
  McpActionSummary,
  McpActionParamSummary,
  McpActionUnavailable,
  RegisterActionToolsOptions,
  McpFederationBridge,
  // [#38363] What `McpDataBridge.currentUser` answers, for an outside bridge implementer.
  McpCurrentUser,
  McpBusinessUnitFact,
  McpCallerLocation,
} from './mcp-http-tools.js';
// [ADR-0151 D3 rule 3] What `McpDataBridge.callerPrincipal` answers, for an
// outside bridge implementer: the delete tools refuse without it.
export type { McpCallerPrincipal } from './delete-caller-gate.js';
// [#48181] What `McpDataBridge.deleteDoor` is, for an outside bridge implementer.
export type { McpDeleteDoor } from './delete-confirmation.js';
// [#33712] Step 1 of the amended confirmation contract: the person asked in their client.
export {
  ACTION_CONFIRMATION_ELICITATION_TIMEOUT_MS,
  ACTION_CONFIRMATION_QUESTION_ID_MAX,
  ACTION_CONFIRMATION_QUESTION_TEXT_MAX,
  actionConfirmationElicitorFor,
  actionConfirmationQuestion,
  confirmationQuestionText,
} from './action-confirmation-elicitation.js';
export type {
  McpActionCallDoor,
  McpActionCallDoorFacts,
  McpActionConfirmationAnswer,
  McpActionConfirmationElicitor,
  McpActionConfirmationSubject,
} from './action-confirmation-elicitation.js';
// The portable `SKILL.md` distributable (ADR-0036 Amendment C) — NOT the
// `skill` metadata type; that one is projected onto MCP prompts just below.
export {
  renderSkillMarkdown,
  OBJECTSTACK_SKILL_NAME,
  OBJECTSTACK_SKILL_DESCRIPTION,
  OBJECTSTACK_SKILL_DESCRIPTION_WITH_AUTHORING,
  OBJECTSTACK_MCP_SERVER_NAME,
} from './skill-md.js';
export type { RenderSkillOptions } from './skill-md.js';
// The `skill` metadata type (`SkillSchema`) → MCP `prompts` primitive (#3905).
export {
  projectSkillPrompt,
  listSkillPrompts,
  registerSkillPrompts,
  skillPromptResult,
} from './skill-prompts.js';
export type { McpSkillBridge, SkillPrompt } from './skill-prompts.js';
export { CONNECT_AGENT_PAGE, CONNECT_AGENT_UI_BUNDLE } from './connect-ui.js';
