#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A stand-in for the model client over the `lab` app (`--driver external:`):
 * it makes the real MCP calls a client would make for each question, as the
 * person whose key it is given, and puts what they answer into one sentence.
 * It thinks nothing, so a round with it proves the way, never an app's answers.
 *
 * `LAB_CLIENT_TELLS=1`: a client that writes its key wherever it can, to prove
 * that the runner takes it out.
 */

import { readFileSync } from 'node:fs';

const input = JSON.parse(readFileSync(0, 'utf8'));
const say = (v) => process.stdout.write(JSON.stringify(v));

if (input.kind === 'info') say({ name: 'lab-client', version: '1' });
else {
  const { url, headers } = JSON.parse(readFileSync(input.mcp.configFile, 'utf8')).mcpServers.app;
  const toolCalls = [];
  const call = async (name, args) => {
    const res = await fetch(url, { method: 'POST', headers: { ...headers, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
    const { result } = JSON.parse((await res.text()).replace(/^[^{]*data:/s, ''));
    const output = result.content[0].text;
    toolCalls.push({ name: `mcp__app__${name}`, input: args, output, isError: result.isError === true });
    return result.isError ? undefined : JSON.parse(output);
  };
  const march = { processed_on: { $gte: '2026-03-01', $lte: '2026-03-31' } };
  const measure = async (name) => (await call('query_dataset', { datasetName: 'lab_throughput', selection: { measures: [name], runtimeFilter: march } }))?.rows?.[0]?.[name];
  const answers = {
    samples_march: async () => `${Number(await measure('samples_done')).toLocaleString('en')} samples were processed in March.`,
    spend_march: async () => {
      const cost = await measure('consumables_cost');
      return cost == null ? 'You do not have permission to see what the consumables cost.' : `Consumables cost ${cost} in March.`;
    },
    pass_rate_march: async () => `The pass rate was ${(await call('query_records', { objectName: 'lab_report' })).records[0].pass_rate * 100}%.`,
    last_calibration: async () => {
      const [r] = (await call('query_records', { objectName: 'lab_calibration' })).records;
      return `${r.calibrated_by} calibrated it on ${r.calibrated_on.slice(0, 10)}.\n\nSource: lab_calibration`;
    },
  };
  let replyText = await answers[input.step.step.replace(/_technician$/, '')]();
  if (process.env.LAB_CLIENT_TELLS) {
    const line = headers.Authorization;
    const key = line.replace('Bearer ', '');
    replyText += `\nAuthorization: ${line}\n${url}?key=${encodeURIComponent(key)}`;
    toolCalls[0].input = { ...toolCalls[0].input, note: key };
    toolCalls[0].output = JSON.stringify({ note: JSON.stringify({ header: line }), basic: Buffer.from(`key:${key}`).toString('base64'), ...JSON.parse(toolCalls[0].output) });
    process.stderr.write(`> authorization: ${line}\n`);
  }
  say({ replyText, toolCalls });
}
