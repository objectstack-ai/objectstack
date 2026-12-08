// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Round narration — text a chat stream sent as a possible answer, and then
 * took back.
 *
 * A model round that may call tools is known to be the answer only once it has
 * ended: the same round can write "let me look that up" and then call a tool.
 * A chat request with `streamRounds: true` (`AiAgentChatRequestSchema`) says
 * its client can take text back, so the server sends every round's text as the
 * model writes it, each round in a text part of its own. When a round goes on
 * to call tools, the server ends its text part with
 * {@link ROUND_NARRATION_PROVIDER_METADATA} on the `text-end` chunk, and the
 * UI-message stream keeps that mark on the part.
 *
 * - **Producer:** the host that runs the turn, and only on a request that
 *   asked for it. It never stores narration.
 * - **Readers:** the console's chat, which draws the part with the turn's
 *   steps instead of in the answer and leaves it out of the history it sends;
 *   and the host again, which drops a marked part from a client's history.
 */

/** The mark on a text part whose round went on to call tools. */
export const ROUND_NARRATION_PROVIDER_METADATA = { objectstack: { narration: true } } as const;

/** Is this UI-message part a round's narration ({@link ROUND_NARRATION_PROVIDER_METADATA})? */
export function isRoundNarrationPart(part: unknown): boolean {
  if (typeof part !== 'object' || part === null) return false;
  const { type, providerMetadata } = part as {
    type?: unknown;
    providerMetadata?: { objectstack?: { narration?: unknown } | null } | null;
  };
  return type === 'text' && providerMetadata?.objectstack?.narration === true;
}
