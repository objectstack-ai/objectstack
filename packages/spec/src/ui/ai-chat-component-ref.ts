// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The component ref of the AI chat surface, as a plain value; its navigation
 * params shape is `./ai-chat-nav-params.zod.ts`.
 *
 * Zod-free, so a browser's first load reads it without the schema graph
 * (`@objectstack/spec/browser-safe`, #40029).
 */

/**
 * The `componentRef` of the app's AI inquiry home page — the built-in console
 * page an app puts on its menu as a `type: 'component'` navigation entry:
 *
 * ```ts
 * { id: 'nav_ask', type: 'component', label: 'Ask AI',
 *   componentRef: 'ai:chat', params: { title: 'Ask about our policies' } }
 * ```
 *
 * It is the ONE component entry whose `params` the spec judges
 * (`AiChatNavParamsSchema`, `./ai-chat-nav-params.zod.ts`); every other `componentRef` keeps the open
 * record, because those props are their component's own contract.
 */
export const AI_CHAT_COMPONENT_REF = 'ai:chat' as const;
