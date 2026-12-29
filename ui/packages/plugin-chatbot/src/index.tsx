/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as React from "react"
import { cn } from "@object-ui/components"
import { Button, Input, ScrollArea, Avatar, AvatarFallback, AvatarImage } from "@object-ui/components"
import { Send } from "lucide-react"
import { useObjectTranslation } from "@object-ui/i18n"
// The package's single chat message contract — the RUNTIME shape, named
// `ChatbotEnhancedMessage` so it no longer shares a name with
// `@object-ui/types`' authoring `ChatMessage` (objectui#6349, batch 5). See the
// documented re-export at the bottom of this file.
import type { ChatbotEnhancedMessage } from "./ChatbotEnhanced"

// Chatbot container props
export interface ChatbotProps extends React.HTMLAttributes<HTMLDivElement> {
  messages?: ChatbotEnhancedMessage[]
  placeholder?: string
  onSendMessage?: (message: string) => void
  disabled?: boolean
  showTimestamp?: boolean
  userAvatarUrl?: string
  userAvatarFallback?: string
  assistantAvatarUrl?: string
  assistantAvatarFallback?: string
  maxHeight?: string
}

// Chatbot container component
const Chatbot = React.forwardRef<HTMLDivElement, ChatbotProps>(
  (
    {
      className,
      messages = [],
      placeholder = "Type your message...",
      onSendMessage,
      disabled = false,
      showTimestamp = false,
      userAvatarUrl,
      userAvatarFallback = "You",
      assistantAvatarUrl,
      assistantAvatarFallback = "AI",
      maxHeight = "500px",
      ...props
    },
    ref
  ) => {
    const { t } = useObjectTranslation()
    const [inputValue, setInputValue] = React.useState("")
    const scrollRef = React.useRef<HTMLDivElement>(null)
    const inputRef = React.useRef<HTMLInputElement>(null)

    // Auto-scroll to bottom when new messages arrive
    React.useEffect(() => {
      if (scrollRef.current) {
        const scrollElement = scrollRef.current.querySelector('[data-radix-scroll-area-viewport]')
        if (scrollElement) {
          scrollElement.scrollTop = scrollElement.scrollHeight
        }
      }
    }, [messages])

    const handleSend = () => {
      if (inputValue.trim() && onSendMessage) {
        onSendMessage(inputValue.trim())
        setInputValue("")
        inputRef.current?.focus()
      }
    }

    const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault()
        handleSend()
      }
    }

    return (
      <div
        ref={ref}
        className={cn(
          "flex flex-col border rounded-lg bg-background overflow-hidden",
          className
        )}
        style={{ maxHeight }}
        {...props}
      >
        {/* Messages area */}
        <ScrollArea ref={scrollRef} className="flex-1 p-4">
          <div className="space-y-4">
            {messages.length === 0 ? (
              <div className="flex items-center justify-center h-32 text-muted-foreground text-sm">
                No messages yet. Start a conversation!
              </div>
            ) : (
              messages.map((message) => (
                <ChatMessageItem
                  key={message.id}
                  message={message}
                  showTimestamp={showTimestamp}
                  userAvatarUrl={userAvatarUrl}
                  userAvatarFallback={userAvatarFallback}
                  assistantAvatarUrl={assistantAvatarUrl}
                  assistantAvatarFallback={assistantAvatarFallback}
                />
              ))
            )}
          </div>
        </ScrollArea>

        {/* Input area */}
        <div className="border-t p-4">
          <div className="flex gap-2">
            <Input
              ref={inputRef}
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={placeholder}
              disabled={disabled}
              className="flex-1"
            />
            <Button
              onClick={handleSend}
              disabled={disabled || !inputValue.trim()}
              size="icon"
              aria-label={t("chatbot.sendMessage")}
            >
              <Send className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </div>
    )
  }
)
Chatbot.displayName = "Chatbot"

// Individual message component (its props are local: nothing outside the package named them)
interface ChatMessageProps {
  message: ChatbotEnhancedMessage
  showTimestamp?: boolean
  userAvatarUrl?: string
  userAvatarFallback?: string
  assistantAvatarUrl?: string
  assistantAvatarFallback?: string
}

