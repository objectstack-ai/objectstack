// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a test of the MCP delete tools needs beside the bridge itself
 * (`delete-confirmation.ts`): a host whose recycle bin keeps deletes, and a
 * client that answers the question.
 */

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { RECYCLE_BIN_OBJECT } from '@objectstack/spec/data';
import type { McpDeleteDoor } from './delete-confirmation.js';
import type { McpDataBridge } from './mcp-http-tools.js';
import { MCPServerRuntime } from './mcp-server-runtime.js';

/** The engine registry of a composition with a recycle bin, for a stdio bridge over an engine double. */
export const registryWithBin = {
  getObject: (name: string): unknown => (name === RECYCLE_BIN_OBJECT ? { name } : undefined),
};

/** A host whose bin keeps every delete and whose caller has single deletes left: `delete_record` runs at once. */
export function keptDeletes(over: Partial<McpDeleteDoor> = {}): McpDeleteDoor {
  return {
    permanent: async () => false,
    admit: async (_object, recordIds) => ({ recordIds }),
    takeSingleDelete: async () => async () => undefined,
    submit: async () => ({ unavailable: 'none' }),
    ...over,
  };
}

export type PersonAnswer = 'accept' | 'decline' | 'cancel' | (() => Promise<{ action: 'accept' | 'decline' | 'cancel' }>);

export interface AskingClient {
  call(name: string, args: Record<string, unknown>, options?: { timeout?: number }): Promise<{ content: Array<{ text: string }>; isError?: boolean }>;
  /** Every question the person was asked, in order. */
  questions: string[];
  close(): Promise<void>;
}

/**
 * A client on the long-lived server the stdio transport serves. With `answer`
 * it advertises `elicitation` and answers every question with it; without, it
 * cannot be asked.
 */
export async function askingClient(bridge: McpDataBridge, answer?: PersonAnswer, grantedScopes?: string[]): Promise<AskingClient> {
  const runtime = new MCPServerRuntime({ name: 'pin-stdio', version: '0.0.0' });
  runtime.bridgeDataTools(bridge, grantedScopes ? { grantedScopes } : {});
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await runtime.server.connect(serverTransport);
  const client = new Client({ name: 'pin-client', version: '0.0.0' }, { capabilities: answer ? { elicitation: {} } : {} });
  const questions: string[] = [];
  if (answer) {
    client.setRequestHandler(ElicitRequestSchema, async (request) => {
      questions.push(request.params.message);
      return typeof answer === 'function' ? answer() : { action: answer };
    });
  }
  await client.connect(clientTransport);
  return {
    questions,
    call: async (name, args, options) =>
      (await client.callTool({ name, arguments: args }, undefined, { timeout: 30_000, ...options })) as unknown as { content: Array<{ text: string }>; isError?: boolean },
    close: () => client.close(),
  };
}

/** One call from a person who accepts. */
export async function callAccepted(bridge: McpDataBridge, name: string, args: Record<string, unknown>) {
  const client = await askingClient(bridge, 'accept');
  try {
    return await client.call(name, args);
  } finally {
    await client.close();
  }
}
