// ADR-0013 D2: pure decision helper for "reconcile on stream-transport failure".
//
// The agent runtime persists the FINAL assistant reply BEFORE it streams it, so a
// transport drop after completion leaves a complete reply in the conversation. On
// a chat stream error the client re-fetches the conversation and asks: did this
// turn actually finish? If so it renders the persisted reply instead of a scary
// "Response failed / Retry" (which would blindly re-run and risk re-planning).
//
// "Finished" = the last message is an assistant message that carries non-empty
// TEXT (not merely tool calls). A thread that ends on a tool result, or on an
// assistant turn that only emitted tool calls, did NOT produce a final reply →
// genuine failure → show the banner.

export interface ReconcileMessageLike {
  role: string;
  parts: Array<{ type: string; text?: unknown }>;
}

export function isReconcilableCompletedTurn(
  messages: ReconcileMessageLike[] | undefined,
): boolean {
  if (!messages || messages.length === 0) return false;
  const last = messages[messages.length - 1];
  if (!last || last.role !== 'assistant') return false;
  return last.parts.some(
    (part) => part.type === 'text' && String(part.text ?? '').trim().length > 0,
  );
}

// objectstack#40046 — after the person's Stop. The server may still store the
// stopped turn's answer, so the console looks for it, but only for THAT turn:
// a stored thread that still ends on an earlier turn's answer is not this
// turn's, and taking it would drop the question just asked (the class of the
// 429 "message vanished" case `useReconcileOnError` guards on errors). The
// turn is matched by the `turnId` the server stamped on the stored answer.
export function isStoredAnswerOfTurn(
  messages: Array<ReconcileMessageLike & { turnId?: string | null }> | undefined,
  turnId: string | null | undefined,
): boolean {
  if (!turnId || !messages || !isReconcilableCompletedTurn(messages)) return false;
  return messages[messages.length - 1]?.turnId === turnId;
}