const ChatMessageItem: React.FC<ChatMessageProps> = ({
  message,
  showTimestamp,
  userAvatarUrl,
  userAvatarFallback,
  assistantAvatarUrl,
  assistantAvatarFallback,
}) => {
  const isUser = message.role === "user"
  const isSystem = message.role === "system"

  if (isSystem) {
    return (
      <div className="flex justify-center">
        <div className="text-xs text-muted-foreground bg-muted px-3 py-1 rounded-full">
          {message.content}
        </div>
      </div>
    )
  }

  const avatar = isUser 
    ? (message.avatar || userAvatarUrl)
    : (message.avatar || assistantAvatarUrl)
  
  const avatarFallback = isUser
    ? (message.avatarFallback || userAvatarFallback)
    : (message.avatarFallback || assistantAvatarFallback)

  return (
    <div
      className={cn(
        "flex gap-3",
        isUser ? "flex-row-reverse" : "flex-row"
      )}
    >
      <Avatar className="h-8 w-8">
        <AvatarImage src={avatar} />
        <AvatarFallback className="text-xs">{avatarFallback}</AvatarFallback>
      </Avatar>

      <div className={cn("flex flex-col gap-1", isUser ? "items-end" : "items-start")}>
        <div
          className={cn(
            "rounded-lg px-4 py-2 max-w-[70%] break-words",
            isUser
              ? "bg-primary text-primary-foreground"
              : "bg-muted"
          )}
        >
          <p className="text-sm whitespace-pre-wrap">{message.content}</p>
        </div>
        {showTimestamp && message.timestamp && (
          <span className="text-xs text-muted-foreground">
            {message.timestamp}
          </span>
        )}
      </div>
    </div>
  )
}

// Typing indicator component
export interface TypingIndicatorProps extends React.HTMLAttributes<HTMLDivElement> {
  avatarSrc?: string
  avatarFallback?: string
}

const TypingIndicator = React.forwardRef<HTMLDivElement, TypingIndicatorProps>(
  ({ className, avatarSrc, avatarFallback = "AI", ...props }, ref) => {
    return (
      <div ref={ref} className={cn("flex gap-3", className)} {...props}>
        <Avatar className="h-8 w-8">
          <AvatarImage src={avatarSrc} />
          <AvatarFallback className="text-xs">{avatarFallback}</AvatarFallback>
        </Avatar>
        <div className="flex items-center bg-muted rounded-lg px-4 py-2">
          <div className="flex gap-1">
            <span className="w-2 h-2 bg-muted-foreground rounded-full animate-bounce [animation-delay:-0.3s]"></span>
            <span className="w-2 h-2 bg-muted-foreground rounded-full animate-bounce [animation-delay:-0.15s]"></span>
            <span className="w-2 h-2 bg-muted-foreground rounded-full animate-bounce"></span>
          </div>
        </div>
      </div>
    )
  }
)
TypingIndicator.displayName = "TypingIndicator"

export { Chatbot, TypingIndicator }

// Export the composable chat hook for custom integrations
export { useObjectChat } from './useObjectChat';
export type { UseObjectChatOptions, UseObjectChatReturn } from './useObjectChat';
export type { ChatFilePart, ChatFileJsonValue } from './useObjectChat';
/** objectstack#40046 — what `useObjectChat({ onStopped })` is told after the person's Stop. */
export type { StoppedTurn } from './chat/stoppedTurn';
// objectstack#39249 — what a user turn carries besides the person's words.
export {
  MODEL_NOTE_PROVIDER_METADATA,
  LOCAL_ATTACHMENTS_PART_TYPE,
} from './chat/userTurn';
export type {
  ChatTurnExtras,
  ChatLocalAttachment,
  ChatLocalAttachmentState,
  ChatMessageAttachment,
} from './chat/userTurn';
/**
 * What `useObjectChat` emits from `messages` and `onSend` — neither the
 * `@object-ui/types` AUTHORING contract (which the hook used to declare while
 * API mode cast RUNTIME values into it) nor the runtime one (which would be a
 * lie about local mode's authored `'tool'` role and legacy tool states). See
 * the type's own doc for the survey that decided it (objectui#4424).
 */
export type { ObjectChatMessage } from './useObjectChat';
// ADR-0057 #8 — the AI-usage-indicator refresh seam (emitted on turn-finish / 429).
export { AI_USAGE_REFRESH_EVENT, emitAiUsageRefresh } from './useObjectChat';

// Export the agent catalog hook (talks to @objectstack/service-ai)
export { useAgents, resolveDefaultAgentName, PLATFORM_DEFAULT_AGENT, agentHasCapability } from './useAgents';
export type {
  UseAgentsOptions,
  UseAgentsReturn,
  AgentDescriptor,
  AgentCapabilities,
} from './useAgents';

