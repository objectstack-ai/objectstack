# @object-ui/plugin-chatbot

Chatbot interface plugin for Object UI with full AI SDUI support, built on
[Vercel AI Elements](https://elements.ai-sdk.dev) (Apache-2.0) and
[shadcn/ui](https://ui.shadcn.com) (MIT).

> Why AI Elements? They give us a production-grade, shadcn-style chat
> surface — conversation, message bubbles, streaming reasoning, tool calls,
> sources, code blocks, suggestions — that already matches our Tailwind 4
> design tokens. We vendor them into `src/elements/` so we can ship without a
> network dep, and we wrap them inside `ChatbotEnhanced` to keep the public
> ObjectUI prop API stable. See [Architecture](#architecture) below.

## Installation

```bash
npm install @object-ui/plugin-chatbot
```

## Usage

### Basic (Local/Demo Mode)

`ChatbotEnhancedMessage` is this package's runtime message contract, and `role` on it is
the closed union `'user' | 'assistant' | 'system'`. Annotate the state with it:
an unannotated array literal widens `role` to `string`, which `<Chatbot>` then
refuses.

```tsx
import { useState } from 'react';
import { Chatbot, type ChatbotEnhancedMessage } from '@object-ui/plugin-chatbot';

function App() {
  const [messages, setMessages] = useState<ChatbotEnhancedMessage[]>([
    {
      id: '1',
      role: 'assistant',
      content: 'Hello! How can I help you today?'
    }
  ]);

  const handleSend = (content: string) => {
    const newMessage: ChatbotEnhancedMessage = {
      id: Date.now().toString(),
      role: 'user',
      content
    };
    setMessages([...messages, newMessage]);
  };

  return (
    <Chatbot
      messages={messages}
      onSendMessage={handleSend}
      placeholder="Type your message..."
    />
  );
}
```

### AI Streaming Mode (service-ai)

When `api` is set in the schema, the chatbot connects to a backend SSE endpoint
using `@ai-sdk/react` v4 (Vercel UI Message Stream protocol) for streaming,
tool-calling, and production-grade chat:

```tsx
import '@object-ui/plugin-chatbot';

const schema = {
  type: 'chatbot',
  api: '/api/v1/ai/chat',
  model: 'gpt-4o',
  systemPrompt: 'You are a helpful assistant.',
  streamingEnabled: true,
  conversationId: 'conv-123',
  messages: [
    { id: '1', role: 'assistant', content: 'Hello! Ask me anything.' }
  ],
  placeholder: 'Type your message...',
};
```

### Using the `useObjectChat` Hook

For custom integrations, you can use the `useObjectChat` hook directly:

```tsx
import { useObjectChat } from '@object-ui/plugin-chatbot';

function MyChat() {
  const {
    messages,
    isLoading,
    error,
    sendMessage,
    stop,
    reload,
    clear,
    isApiMode,
  } = useObjectChat({
    api: '/api/v1/ai/chat',
    model: 'gpt-4o',
    systemPrompt: 'You are helpful.',
  });

  return (
    <div>
      {messages.map(msg => (
        <div key={msg.id}>{msg.content}</div>
      ))}
      {isLoading && <button onClick={stop}>Stop</button>}
      {error && <button onClick={reload}>Retry</button>}
    </div>
  );
}
```

#### What `messages` actually contains

`messages` — and the `onSend(content, messages)` callback fed from it — is
typed `ObjectChatMessage[]`, exported from this package. It is deliberately
neither of the two message contracts nearby, because neither is true of both
modes (objectui#4424):

- **Not `@object-ui/types`' authoring `ChatMessage`.** In API mode the values
  come from the runtime mapper and carry `charts`, and `pendingActionId` on
  each tool invocation — the inline charts and the approval card. The
  authoring contract declares neither, so rebuilding
  a message field-by-field from it deletes both, and the compiler agrees.
  API mode also produces the AI SDK's three approval states
  (`'approval-requested'` / `'approval-responded'` / `'output-denied'`), which
  the authoring contract refuses — they are runtime-only (objectui#10018).
- **Not this package's runtime `ChatbotEnhancedMessage` either.** In local mode an authored
  `'tool'` role and the legacy `'partial-call'` / `'call'` / `'result'` tool
  states pass through untouched; they are folded only at the render seam
  (`toRuntimeMessages`, `chatMessageAdapter.ts`).

`ObjectChatMessage` is **not** a subtype of the authoring `ChatMessage`
(objectui#10018): its tool invocations can carry those three runtime-only
approval states. So an `onSend` callback that declares its parameter as the
authoring `ChatMessage[]` does not type-check — declare `ObjectChatMessage[]`,
which is also what lets you *read* the keys above. `timestamp` is always a
`string` here: both modes absorb an authored `Date` before emitting.

#### Where the assistant's view starts

In a long conversation the assistant sees only the later part directly.
`useObjectChat` takes the host's last read of the conversation as the option
`conversationRead`, and `<ChatbotEnhanced>` draws one line above the first
message the assistant sees. No server sends that window yet. What to pass, what
is drawn and when it goes away:
[Where the assistant's view starts](https://objectstack.ai/docs/frontend/plugins/plugin-chatbot#where-the-assistants-view-starts-conversationread).

## Schema-Driven Usage

### Discovering Backend Agents

Use `useAgents` to fetch the list of agents exposed by `@objectstack/service-ai`
at `GET {apiBase}/agents`. This is what the global console FAB uses to populate
its in-header agent picker:

```tsx
import { useAgents } from '@object-ui/plugin-chatbot';

function AgentPicker() {
  const { agents, isLoading, error } = useAgents({
    apiBase: 'http://localhost:3000/api/v1/ai',
    // Optional fallback list shown when the backend is unreachable
    fallback: [{ name: 'data_chat', label: 'Data Chat' }],
  });

  if (isLoading) return <span>Loading agents…</span>;
  if (error) return <span>Backend unreachable</span>;

  return (
    <select>
      {agents.map(a => (
        <option key={a.name} value={a.name}>{a.label}</option>
      ))}
    </select>
  );
}
```

Each agent's chat endpoint is `POST {apiBase}/agents/{name}/chat` — pass that
URL as the `api` option to `useObjectChat` to talk to it.

### Console Integration

The console (`@object-ui/app-shell`) auto-mounts a global floating chatbot
when `useDiscovery().isAiEnabled` is true. Configure the backend in your
console `.env`:

```bash
# AI service endpoint (defaults to ${VITE_SERVER_URL}/api/v1/ai when unset)
VITE_AI_BASE_URL=http://localhost:3000/api/v1/ai
# Default agent to select on first open (must match an agent name returned
# by GET ${VITE_AI_BASE_URL}/agents)
VITE_AI_DEFAULT_AGENT=sales_copilot
```

The picker lets the user switch agents at runtime; switching transparently
remounts the chat hook against the new agent's `/chat` endpoint.

The floating panel is responsive by default. On desktop it uses the configured
`panelWidth` / `panelHeight`; on narrow browser viewports it expands between
safe side gutters, stays above the mobile bottom navigation area, and hides the
FAB while open so the close button in the panel header is the only active
dismiss control.

During a conversation, the chat surface renders an inline assistant responding
indicator while the backend is streaming, keeps message actions quiet until
hover/focus, and summarizes backend failures into a compact retryable notice
with optional technical details. The prompt submit control also becomes a
dedicated stop button while a response is in progress.

This plugin automatically registers with ObjectUI's component registry when imported:

```tsx
import '@object-ui/plugin-chatbot';

// Local/demo mode
const demoSchema = {
  type: 'chatbot',
  messages: [
    { id: '1', role: 'assistant', content: 'Hello!' }
  ],
  placeholder: 'Type your message...',
  autoResponse: true,
};

// AI streaming mode
const aiSchema = {
  type: 'chatbot',
  api: '/api/v1/ai/chat',
  model: 'gpt-4o',
  systemPrompt: 'You are a helpful assistant.',
  streamingEnabled: true,
  messages: [],
  placeholder: 'Ask the AI...',
};
```

## Two Operating Modes

| Feature | Local/Demo Mode | AI Streaming Mode |
|---------|----------------|-------------------|
| `api` | Not set | Set to SSE endpoint |
| Responses | Auto-response (configurable) | Real AI streaming via SSE |
| Streaming | Simulated | Full SSE streaming |
| Tool calling | N/A | Supported via vercel/ai |
| Stop/Reload | Stop cancels timer | Stop interrupts stream |
| Backend | None required | service-ai (IAIService) |

## Links

- 📚 [Documentation](https://objectstack.ai/docs/frontend/plugins/plugin-chatbot)
- 📦 [npm package](https://www.npmjs.com/package/@object-ui/plugin-chatbot)
- 📝 [Changelog](./CHANGELOG.md)
- 🐛 [Report an issue](https://github.com/objectstack-ai/objectui/issues)
- 🤝 [Contributing Guide](https://github.com/objectstack-ai/objectstack/blob/main/CONTRIBUTING.md)
- 🗺️ [Roadmap](https://github.com/objectstack-ai/objectstack/blob/main/ROADMAP.md)

## Architecture

Internally the chatbot is composed from three layers:

```
┌─────────────────────────────────────────────────────┐
│  ChatbotEnhanced (public surface, stable props)     │
│  ├─ Conversation / Message  (AI Elements)           │
│  ├─ PromptInput  (AI Elements)                      │
│  └─ Suggestion / Reasoning / Tool  (AI Elements)    │
├─────────────────────────────────────────────────────┤
│  src/elements/                                      │
│  Vendored Vercel AI Elements + missing shadcn       │
│  primitives (button-group, input-group). Rewritten  │
│  to import from `@object-ui/components`. Do NOT     │
│  edit — re-sync from registry.ai-sdk.dev.           │
├─────────────────────────────────────────────────────┤
│  @object-ui/components (shadcn + Tailwind 4)        │
└─────────────────────────────────────────────────────┘
```

The vendored components are also re-exported under a namespace for advanced
users who want to compose their own chat surface:

```tsx
import { AIElements } from '@object-ui/plugin-chatbot';

<AIElements.Conversation>
  <AIElements.ConversationContent>
    <AIElements.Message from="assistant">
      <AIElements.MessageContent>Hello.</AIElements.MessageContent>
    </AIElements.Message>
  </AIElements.ConversationContent>
</AIElements.Conversation>;
```

### The `ChatbotEnhancedMessage` type

`ChatbotEnhancedMessage` is this package's one message contract — the shape
`<ChatbotEnhanced>` renders and the mappers below produce. On top of the core
`id` / `role` / `content` / `timestamp` / `avatar` / `avatarFallback` fields it
carries the streaming and agent-process keys (`streaming`, `toolInvocations`,
`reasoning`, `sources`, `traceId`, `charts`), all optional.

```tsx
import type { ChatbotEnhancedMessage } from '@object-ui/plugin-chatbot';
```

Its tool invocations are `ChatbotEnhancedToolInvocation`, also exported here.

`ChatMessage` is **not** exported from this package. That name belongs to
`@object-ui/types`, where it is the **JSON/SDUI schema** type
(`ChatbotSchema['messages']`, `role` includes `'tool'`, `timestamp` may be a
`Date`) — the authoring contract, not the React runtime one. Import the schema
type from `@object-ui/types` and the runtime type from this package.

> Migrating: this package used to publish the runtime shape as `ChatMessage`
> too, with `ChatbotEnhancedMessage` a deprecated alias of it (objectui#4383).
> One name for two contracts across the two packages let an auto-import pick
> the wrong one, so the runtime name is now `ChatbotEnhancedMessage` alone
> (objectui#6349). Replace `import { type ChatMessage } from
> '@object-ui/plugin-chatbot'` with `ChatbotEnhancedMessage` — the shape is
> unchanged.

### Authoring → runtime: `toRuntimeMessages`

The two contracts are both deliberate, so they drift — and the conversion
between them is a real decision, not a formality. If you hold **authored**
messages (`@object-ui/types`) and want to render them with the components in
this package, convert them; do not cast:

```tsx
import type { ChatMessage as AuthoredChatMessage } from '@object-ui/types';
import { ChatbotEnhanced, toRuntimeMessages } from '@object-ui/plugin-chatbot';

function MyAuthoredChat({ messages }: { messages: AuthoredChatMessage[] }) {
  return <ChatbotEnhanced messages={toRuntimeMessages(messages)} />;
}
```

| key | authoring (`@object-ui/types`) | runtime (this package) | what the adapter decides |
|---|---|---|---|
| `role` | `'user' \| 'assistant' \| 'system' \| 'tool'` | `'user' \| 'assistant' \| 'system'` | a `'tool'` message **is an assistant message**: it renders as an assistant bubble with its content shown. `'system'` keeps its own role (`<Chatbot>` renders it as a centred pill). |
| `timestamp` | `string \| Date` | `string` | a `Date` becomes its ISO 8601 string. The runtime renders the timestamp straight into a React child, where an object throws. |
| `toolInvocations[].state` | AI SDK v6 states **except** the three approval states, **+ legacy** `'partial-call' \| 'call' \| 'result'` | v6 states only | the legacy spellings map to `'input-streaming'` / `'input-available'` / `'output-available'` — the mapping the authoring type's own docs declare. `'approval-requested'` / `'approval-responded'` / `'output-denied'` are runtime-only and not authorable (objectui#10018); the adapter's input still admits them, because API-mode values carry them. |
| everything else | — | — | passed through untouched, including keys the runtime contract does not declare. |

The three registered SDUI renderers (`chatbot`, `chatbot-enhanced`,
`chatbot-floating`) use this adapter; they used to use `messages as any`, which
compiled away the intentional drift and any accidental drift with it
(objectui#4399). `authoredToRuntimeMessage` is the single-message variant, and
`toRuntimeRole` / `toRuntimeTimestamp` / `toRuntimeToolState` are the individual
decisions if you need one on its own.

### Message mapping helpers

If you wire `@ai-sdk/react`'s `useChat()` directly and want to render its
`UIMessage[]` with `<ChatbotEnhanced>`, use the exported mappers instead
of writing your own — they handle `parts: [{ type: 'text' | 'reasoning'
| 'tool-*' | 'source-*' }]`, the streaming-cursor flag, and the legacy
`msg.toolInvocations` fallback:

```tsx
import { useChat } from '@ai-sdk/react';
import { DefaultChatTransport } from 'ai';
import {
  ChatbotEnhanced,
  uiMessagesToChatMessages,
  type ChatbotEnhancedProps,
} from '@object-ui/plugin-chatbot';

declare const handleSend: ChatbotEnhancedProps['onSendMessage'];

function MyChat() {
  const { messages, status } = useChat({
    transport: new DefaultChatTransport({ api: '/api/chat' }),
  });
  const isStreaming = status === 'streaming' || status === 'submitted';
  return (
    <ChatbotEnhanced
      messages={uiMessagesToChatMessages(messages, { isStreaming })}
      onSendMessage={handleSend}
    />
  );
}
```

`uiMessageToChatMessage(msg, { streaming })` is the single-message
variant. Both are also used internally by `useObjectChat`, so the
mapping logic stays consistent across direct and managed usage.

### Surface chrome

`ChatbotEnhanced` defaults to `surface="card"`, which keeps the bordered panel
chrome suitable for dashboards, sidebars, and floating chat windows. Full-page
chat routes can use `surface="plain"` to remove the outer panel border and let
messages, controls, and the prompt input sit in a continuous workspace:

```tsx
import { ChatbotEnhanced, type ChatbotEnhancedMessage } from '@object-ui/plugin-chatbot';

declare const messages: ChatbotEnhancedMessage[];

<ChatbotEnhanced
  messages={messages}
  surface="plain"
  hideClearBar
/>;
```

A host can add its own row to the prompt area with `promptHeaderSlot`. The row
is laid out in flow directly above the prompt input (and outside its form), so
the conversation gives up the room and the row never covers the input or the
last message. Content that renders nothing takes no space. Use it for standing
affordances such as an "unpublished changes" bar; `promptOverlaySlot` stays the
absolute-positioned overlay for slash-command palettes.

```tsx
import { ChatbotEnhanced, type ChatbotEnhancedMessage } from '@object-ui/plugin-chatbot';

declare const messages: ChatbotEnhancedMessage[];
declare const pendingChanges: number;

<ChatbotEnhanced
  messages={messages}
  surface="plain"
  promptHeaderSlot={pendingChanges > 0 ? <div>{pendingChanges} changes are not published yet</div> : null}
/>;
```

### Agent process visibility

`ChatbotEnhanced` defaults to an end-user friendly agent process view. Tool
calls are grouped into a compact activity summary, repeated calls collapse into
one row, raw tool names are hidden, and reasoning text is not rendered. This
keeps the final answer as the primary reading target while still showing that
the assistant is doing work.

In API mode the chat sends `streamRounds: true` (`AiAgentChatRequestSchema`; any
other endpoint ignores it), so a server that supports it streams the answer as the model writes it. A remark
the agent makes before calling a tool ("let me check") streams the same way,
because the server only knows it was not the answer once the tool is called. The
server then marks that text (`isRoundNarrationPart` in `@objectstack/spec/ai`),
and the chat moves it out of the answer into `message.narration`, shown above the
steps while they are expanded. It is not sent back to the agent, and a reloaded
conversation does not have it.

Use `processVisibility="debug"` for developer or admin trace surfaces that need
the full reasoning panel, raw tool names, tool parameters, and tool results:

```tsx
import { ChatbotEnhanced, type ChatbotEnhancedMessage } from '@object-ui/plugin-chatbot';

declare const messages: ChatbotEnhancedMessage[];

<ChatbotEnhanced
  messages={messages}
  processVisibility="debug"
/>;
```

Use `processVisibility="hidden"` when a host wants to suppress non-interactive
agent activity entirely. Human-in-the-loop approvals and draft review actions
remain visible so users can still complete required decisions.

An approval card's header badge reads the same decision as the line under it, so
the two agree after a press and on a restored conversation; once the tool part
has an answer of its own, the card shows that. A tool made from an app action is
titled with the action's label in the reader's language, from the app's
translations or the object definition the host's adapter serves. Where neither
names the action, the title is the tool name in words. The card adds the label
of the object the action is on ("Close · Case"), so two actions of one name
differ; the step line adds it only where two of its steps have one label.

After an approved action has run, the card and the AI Approvals inbox say what
the action itself says it did: the `successMessage` of its result, plain text
the server wrote in the language of the person who approved. Without one they
keep their own words: "Approved — action executed." on the card, "Executed" in
the inbox. The inbox's details panel closes when its action leaves the open tab,
so that line is not behind it.

In every mode, an answer whose data tools returned a `source` block ends with
one collapsed "How this was computed" block: per tool, the object, the filter,
the grouping, the aggregations, how many records the figures cover, and whether
only the reader's visible records were read. It draws that block alone, never
the rest of the tool payload.

When an answer carries a verified record-citations part (the
`data-record-citations` part, `RecordCitationsSchema` in `@objectstack/spec/ai`),
the console draws it beside that block, one chip per citation showing the quoted
passage, and verifies nothing again; a part that does not parse draws nothing.
Nothing is listed before the turn draws an answer (text, a question card, or,
once the turn has ended, a chart or a draft review): the list reaches the chat
before the answer's first word.
The chips appear on a live answer whose stream carries the part, and are drawn
again when the conversation is reloaded or reopened: the history rebuild, the
display cache and the `useObjectChat` store rebuild keep the data parts one
allow-list names (`STORED_ANSWER_DATA_PARTS`: charts and record citations). A
chip calls
`onOpenRecord({ objectName, recordId, anchor })`, and the console opens the
record at the cited body section (`?section=ANCHOR`).

Console hosts also keep a sanitized browser-side display cache for the active
conversation. If the backend conversation record is available but returns no
message rows on refresh, the UI can restore user/assistant text plus grouped
tool names and states. The cache intentionally omits reasoning, tool
parameters, and raw tool results.

### Question card

`QuestionCard` is the card an AI's clarifying question is answered on. It is a
pure component: pass the questions you parsed and handle the two events. It
does not detect the question or send anything itself.

```tsx
import { QuestionCard } from '@object-ui/plugin-chatbot';

export function PendingQuestion({ messageId, onSend, onDismiss }: {
  messageId: string;
  onSend: (text: string) => void;
  onDismiss: () => void;
}) {
  return (
<QuestionCard
  key={messageId}            // a new question is a new card
  questions={[
    {
      header: 'Region',
      question: 'Which region should the total cover?',
      options: [
        { label: 'All regions', description: 'Every region added together', recommended: true },
        { label: 'East only' },
      ],
    },
  ]}
  announce                   // "A question is waiting for your answer" in a polite live region
  onAnswer={onSend}
  onSkip={onDismiss}
/>
  );
}
```

- One question: a click on an option calls `onAnswer` with its label at once.
- Two questions: an option on the first moves to the second; the second waits
  on Send with a one-line summary, and Back keeps both choices. The answer is
  one `header: answer` line per question; the question text stands in for a
  missing `header`.
- The last row, "Type something else…", takes a one-line answer; typing clears
  the picked option and Enter moves on or sends.
- Keys act only while focus is inside the card, which never takes focus on its
  own: 1–4 pick, ↑/↓ move, Ctrl/⌘+Enter moves on or sends.
- Choices survive a re-render, so after a failed send the user can press Send
  again; remount the card with a new `key` for a new question.
- Strings come from the `chatbot.questionCard.*` keys of `@object-ui/i18n`; the
  card is right-to-left in Arabic.

`ChatbotEnhanced` draws the card itself. When a turn ends on a question tool's
result that `parseAskQuestionEnvelope` (`@objectstack/spec/ai`) reads — the
question envelope, or a legacy `ask_which` result — and the envelope's `reply`
is the turn's last text, the card takes the composer's place:

- It shows only once the stream has ended, and never while a typed message is
  queued, while a write approval waits in the same turn, after a skip, or on a
  `readOnly` transcript.
- The composer is not unmounted: it is hidden and `inert`, so a draft and its
  attachments come back after Skip or an answer.
- An answer is sent through `onSendMessage` as the next user message. If the
  send fails and the message is rolled back, the card returns with its choice.
- Skip is remembered on this device, per conversation, when the host passes
  `conversationId`: the key is `QUESTION_SKIP_STORAGE_PREFIX` followed by
  `:` and the conversation id. A host's sign-out cleanup should clear that
  prefix.
- The conversation draws the question from its envelope: pending, the question
  alone; answered or skipped, a collapsed "AI asks: …" that expands to its
  options. Copy still copies the full reply, and a pending question has no
  Regenerate.

### Draft review card

`DraftReviewCard` lists the drafts an ask turn saved, under the answer. A host
whose admin skill saves metadata drafts from the chat ends such a turn with one
`data-draft-review` part (`DRAFT_REVIEW_PART_TYPE`, whose data is a
`DraftReviewListSchema` list from `@objectstack/spec/ai`). `ChatbotEnhanced`
reads the part through that schema (`extractDraftReview`) and draws the card
itself; a part the schema refuses draws nothing.

```tsx
import { DraftReviewCard } from '@object-ui/plugin-chatbot';
import type { DraftReviewListParsed } from '@objectstack/spec/ai';

export function TurnDrafts({ review, navigate }: {
  review: DraftReviewListParsed;
  navigate: (path: string) => void;
}) {
  return (
    <DraftReviewCard
      review={review}
      onOpenReviewLink={navigate}                     // in-app navigation keeps the live conversation
      reviewLinkHref={(path) => `/_console${path}`}  // the router's basename, for a new tab
    />
  );
}
```

- One row per draft: its label (or name), its type, the verdict as a badge
  ("Will publish", "N problems", or "Verdict withheld" when no verdict was
  read) and a Review link to the draft's own review in Studio. A verdict read
  by the save rather than at the turn's end says "checked when saved".
- Rows are grouped by package, in save order; each package has one "Review and
  publish" link to its Pending changes drawer in App Studio. `omitted` shows as "+N more".
- With `onPublishDraft`, each row has a Publish button that publishes that one
  draft as the signed-in person. The host sends the item's own publish with
  the row's `version` as the body's `draftVersion`, so a draft changed since
  the turn is refused (`409 METADATA_CONFLICT`) and nothing is published. The
  button is enabled only on a row with a `version` and a publishable verdict;
  any other row shows it disabled with the reason. The row keeps the result:
  "Published", "Changed since this turn", or the platform's refusal with its
  code. The Console's chat pane passes a host that does exactly this.
  Without the prop the card has no publish control. It never discards: a person
  discards in Studio, through the links.
- A plain click on a link calls `onOpenReviewLink` with the Console path; a
  modified or middle click keeps the browser's own behaviour, on the href
  `reviewLinkHref` returns. Without either prop the links are ordinary anchors
  on the path itself.
- `useObjectChat` keeps the list by turn for as long as it is mounted. A host
  that replaces the streamed thread with the stored one (`setMessages`, after a
  Stop, a broken stream, a Retry or a Regenerate) still draws the card, under
  that turn's last answer, and `ChatbotEnhanced` keeps each row's publish
  result. An answer of the turn that brings a list of its own draws that one.
- The part is not one of `STORED_ANSWER_DATA_PARTS`, so a conversation reloaded
  from history shows no card.
- Strings come from the `chatbot.draftReview.*` keys of `@object-ui/i18n`.

### Continue a stopped turn

An ask turn can stop before it is done, on a time, token or round limit,
answering with what it read so far. When the server can carry that turn on, it
ends the turn with one `data-turn-end` part (`TURN_END_PART_TYPE`, whose data
is a `TurnEndSchema` object from `@objectstack/spec/ai`) and stores the same
object on the turn's last message (`AiConversationMessageSchema.turnEnd`).
`ChatbotEnhanced` reads it through that schema and draws a Continue control
under the answer; a part the schema refuses draws nothing.

```tsx
import { ChatbotEnhanced, toRuntimeMessages, useObjectChat } from '@object-ui/plugin-chatbot';

export function AskChat({ api, conversationId }: { api: string; conversationId: string }) {
  const chat = useObjectChat({ api, conversationId });
  return (
    <ChatbotEnhanced
      messages={toRuntimeMessages(chat.messages)}
      isLoading={chat.isLoading}
      onSendMessage={chat.sendMessage}
      onResumeTurn={chat.resumeTurn}   // API mode only; absent, no Continue is drawn
    />
  );
}
```

- Continue is drawn only under the conversation's last answer, when the turn
  end says `resumable: true` with `resumesLeft` above zero, nothing is
  streaming and the view is not read-only. It shows how many resumes are left.
  It is not offered while an earlier answer still holds an answered tool
  approval: the chat runtime would write the resume into that answer instead.
  Whether a turn may be resumed is the server's call; the chat never reads it
  from `reason`. An answer the person stopped is not offered one, and neither
  is an answer whose resume broke off while the last read of the conversation
  holds a newer turn end than the one on screen.
- Pressing it calls `onResumeTurn` with the turn end's `turnId`.
  `useObjectChat().resumeTurn` sends a chat request with
  `resume: { turnId }` (`AiChatRequestSchema.resume`) and no new user message,
  so no user bubble appears, and the rest of the answer streams into the same
  answer. The newest turn end on that answer decides whether Continue is
  offered again.
- The added text starts a paragraph of its own. A long answer that Continue
  added text to is not folded when its stream ends, because the new text is at
  its end; a Collapse button folds it. The mapped message says so as
  `continued`, which a reload does not restore: it draws each resumed part as
  an answer of its own.
- A message sent after the answer makes it no longer the last one, so Continue
  goes away.
- The turn end is one of `STORED_ANSWER_DATA_PARTS`, so Continue survives a
  reload from server history and from the message cache.
- Strings come from the `chatbot.continueTurn.*` keys of `@object-ui/i18n`.

#### Stop the turn on the server: `turnStopApiBase`

Closing the stream alone tells the server nothing. With `turnStopApiBase` set
to the AI service base (the console passes `/api/v1/ai`), the person's Stop
first sends `POST {turnStopApiBase}/conversations/:id/turns/:turnId/stop`
(`StopAiTurnResponseSchema` from `@objectstack/spec/api`) for the turn in
flight, then closes the stream:

```tsx
import { useObjectChat } from '@object-ui/plugin-chatbot';

export function useAskChat(api: string, conversationId: string) {
  return useObjectChat({ api, conversationId, turnStopApiBase: '/api/v1/ai' });
}
```

- The stop addresses the last chat request's `conversationId` and its
  `turnId`, or `resume.turnId` on a resume. It is sent only while a request is
  in flight, with `keepalive`, and is not awaited: the stream closes at once.
- It rides the host's authenticated `apiFetch` (`SchemaRendererContext`) when
  one is mounted, with `credentials: 'include'`, like the package's other
  route clients; otherwise the global `fetch`.
- The turn is labelled Stopped (`TurnStoppedNote`, "Stopped · Changes already
  made are not undone.") only on the server's word: a stop answered
  `stopped` or `already_stopped`, or a stored turn end with `stopped: true`.
  The hook sets `stopped: true` on the turn's last message, and
  `ChatbotEnhanced` draws the note under a message with `stopped` once it is
  not streaming. A refused or failed stop, `already_ended`, or no
  `turnStopApiBase` draws nothing, because the turn may still be running.
- After a reload the label comes from the stored turn end, which a stopped
  turn keeps on its last stored message of any kind: the answer, or the
  person's own message when the stop came before any round was stored.
- A stopped turn is never run again: a Regenerate or a resume that names it is
  answered with its stopped turn end and runs nothing.
- Strings come from the `chatbot.turnStopped.*` keys of `@object-ui/i18n`.

#### After Stop: `onStopped`

Without a stop the server holds (no `turnStopApiBase`, or a server that does
not serve the route yet), the server keeps working after a Stop and stores
the turn's final answer before it would have streamed it, so an answer the
person stopped can still land in the conversation. The AI SDK's Stop never reaches `onError`, so in API
mode `useObjectChat` reports it separately:

```tsx
import { useObjectChat, type StoppedTurn } from '@object-ui/plugin-chatbot';

export function useChatWithStop(
  api: string,
  conversationId: string,
  lookForStoredAnswer: (turnId: string) => void,
) {
  return useObjectChat({
    api,
    conversationId,
    onStopped: ({ turnId }: StoppedTurn) => {
      if (turnId) lookForStoredAnswer(turnId);
    },
  });
}
```

- `onStopped` fires after the person's Stop (the `stop` the hook returns)
  ends a turn. `turnId` is the turn the stopped request was sent for: a
  resume's `resume.turnId`, otherwise the request's top-level `turnId`;
  `null` when it named none.
- It fires from the first render that shows the chat idle (`isLoading`
  false), so a host that reads its own loading state sees the chat as idle.
  A new request before that render drops the report.
- The stop the SDK makes itself when the chat unmounts does not fire it.
- A host compares the stored answer's `turnId` with it before showing that
  answer: a stored thread that still ends on an earlier turn's answer is not
  the stopped turn's. The console's chat pane looks at once and then at about
  2, 7, 17, 37 and 77 seconds after the Stop, and stops when the person sends
  again.
- After a Continue the turn keeps its `turnId` and its earlier answer, so the
  `turnId` alone finds the answer the person had before. `onStopped` then also
  gives `resumedAnswerIn(messages)`: whether the conversation as read from the
  store holds the answer this Continue gave. Until it does, a host leaves the
  streamed text on screen. `onError(error, turn)` names the turn the same way
  for a stream that broke off, so a host can look for the answer even when its
  first read of the conversation fails with the connection. Both leave
  `resumedAnswerIn` out on a request that was no Continue, and no Retry or
  Regenerate right after one.
- A Regenerate after a Stop re-sends the stopped turn's `turnId`, so the
  server's per-turn dedup answers from the store when the answer was stored.
- `reload` (Retry and Regenerate) names the turn its question belongs to, in a
  restored conversation as in a live one: the `turnId` on the restored message
  (`initialMessages`, or `setMessages` with the stored rows), and the message's
  own id only when it carries none. Its request ends on that question, also when
  the turn has more than one answer. The server then knows the turn, and does
  not run and store the question a second time.
- `reload` does nothing while a request runs.
- A `reload` the server refused before any answer puts back the thread it was
  pressed on, the question and the answer with it, and `error` says the refusal.
  A turn that Continue carried on is drawn by the host instead, as below.
- The server answers a turn it knows with the turn's last answer alone, as text.
  On a turn that Continue carried on, a `reload` therefore leaves the thread
  short of what the store holds: the earlier answers, and every tool step and
  turn end. When it has ended, `useObjectChat({ onRerunEnd })` names the turn,
  with `carriedOn: true`; `onStopped` and `onError` name it the same way when
  the request was stopped or failed. A host then reads the conversation and
  draws it with `setMessages`, as the console's chat pane does. Until that read
  is in, the earlier answers are not on screen. A request the server refused
  leaves the question alone on screen, and the chat draws no control to ask it
  again there: Regenerate sits under an answer, so it is back once the host has
  drawn the stored ones.
- A message sent before that read is in moves the thread on, and no callback
  names its answered turn as one to read. A host that drops the read then has to
  read again when that request has ended, as the console's chat pane does.
- When the Continue still runs after the time the server waits for it, or stored
  no answer, `reload` is given the earlier answer again. The console then keeps
  looking for the Continue's answer for as long as after a Stop.

### Rate and save an answer: `rateAnswers`, `saveAnswers`

Two switches on `ChatbotEnhanced` add member controls to a finished assistant
answer. Both are off by default: a host turns one on where its AI service
serves the routes that control calls.

```tsx
import { ChatbotEnhanced, toRuntimeMessages, useObjectChat } from '@object-ui/plugin-chatbot';

export function AskChat({ api, conversationId }: { api: string; conversationId: string }) {
  const chat = useObjectChat({ api, conversationId });
  return (
    <ChatbotEnhanced
      messages={toRuntimeMessages(chat.messages)}
      isLoading={chat.isLoading}
      onSendMessage={chat.sendMessage}
      conversationId={conversationId}   // both controls address this conversation
      rateAnswers
      saveAnswers
    />
  );
}
```

| Prop | Type | Default | What it does |
|:--|:--|:--|:--|
| `rateAnswers` | `boolean` | `false` | Draws a thumbs up / thumbs down pair on each finished answer |
| `answerFeedbackApiBase` | `string` | `/api/v1/ai` | The AI service base the rating routes hang off |
| `saveAnswers` | `boolean` | `false` | Draws a Save button on each finished answer whose turn ran an object query, and the composer's "Saved questions" panel |
| `answerSaveApiBase` | `string` | `/api/v1/ai` | The AI service base the save routes hang off |

- `rateAnswers`: a thumb opens a short form with an optional note of up to 500
  characters, and nothing is sent until the member presses Send. The stored
  rating draws pressed, and the member can change or remove it. The control
  calls `GET`, `POST` and `DELETE
  {answerFeedbackApiBase}/conversations/:id/turns/:turnId/feedback`.
- `saveAnswers`: the Save button opens a row of four actions under the answer.
  "Save question" calls `POST {answerSaveApiBase}/saved-questions` with
  `conversationId`, `turnId` and `toolCallId` (the turn's last object query).
  "Save as my view", "Save as report draft" and "Add as dashboard widget
  draft" call `POST
  {answerSaveApiBase}/conversations/:id/turns/:turnId/artifact` with `kind`
  `view`, `report` or `widget`. The report and the widget are drafts: nothing
  is published from the chat.
- The "Saved questions" panel reads `GET {answerSaveApiBase}/saved-questions`
  each time it opens. Each question runs again with `POST
  {answerSaveApiBase}/saved-questions/:id/run`, the fresh result drawn under
  it, or is deleted with `DELETE {answerSaveApiBase}/saved-questions/:id`.
- When the server refuses a draft action with 403 and the reason
  `report_authoring_requires_manage_metadata`, the chat says that saving report and
  dashboard drafts needs permission to manage metadata, and stops offering the
  two draft actions on every answer of the mounted chat. "Save question" and "Save as
  my view" stay. Any other refusal shows the server's message.
- Neither control is drawn on a `readOnly` transcript, without a
  `conversationId`, while the answer streams, or on an answer with no
  `turnId`. A turn stored as several assistant messages draws its controls
  once, on the last one. The Save button also needs an object-query `source`
  on the turn: a dataset answer's `provenance` is not one.
- A live answer takes the `turnId` of the user message that started its turn.
  A host that passes restored `initialMessages` to `useObjectChat` hands each
  message's `turnId` in; a restored message without one gets no control.
- Requests ride the host's authenticated `apiFetch` (`SchemaRendererContext`)
  when one is mounted, with `credentials: 'include'`; otherwise the global
  `fetch`.
- Strings come from the `chatbot.answerFeedback.*`, `chatbot.answerSave.*` and
  `chatbot.savedQuestions.*` keys of `@object-ui/i18n`.

### Diagrams in answers

A fenced `mermaid` block in an assistant answer is drawn as a diagram by
`AnswerDiagram` (`src/chat/answerDiagram.tsx`), registered for the `mermaid`
language through streamdown's `plugins.renderers` in `CHAT_MARKDOWN_PLUGINS`.

- A flowchart reads left to right when the answer column is at least
  `WIDE_DIAGRAM_MIN_WIDTH` wide and top to bottom when it is narrower, whatever
  direction the model wrote; a control beside the diagram switches it by hand.
- The inline view is height-capped and fades out when cropped; a click, Enter
  or Space opens the full diagram in a dialog. It never takes the wheel or a
  drag, so they scroll the conversation.
- Download saves a PNG in the light theme on white, named after the diagram's
  `accTitle` when it has one.
- Mermaid loads on the first diagram and renders with `securityLevel: "strict"`;
  a source it cannot parse shows its text instead, and an incomplete block
  while the answer streams shows a placeholder.
- Strings come from the `chatbot.answer.diagram*` keys of `@object-ui/i18n`.

## Bundle considerations

This package depends on `streamdown`, `shiki`, `mermaid`, and `katex`
for code/markdown rendering. Together they weigh ~20 MB minified.

In host apps that don't always show the chat panel (e.g. Console's
opt-in AI sidebar), import this package via `React.lazy` so the heavy
chunks only download when the panel actually opens. See
`packages/app-shell/src/layout/ConsoleFloatingChatbot.tsx` for the
reference lazy-load pattern, and `apps/console/vite.config.ts` for the
`manualChunks` rules that keep the chat-only deps in dedicated,
lazy-loadable chunks.

## License

Apache-2.0 © ObjectStack Inc.

Third-party code shipped under `src/elements/`:
- **Vercel AI Elements** — Apache-2.0, Copyright 2023 Vercel, Inc.
- **shadcn/ui** primitives (`button-group`, `input-group`) — MIT © shadcn.