// Export the AI-model picker allowlist hook (ADR-0028; GET /api/v1/ai/models).
export { useAiModels } from './useAiModels';
// objectstack#39291 — the composer's model picker, so a host's own first-question box offers the same choice.
export { ModelPicker } from './chat/ModelPicker';
export type { ChatbotModelOption } from './chat/types';
export type { UseAiModelsOptions, UseAiModelsReturn } from './useAiModels';

// Agent alias resolution — friendly console routes (`/ai/build`, `/ai/ask`) ↔
// built-in agent ids, robust across the Path A rename.
export {
  AGENT_ALIAS_GROUPS,
  agentAliasGroup,
  agentRouteName,
  resolveAgentParam,
  isBuiltinAgentName,
  isBuildAgent,
  isAskAgent,
} from './agentAliases';

// Export floating chatbot components
export { FloatingChatbot } from './FloatingChatbot';
export type { FloatingChatbotProps } from './FloatingChatbot';
// `useFloatingChatbot` and its three state/action/context types left the entry
// with zero importers outside the package; the trigger and panel read it from
// the module.
export { FloatingChatbotProvider } from './FloatingChatbotProvider';
export type { FloatingChatbotProviderProps } from './FloatingChatbotProvider';
export { FloatingChatbotTrigger } from './FloatingChatbotTrigger';
export type { FloatingChatbotTriggerProps } from './FloatingChatbotTrigger';
export { FloatingChatbotPanel } from './FloatingChatbotPanel';
export type { FloatingChatbotPanelProps } from './FloatingChatbotPanel';

// Export renderer to register the component with ObjectUI
export * from './renderer';

// Shared composition layer over the vendored AI Elements (used by both
// Studio's sidebar panel and Console's floating chatbot).
export { ChatbotEnhanced } from './ChatbotEnhanced';
// objectstack#39239 — what the composer attaches and how it names a refused
// file, for a host that draws its own question box from `AIElements.PromptInput`.
export {
  AttachmentRefusedNotice,
  CHAT_COMPOSER_ACCEPTED_FILE_TYPES,
  CHAT_COMPOSER_MAX_FILE_SIZE,
  promptMessageFiles,
  useAttachmentRefusalNotice,
} from './chat/composerAttachments';
export type { ComposerAttachmentRefusal } from './chat/composerAttachments';
// ADR-0038 L3 — the publish-health parse every publish-drafts host shares.
export { publishHealthFromResponse } from './publishHealth';
export type { PublishHealth } from './publishHealth';
export type {
  ChatbotEnhancedProps,
  ChatbotEnhancedToolInvocation,
  ChatSource as ChatbotEnhancedSource,
  ChatbotLabels,
  ChatTable,
  ToolDecisionSentence,
  ToolDecisionState,
} from './ChatbotEnhanced';

/**
 * The chat message contract of `@object-ui/plugin-chatbot` — the shape
 * `<ChatbotEnhanced>` renders and `uiMessagesToChatMessages()` produces.
 *
 * Named `ChatbotEnhancedMessage`, and ONLY that, since objectui#6349 (batch 5).
 * This barrel used to publish the same declaration as `ChatMessage` too, with
 * `ChatbotEnhancedMessage` a deprecated alias of it (objectui#4383). But
 * `@object-ui/types` also publishes a `ChatMessage` — the JSON/SDUI AUTHORING
 * contract (`ChatbotSchema['messages']`: `role` admits `'tool'`, `timestamp`
 * may be a `Date`) — so one natural name stood for two contracts across the
 * two packages, and an IDE auto-import picked between them by alphabet. That
 * is the defect objectui#4383 removed inside this package, at package scope.
 * Two meanings now have two names: `ChatMessage` is the authoring contract
 * (import it from `@object-ui/types`), and this is the runtime one.
 * `toRuntimeMessages` converts the first into the second.
 *
 * Pinned at compile time in `__tests__/chat-message-contract.test.ts`.
 *
 * `<Chatbot>` renders only the core fields; the enhanced surface (tool calls,
 * reasoning, sources, charts) is `<ChatbotEnhanced>`.
 */
export type { ChatbotEnhancedMessage } from './ChatbotEnhanced';

// Re-export the vendored Vercel AI Elements (Apache-2.0, src/elements/) so app
// authors who want to compose their own chat surface don't have to reach
// into deep paths. Wrappers (e.g. ConsoleFloatingChatbot) should consume
// these instead of dropping back to the legacy primitives.
export * as AIElements from './elements';

// UIMessage (AI SDK v6) → ChatbotEnhancedMessage adapter. Apps that hold raw
// `useChat` state can convert it to the shape `<ChatbotEnhanced>` expects.
export {
  uiMessageToChatMessage,
  uiMessagesToChatMessages,
  detectRecordHandoff,
  detectRecordWrite,
  detectAnswerSource,
  detectSampleDataCleanup,
  detectPackageRemoval,
  detectPendingApproval,
  extractDraftReview,
  chartsFromParts,
  chartAnswerParts,
  storedAnswerParts,
  storedAnswerData,
  STORED_ANSWER_DATA_PARTS,
  extractTables,
  TABLE_PART_TYPE,
  CHAT_TABLE_MAX_COLUMNS,
} from './mapMessages';
export type {
  ChartAnswerPart,
  StoredAnswerData,
  StoredAnswerPart,
  RecordWrite,
  RecordWriteField,
  SampleDataCleanup,
  PackageRemoval,
  PackageRemovalObject,
} from './mapMessages';
// The answer-source block's type: the union of the two published contracts it
// is lifted through (an object query's `source`, `query_dataset`'s
// `provenance`), under the name its consumers already import.
export type { AnswerSource } from './mapMessages';

// `@object-ui/types` ChatMessage (the JSON/SDUI AUTHORING contract) → the
// runtime `ChatbotEnhancedMessage` above. Exported for the same reason as the
// mappers on the line before: a host that holds authored messages and renders
// these components hits the drift (`role: 'tool'`, `timestamp: Date`, legacy
// tool states) and would otherwise reach for `as any` — which is exactly the defect
// objectui#4399 removed from this package's own three renderers. Every
// narrowing decision it makes is documented in `chatMessageAdapter.ts`.
export {
  authoredToRuntimeMessage,
  toRuntimeMessages,
  toRuntimeRole,
  toRuntimeTimestamp,
  toRuntimeToolState,
} from './chatMessageAdapter';

/**
 * The seam's INPUT contract: the authoring shape widened by the render-only
 * keys an API-mode value already carries. A host converting its own messages
 * with `toRuntimeMessages` never needs to name this — `ChatMessage` from
 * `@object-ui/types` is assignable to it — but a host that HOLDS such values
 * (having driven `useChat` itself, say) can now say so instead of casting
 * (objectui#4424).
 */
export type { SeamChatMessage, SeamToolInvocation } from './chatMessageAdapter';

// Display helper used internally by ChatbotEnhanced, exported for app authors
// composing their own chat surface. `unwrapToolResult` and `summarizeChatError`
// left the entry with zero importers outside the package.
export { humanizeToolName } from './tool-display';

// HITL (Human-In-The-Loop) pending-actions inbox. Talks to
// `@objectstack/service-ai` at `/api/v1/ai/pending-actions/*`. Shared
// between Console's workspace inbox page and Studio's assistant
// builder panel.
export { usePendingActions } from './usePendingActions';
export type {
  UsePendingActionsOptions,
  UsePendingActionsReturn,
  PendingActionRow,
  PendingActionStatus,
  ApproveOutcome,
  RejectOutcome,
} from './usePendingActions';
export { AiPendingActionsInbox } from './AiPendingActionsInbox';
export type { AiPendingActionsInboxProps } from './AiPendingActionsInbox';

// Inline HITL bridge for the chat surface. Indexes pending-action ids
// produced by the framework's tool result envelope and wires the inline
// approve / reject buttons to the REST endpoints above.
export { useHitlInChat } from './useHitlInChat';
export type {
  UseHitlInChatOptions,
  UseHitlInChatReturn,
  ContinueContext,
  DecisionFailureOutcome,
} from './useHitlInChat';
// objectstack#30223 — the marker on the continuation turn `useHitlInChat`
// sends after 确认 / 取消; readers skip such a turn instead of showing it as
// the person's own words.
export { isHitlContinuation } from './hitlContinuation';

// The card an AI's clarifying question is answered on: questions in,
// `onAnswer(text)` / `onSkip()` out. The host detects the question and
// decides when the card replaces the composer.
export { QuestionCard } from './QuestionCard';
export type { QuestionCardProps, QuestionCardQuestion, QuestionCardOption } from './QuestionCard';
// ChatbotEnhanced keeps a skipped question skipped per conversation in
// localStorage under this prefix; a host's sign-out cleanup clears it.
export { QUESTION_SKIP_STORAGE_PREFIX } from './chat/questionSkip';

// The card that lists the drafts an ask turn saved (the `data-draft-review`
// part), with Studio review links. `ChatbotEnhanced` draws it itself; the
// reader is exported for hosts that render their own transcript.
export { DraftReviewCard } from './chat/DraftReviewCard';
export type { DraftReviewCardProps, DraftReviewPublishResult } from './chat/DraftReviewCard';
