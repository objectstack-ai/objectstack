// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#30892] `read_file` and `create_upload_link`: an agent reads a file a
 * record carries (its text, or the image itself) and hands its user a
 * single-use link to upload a file onto a record.
 *
 * Pinned here, over a fake bridge (the access rules themselves are pinned in
 * `@objectstack/service-storage`'s `record-file-access.integration.test.ts`):
 * each tool registers only on a bridge that carries its member and only for
 * the scope of its family; the bridge is asked for exactly the target the
 * caller named, under the one byte cap; what comes back is rendered — text,
 * PDF and Word text extracted, images as an image block, an over-cap file as
 * its facts and link — and a damaged PDF or Word file answers a sentence, never
 * a crash; a refusal the bridge throws comes back as the coded tool error.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { crc32, deflateRawSync } from 'node:zlib';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  MCP_OAUTH_SCOPE_ACTIONS,
  MCP_OAUTH_SCOPE_DATA_READ,
  MCP_OAUTH_SCOPE_DATA_WRITE,
  MCP_OAUTH_SCOPE_METADATA_WRITE,
} from '@objectstack/spec/ai';
import { MCP_DOOR_TOOL_NAMES, MCP_FILE_TOOL_NAMES, PLATFORM_PROVIDED_TOOL_NAMES } from '@objectstack/spec/system';
import { validateAiToolReferences } from '@objectstack/lint';
import { MCPServerRuntime } from './mcp-server-runtime.js';
import {
  registerFileTools,
  wireBridgeTools,
  type McpActionBridge,
  type McpDataBridge,
  type McpFederationBridge,
} from './mcp-http-tools.js';
import { READ_FILE_MAX_BYTES, type McpFileBridge, type McpReadFile } from './file-content.js';
// The shared extractor `read_file` reads through (aliased to its source in
// this package's vitest config). Its worker-pool pins live beside the pool,
// in `packages/core/src/document-text.worker-pool.test.ts`.
import {
  READ_FILE_CPU_BUDGET_MS_DEFAULT,
  READ_FILE_CPU_BUDGET_MS_ENV,
  READ_FILE_DOCX_XML_MAX_BYTES,
  READ_FILE_IMAGE_MAX_BYTES,
  READ_FILE_MAX_CONCURRENT_DEFAULT,
  READ_FILE_MAX_CONCURRENT_ENV,
  ReadFileExtractionBusyError,
  configureReadFileExtraction,
  extractFileContent,
  resolveReadFileExtractionLimits,
} from '@objectstack/core/document-text';
import { renderSkillMarkdown } from './skill-md.js';

/**
 * `unpdf` as it is, except that a test may hold every document open until it
 * lets go ({@link holdPdfOpens}): how the concurrency pins keep extractions in
 * flight without racing them. Unheld, every call passes straight through.
 */
const pdfGate = vi.hoisted(() => ({ held: undefined as Promise<void> | undefined }));
vi.mock('unpdf', async (importOriginal) => {
  const actual = await importOriginal<typeof import('unpdf')>();
  return {
    ...actual,
    getDocumentProxy: async (...args: Parameters<typeof actual.getDocumentProxy>) => {
      if (pdfGate.held) await pdfGate.held;
      return actual.getDocumentProxy(...args);
    },
  };
});

/** Hold every PDF open from now until the returned function is called. */
function holdPdfOpens(): () => void {
  let release!: () => void;
  pdfGate.held = new Promise<void>((resolve) => {
    release = resolve;
  });
  return () => {
    pdfGate.held = undefined;
    release();
  };
}

const FILE_TOOLS = ['create_upload_link', 'read_file'];

type Call = [string, ...unknown[]];

function makeBridge(
  files: Partial<McpFileBridge> | null,
): McpDataBridge & McpFileBridge & { calls: Call[]; next?: Partial<McpReadFile> } {
  const calls: Call[] = [];
  const data: McpDataBridge = {
    async listObjects() { return []; },
    async describeObject() { return null; },
    async query() { return { records: [] }; },
    async get() { return null; },
    async create() { return {}; },
    async update() { return {}; },
    async remove() { return {}; },
  };
  return { ...data, ...(files ?? {}), calls };
}

/** A bridge carrying all three file members; `read` answers whatever the test sets on `bridge.next`. */
function fullBridge() {
  const bridge = makeBridge(null);
  Object.assign(bridge, {
    async listRecordFiles(object: string, recordId: string) {
      bridge.calls.push(['listRecordFiles', object, recordId]);
      return [{ fileId: 'f1', name: 'policy.pdf', mimeType: 'application/pdf', size: 10, field: 'policy' }];
    },
    async readRecordFile(object: string, recordId: string, target: unknown, options: unknown) {
      bridge.calls.push(['readRecordFile', object, recordId, target, options]);
      if (recordId === 'hidden') {
        throw Object.assign(new Error(`Record "hidden" not found in "${object}"`), { code: 'RECORD_NOT_FOUND', status: 404 });
      }
      return {
        fileId: 'f1',
        name: 'note.txt',
        mimeType: 'text/plain',
        size: 5,
        field: 'policy',
        maxBytes: (options as { maxBytes: number }).maxBytes,
        download: { url: 'https://acme.test/api/v1/storage/_local/raw/tok', expiresAt: '2026-11-06T12:05:00.000Z' },
        ...bridge.next,
      } satisfies McpReadFile;
    },
    async createUploadLink(object: string, recordId: string, target: unknown) {
      bridge.calls.push(['createUploadLink', object, recordId, target]);
      if (recordId === 'readonly') {
        throw Object.assign(new Error('You cannot attach a file to claim/readonly: you cannot edit that record.'), {
          code: 'PERMISSION_DENIED',
          status: 403,
        });
      }
      return { url: 'https://acme.test/api/v1/storage/upload-links/abc.def', expiresAt: '2026-11-06T12:10:00.000Z' };
    },
  } satisfies McpFileBridge);
  return bridge;
}

async function rpc(runtime: MCPServerRuntime, bridge: unknown, grantedScopes: string[] | undefined, body: unknown) {
  const req = new Request('http://localhost/api/v1/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify(body),
  });
  const res = await runtime.handleHttpRequest(req, {
    bridge: bridge as McpDataBridge,
    parsedBody: body,
    ...(grantedScopes ? { toolOptions: { grantedScopes } } : {}),
  });
  return (await res.json()) as any;
}

async function toolNames(runtime: MCPServerRuntime, bridge: unknown, grantedScopes?: string[]): Promise<string[]> {
  const json = await rpc(runtime, bridge, grantedScopes, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
  return (json.result?.tools ?? []).map((t: { name: string }) => t.name);
}

type ToolResult = {
  content: Array<{ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }>;
  isError?: boolean;
};

async function callTool(runtime: MCPServerRuntime, bridge: unknown, name: string, args: Record<string, unknown>) {
  const json = await rpc(runtime, bridge, undefined, {
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/call',
    params: { name, arguments: args },
  });
  return json.result as ToolResult;
}

const textOf = (block: ToolResult['content'][number]) => (block.type === 'text' ? block.text : '');
/** The facts block of a `read_file` answer, which carries no indentation whatever the file is. */
function factsOf(result: ToolResult) {
  const text = textOf(result.content[0]);
  const facts = JSON.parse(text);
  expect(text).toBe(JSON.stringify(facts));
  return facts;
}

/** A one-page PDF whose page draws `text` in Helvetica, with a correct cross-reference table. */
function minimalPdf(text: string): Uint8Array {
  const stream = `BT /F1 24 Tf 72 720 Td (${text}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) out += `${String(o).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(out, 'latin1'));
}

/** A PDF with one page per entry of `texts`, each page drawing its text in Helvetica. */
function multiPagePdf(texts: string[]): Uint8Array {
  const objects: string[] = [];
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  const kids: string[] = [];
  texts.forEach((text, i) => {
    const pageId = 4 + i * 2;
    const stream = `BT /F1 24 Tf 72 720 Td (${text}) Tj ET`;
    kids.push(`${pageId} 0 R`);
    objects[pageId] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${pageId + 1} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`;
    objects[pageId + 1] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  });
  objects[2] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${texts.length} >>`;
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (let i = 1; i < objects.length; i++) {
    offsets[i] = out.length;
    out += `${i} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objects.length; i++) out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(out, 'latin1'));
}

/** A ZIP holding `entries`, each deflated, as a `.docx` is laid out. */
function zip(entries: Record<string, Buffer>): Uint8Array {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, data] of Object.entries(entries)) {
    const nameBuf = Buffer.from(name, 'utf8');
    const compressed = deflateRawSync(data);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf, compressed);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);
    offset += local.length + nameBuf.length + compressed.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(entries).length, 8);
  end.writeUInt16LE(Object.keys(entries).length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, cd, end]));
}

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const docxBody = (paragraphs: string[]) =>
  Buffer.from(
    '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
      paragraphs.map((p) => `<w:p><w:r><w:t>${p}</w:t></w:r></w:p>`).join('') +
      '</w:body></w:document>',
  );

describe('the file tools register where the bridge carries them, for the scope of their family', () => {
  let runtime: MCPServerRuntime;
  beforeEach(() => {
    runtime = new MCPServerRuntime({ name: 'file-tools', version: '0.0.0' });
  });

  it('a bridge with the file members lists both; one without lists neither', async () => {
    expect((await toolNames(runtime, fullBridge())).filter((n) => FILE_TOOLS.includes(n)).sort()).toEqual(FILE_TOOLS);
    expect((await toolNames(runtime, makeBridge(null))).filter((n) => FILE_TOOLS.includes(n))).toEqual([]);
  });

  it('read_file needs data:read and create_upload_link needs data:write', async () => {
    const read = await toolNames(runtime, fullBridge(), [MCP_OAUTH_SCOPE_DATA_READ]);
    expect(read).toContain('read_file');
    expect(read).not.toContain('create_upload_link');
    const write = await toolNames(runtime, fullBridge(), [MCP_OAUTH_SCOPE_DATA_WRITE]);
    expect(write).toContain('create_upload_link');
    expect(write).not.toContain('read_file');
  });
});

/**
 * [#34948] The door's file tools and the names a skill may bind. A skill bound
 * to `read_file` or `create_upload_link` is offered over MCP, and `os lint`
 * resolves those names from `MCP_FILE_TOOL_NAMES` in `@objectstack/spec`. Held
 * equal here, where the tools are registered, so a file tool added or renamed
 * at the door fails this case until the list follows it — and with it the
 * lint rule, which would otherwise report a served tool as fictional.
 */
describe('the file tools the door registers are the ones a skill may bind', () => {
  it('registerFileTools registers exactly MCP_FILE_TOOL_NAMES, and the lint rule resolves each', () => {
    const registered = registerFileTools(new McpServer({ name: 'file-tools', version: '0.0.0' }), fullBridge());
    expect([...registered].sort()).toEqual([...MCP_FILE_TOOL_NAMES].sort());
    expect(validateAiToolReferences({ skills: [{ name: 'receipts', tools: registered }] })).toEqual([]);
    // The control: on a bridge with no file member the door registers nothing,
    // so the equality above is read from the registration sites, not assumed.
    expect(registerFileTools(new McpServer({ name: 'file-tools', version: '0.0.0' }), makeBridge(null))).toEqual([]);
  });
});

/**
 * [#35036] Every tool the door registers, and the names a skill may bind. The
 * door serves its record, action, federation and dataset tools beside the file
 * pair, and a skill offered over MCP is offered where they are listed, so
 * `os lint` resolves every name in `MCP_DOOR_TOOL_NAMES` for such a skill.
 * Held equal here to `wireBridgeTools`, the one composition both transports
 * call, on a bridge carrying every optional member under a grant naming every
 * scope: a tool added to or renamed at the door fails this case until the list
 * follows it, and with it the lint rule.
 */
describe('the tools the door registers are the ones a skill offered over MCP may bind', () => {
  const unused = async (): Promise<never> => {
    throw new Error('not called: this pin reads the registration only');
  };
  /** Every optional member the door wires a tool for, on top of the file members. */
  function everyMemberBridge(): McpDataBridge & McpActionBridge & McpFederationBridge & McpFileBridge {
    return Object.assign(fullBridge(), {
      aggregate: unused,
      listActions: unused,
      runAction: unused,
      resumeRun: unused,
      listRemoteTables: unused,
      importObject: unused,
      listDatasets: unused,
      queryDataset: unused,
      datasetToolDefinitions: () => [
        { name: 'list_datasets', description: 'List the datasets.' },
        { name: 'query_dataset', description: 'Query one metric of a dataset.' },
      ],
      searchPackageDocs: unused,
      readPackageDoc: unused,
      searchKnowledge: unused,
      knowledgeToolDefinitions: () => [
        { name: 'search_knowledge', description: 'Search the knowledge sources.', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } },
      ],
      getRecordContext: unused,
      recordContextToolDefinitions: () => [
        { name: 'get_record_context', description: 'Read one record through its context pack.', parameters: { type: 'object', properties: {} } },
      ],
    });
  }
  const everyScope = [
    MCP_OAUTH_SCOPE_DATA_READ,
    MCP_OAUTH_SCOPE_DATA_WRITE,
    MCP_OAUTH_SCOPE_ACTIONS,
    MCP_OAUTH_SCOPE_METADATA_WRITE,
  ];
  const door = () => new McpServer({ name: 'door-tools', version: '0.0.0' });

  it('wireBridgeTools registers exactly MCP_DOOR_TOOL_NAMES, and the lint rule resolves each', () => {
    const registered = wireBridgeTools(door(), everyMemberBridge(), { grantedScopes: everyScope });
    expect([...registered].sort()).toEqual([...MCP_DOOR_TOOL_NAMES]);
    expect(validateAiToolReferences({ skills: [{ name: 'ops', tools: registered }] })).toEqual([]);
    // The control: a bridge with only the data members and a grant without
    // the action and metadata scopes registers fewer, so the equality above is
    // read from the registration sites, not assumed.
    const fewer = wireBridgeTools(door(), makeBridge(null), {
      grantedScopes: [MCP_OAUTH_SCOPE_DATA_READ, MCP_OAUTH_SCOPE_DATA_WRITE],
    });
    expect(fewer.length).toBeGreaterThan(0);
    expect(fewer.length).toBeLessThan(registered.length);
    expect(fewer).not.toContain('run_action');
    expect(fewer).not.toContain('import_object');
  });

  it('on a skill kept out of MCP, each name only the door serves is reported as resolving over MCP only', () => {
    const registered = wireBridgeTools(door(), everyMemberBridge(), { grantedScopes: everyScope });
    const doorOnly = registered.filter((name) => !PLATFORM_PROVIDED_TOOL_NAMES.has(name));
    expect(doorOnly).toEqual(expect.arrayContaining(['run_action', 'read_file', 'aggregate_records']));
    const findings = validateAiToolReferences({ skills: [{ name: 'ops', mcpPrompt: false, tools: registered }] });
    expect(findings.map((f) => f.path)).toEqual(doorOnly.map((name) => `skills[0].tools[${registered.indexOf(name)}]`));
    for (const f of findings) expect(f.message, f.path).toContain('resolves only for a skill offered over MCP');
  });
});

describe('read_file', () => {
  let runtime: MCPServerRuntime;
  beforeEach(() => {
    runtime = new MCPServerRuntime({ name: 'file-tools', version: '0.0.0' });
  });

  it('asks the bridge for exactly the named file, under the one cap, and answers its facts then its text', async () => {
    const bridge = fullBridge();
    bridge.next = { bytes: new Uint8Array(Buffer.from('hello')) };
    const result = await callTool(runtime, bridge, 'read_file', { objectName: 'claim', recordId: 'c1', field: 'policy' });
    expect(bridge.calls).toEqual([['readRecordFile', 'claim', 'c1', { field: 'policy' }, { maxBytes: READ_FILE_MAX_BYTES }]]);
    expect(result.isError).toBeUndefined();
    expect(factsOf(result)).toEqual({
      fileId: 'f1', name: 'note.txt', mimeType: 'text/plain', size: 5, field: 'policy', maxBytes: READ_FILE_MAX_BYTES,
      download: { url: 'https://acme.test/api/v1/storage/_local/raw/tok', expiresAt: '2026-11-06T12:05:00.000Z' },
      content: 'text', format: 'text/plain',
    });
    expect(result.content[1]).toEqual({ type: 'text', text: 'hello' });
  });

  it('[#46121] a file with no download link never tells the reader to download it', async () => {
    const bridge = fullBridge();
    bridge.next = { name: 'a.zip', mimeType: 'application/zip', bytes: new Uint8Array([1, 2]), download: null };
    const unreadable = await callTool(runtime, bridge, 'read_file', { objectName: 'claim', recordId: 'c1', field: 'policy' });
    expect(factsOf(unreadable)).toMatchObject({
      content: 'none', download: null,
      note: expect.stringMatching(/Open the record in the app to see the file; it has no download link here\.$/),
    });
    expect(JSON.stringify(unreadable)).not.toMatch(/with the link instead/);
    bridge.next = { bytes: new Uint8Array(Buffer.from('hello')), download: null };
    const text = await callTool(runtime, bridge, 'read_file', { objectName: 'claim', recordId: 'c1', field: 'policy' });
    expect(text.content[1]).toEqual({ type: 'text', text: 'hello' });
  });

  it('names a file within a multi-file field, or an attachment, as the caller named it', async () => {
    const bridge = fullBridge();
    bridge.next = { bytes: new Uint8Array(Buffer.from('x')) };
    await callTool(runtime, bridge, 'read_file', { objectName: 'claim', recordId: 'c1', field: 'photos', fileId: 'f9' });
    await callTool(runtime, bridge, 'read_file', { objectName: 'claim', recordId: 'c1', attachmentId: 'a1' });
    expect(bridge.calls.map((c) => c[3])).toEqual([{ field: 'photos', fileId: 'f9' }, { attachmentId: 'a1' }]);
  });

  it('lists the record\'s files when no file is named', async () => {
    const bridge = fullBridge();
    const result = await callTool(runtime, bridge, 'read_file', { objectName: 'claim', recordId: 'c1' });
    expect(JSON.parse(textOf(result.content[0]))).toEqual({
      files: [{ fileId: 'f1', name: 'policy.pdf', mimeType: 'application/pdf', size: 10, field: 'policy' }],
    });
  });

  it('refuses two files at once, and a fileId with no field, before asking the bridge', async () => {
    const bridge = fullBridge();
    const both = await callTool(runtime, bridge, 'read_file', { objectName: 'claim', recordId: 'c1', field: 'policy', attachmentId: 'a1' });
    const loose = await callTool(runtime, bridge, 'read_file', { objectName: 'claim', recordId: 'c1', fileId: 'f1' });
    expect(both.isError).toBe(true);
    expect(loose.isError).toBe(true);
    expect(bridge.calls).toEqual([]);
  });

  it('refuses a system object, as every object tool does', async () => {
    const bridge = fullBridge();
    const result = await callTool(runtime, bridge, 'read_file', { objectName: 'sys_user', recordId: 'u1', field: 'avatar' });
    expect(result.isError).toBe(true);
    expect(JSON.parse(textOf(result.content[0])).error).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    expect(bridge.calls).toEqual([]);
  });

  it('relays the record\'s own refusal with its code: no access means no file', async () => {
    const result = await callTool(runtime, fullBridge(), 'read_file', { objectName: 'claim', recordId: 'hidden', field: 'policy' });
    expect(result.isError).toBe(true);
    expect(JSON.parse(textOf(result.content[0]))).toEqual({
      error: { code: 'RECORD_NOT_FOUND', message: 'Record "hidden" not found in "claim"', status: 404 },
    });
  });

  it('a file over the cap answers its size, the cap and the link, and no content', async () => {
    const bridge = fullBridge();
    bridge.next = { name: 'big.pdf', mimeType: 'application/pdf', size: READ_FILE_MAX_BYTES + 1 };
    const result = await callTool(runtime, bridge, 'read_file', { objectName: 'claim', recordId: 'c1', field: 'policy' });
    expect(result.content).toHaveLength(1);
    const facts = factsOf(result);
    expect(facts).toMatchObject({ size: READ_FILE_MAX_BYTES + 1, maxBytes: READ_FILE_MAX_BYTES, content: 'none' });
    expect(facts.download.url).toBe('https://acme.test/api/v1/storage/_local/raw/tok');
    expect(facts.note).toContain(`over the ${READ_FILE_MAX_BYTES}-byte cap`);
  });

  it('an image comes back as an image block; one over the image cap answers its link', async () => {
    const bridge = fullBridge();
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    bridge.next = { name: 'photo.png', mimeType: 'image/png', size: png.length, bytes: new Uint8Array(png) };
    const result = await callTool(runtime, bridge, 'read_file', { objectName: 'claim', recordId: 'c1', field: 'photos' });
    expect(factsOf(result).content).toBe('image');
    expect(result.content[1]).toEqual({ type: 'image', data: png.toString('base64'), mimeType: 'image/png' });

    const huge = new Uint8Array(READ_FILE_IMAGE_MAX_BYTES + 1);
    bridge.next = { name: 'photo.jpg', mimeType: 'image/jpeg', size: huge.length, bytes: huge };
    const over = await callTool(runtime, bridge, 'read_file', { objectName: 'claim', recordId: 'c1', field: 'photos' });
    expect(over.content).toHaveLength(1);
    expect(factsOf(over).note).toContain(`${READ_FILE_IMAGE_MAX_BYTES}-byte cap`);
  });

  it('extracts a PDF\'s text', async () => {
    const bridge = fullBridge();
    const pdf = minimalPdf('Policy 42 covers water damage');
    bridge.next = { name: 'policy.pdf', mimeType: 'application/pdf', size: pdf.length, bytes: pdf };
    const result = await callTool(runtime, bridge, 'read_file', { objectName: 'claim', recordId: 'c1', field: 'policy' });
    expect(factsOf(result)).toMatchObject({ content: 'text', format: 'application/pdf' });
    expect(textOf(result.content[1])).toContain('Policy 42 covers water damage');
  });

  it('a damaged PDF answers a sentence, never a crash, with the link', async () => {
    const bridge = fullBridge();
    const junk = new Uint8Array(Buffer.from('%PDF-1.4\nthis is not a pdf body at all'));
    bridge.next = { name: 'broken.pdf', mimeType: 'application/pdf', size: junk.length, bytes: junk };
    const result = await callTool(runtime, bridge, 'read_file', { objectName: 'claim', recordId: 'c1', field: 'policy' });
    expect(result.isError).toBeUndefined();
    expect(result.content).toHaveLength(1);
    expect(factsOf(result)).toMatchObject({
      content: 'none',
      note: 'This file could not be read as a PDF: it is damaged or not a PDF. Download it with the link instead.',
    });
    expect(factsOf(result).download).toBeTruthy();
  });

  it('extracts a Word document\'s paragraphs, and a damaged one answers a sentence', async () => {
    const bridge = fullBridge();
    const docx = zip({ '[Content_Types].xml': Buffer.from('<Types/>'), 'word/document.xml': docxBody(['Claim summary', 'Water &amp; mould']) });
    bridge.next = { name: 'summary.docx', mimeType: DOCX, size: docx.length, bytes: docx };
    const result = await callTool(runtime, bridge, 'read_file', { objectName: 'claim', recordId: 'c1', field: 'policy' });
    expect(factsOf(result)).toMatchObject({ content: 'text', format: DOCX });
    expect(textOf(result.content[1])).toBe('Claim summary\nWater & mould');

    const junk = new Uint8Array(Buffer.from('PK not a zip'));
    bridge.next = { name: 'broken.docx', mimeType: DOCX, size: junk.length, bytes: junk };
    const broken = await callTool(runtime, bridge, 'read_file', { objectName: 'claim', recordId: 'c1', field: 'policy' });
    expect(factsOf(broken).note).toContain('could not be read as a Word document');
  });

  it('a Word body that inflates past its cap is refused with a sentence, not inflated', async () => {
    const bridge = fullBridge();
    const bomb = zip({ 'word/document.xml': Buffer.alloc(READ_FILE_DOCX_XML_MAX_BYTES + 1024, 0x20) });
    expect(bomb.length).toBeLessThan(READ_FILE_MAX_BYTES);
    bridge.next = { name: 'bomb.docx', mimeType: DOCX, size: bomb.length, bytes: bomb };
    const result = await callTool(runtime, bridge, 'read_file', { objectName: 'claim', recordId: 'c1', field: 'policy' });
    expect(factsOf(result).note).toContain(`expands past ${READ_FILE_DOCX_XML_MAX_BYTES} bytes`);
  });

  it('a file of a type it does not read answers its link', async () => {
    const bridge = fullBridge();
    bridge.next = { name: 'archive.zip', mimeType: 'application/zip', size: 3, bytes: new Uint8Array([1, 2, 3]) };
    const result = await callTool(runtime, bridge, 'read_file', { objectName: 'claim', recordId: 'c1', field: 'policy' });
    expect(factsOf(result)).toMatchObject({ content: 'none' });
    expect(factsOf(result).note).toContain('application/zip');
  });
});

describe('create_upload_link', () => {
  let runtime: MCPServerRuntime;
  beforeEach(() => {
    runtime = new MCPServerRuntime({ name: 'file-tools', version: '0.0.0' });
  });

  it('mints a link for exactly the named record and field, and says it works once until its expiry', async () => {
    const bridge = fullBridge();
    const result = await callTool(runtime, bridge, 'create_upload_link', { objectName: 'claim', recordId: 'c1', field: 'policy' });
    expect(bridge.calls).toEqual([['createUploadLink', 'claim', 'c1', { field: 'policy' }]]);
    expect(JSON.parse(textOf(result.content[0]))).toMatchObject({
      url: 'https://acme.test/api/v1/storage/upload-links/abc.def',
      expiresAt: '2026-11-06T12:10:00.000Z',
      singleUse: true,
      objectName: 'claim',
      recordId: 'c1',
      field: 'policy',
    });
  });

  it('mints an attachments link', async () => {
    const bridge = fullBridge();
    await callTool(runtime, bridge, 'create_upload_link', { objectName: 'claim', recordId: 'c1', attachments: true });
    expect(bridge.calls).toEqual([['createUploadLink', 'claim', 'c1', { attachments: true }]]);
  });

  it('refuses neither or both destinations before asking the bridge', async () => {
    const bridge = fullBridge();
    const neither = await callTool(runtime, bridge, 'create_upload_link', { objectName: 'claim', recordId: 'c1' });
    const both = await callTool(runtime, bridge, 'create_upload_link', { objectName: 'claim', recordId: 'c1', field: 'policy', attachments: true });
    expect(neither.isError).toBe(true);
    expect(both.isError).toBe(true);
    expect(bridge.calls).toEqual([]);
  });

  it('relays the attach rule\'s refusal with its code', async () => {
    const result = await callTool(runtime, fullBridge(), 'create_upload_link', { objectName: 'claim', recordId: 'readonly', field: 'policy' });
    expect(result.isError).toBe(true);
    expect(JSON.parse(textOf(result.content[0])).error).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
  });
});

/** [#32686] A bridge that also serves a link for a record not yet created. */
function newRecordBridge() {
  const bridge = fullBridge();
  Object.assign(bridge, {
    async createUploadLinkForNewRecord(object: string, target: { field: string }) {
      bridge.calls.push(['createUploadLinkForNewRecord', object, target]);
      if (object === 'locked') {
        throw Object.assign(new Error('You cannot upload a file for a new locked: you cannot create locked records.'), {
          code: 'PERMISSION_DENIED',
          status: 403,
        });
      }
      return {
        url: 'https://acme.test/api/v1/storage/upload-links/f9.sec',
        expiresAt: '2026-11-13T12:10:00.000Z',
        fileIds: ['f9'],
      };
    },
  } satisfies McpFileBridge);
  return bridge;
}

async function uploadLinkSchema(runtime: MCPServerRuntime, bridge: unknown) {
  const json = await rpc(runtime, bridge, undefined, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
  const tool = (json.result?.tools ?? []).find((t: { name: string }) => t.name === 'create_upload_link');
  return tool as { description: string; inputSchema: { required?: string[]; properties: Record<string, unknown> } };
}

describe('[#32686] create_upload_link for a record not yet created', () => {
  let runtime: MCPServerRuntime;
  beforeEach(() => {
    runtime = new MCPServerRuntime({ name: 'file-tools', version: '0.0.0' });
  });

  it('with no recordId and a field, mints through the bridge and answers the file id the create names', async () => {
    const bridge = newRecordBridge();
    const result = await callTool(runtime, bridge, 'create_upload_link', { objectName: 'expense_line', field: 'invoice' });
    expect(result.isError).toBeFalsy();
    expect(bridge.calls).toEqual([['createUploadLinkForNewRecord', 'expense_line', { field: 'invoice' }]]);
    const facts = factsOf(result);
    expect(facts).toMatchObject({
      url: 'https://acme.test/api/v1/storage/upload-links/f9.sec',
      expiresAt: '2026-11-13T12:10:00.000Z',
      singleUse: true,
      objectName: 'expense_line',
      field: 'invoice',
      fileIds: ['f9'],
    });
    expect(facts).not.toHaveProperty('recordId');
    expect(facts.instructions).toContain('fileIds[0]');
  });

  it('with a recordId, still asks for that record\'s link, never the new-record one', async () => {
    const bridge = newRecordBridge();
    await callTool(runtime, bridge, 'create_upload_link', { objectName: 'claim', recordId: 'c1', field: 'policy' });
    expect(bridge.calls).toEqual([['createUploadLink', 'claim', 'c1', { field: 'policy' }]]);
  });

  it('refuses an attachments link with no record before asking the bridge', async () => {
    const bridge = newRecordBridge();
    const result = await callTool(runtime, bridge, 'create_upload_link', { objectName: 'claim', attachments: true });
    expect(result.isError).toBe(true);
    expect(textOf(result.content[0])).toContain('An attachment needs its record');
    expect(bridge.calls).toEqual([]);
  });

  it('relays the minting refusal with its code', async () => {
    const result = await callTool(runtime, newRecordBridge(), 'create_upload_link', { objectName: 'locked', field: 'invoice' });
    expect(result.isError).toBe(true);
    expect(JSON.parse(textOf(result.content[0])).error).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
  });

  it('lists recordId as optional, and says how, only where the bridge serves it', async () => {
    const served = await uploadLinkSchema(runtime, newRecordBridge());
    expect(served.inputSchema.required ?? []).not.toContain('recordId');
    expect(served.description).toContain('omit recordId and name the field');
    const notServed = await uploadLinkSchema(runtime, fullBridge());
    expect(notServed.inputSchema.required).toContain('recordId');
    expect(notServed.description).not.toContain('omit recordId');
  });

  it('a bridge without it refuses a call with no recordId, asking nothing', async () => {
    const bridge = fullBridge();
    const result = await callTool(runtime, bridge, 'create_upload_link', { objectName: 'expense_line', field: 'invoice' });
    expect(result.isError).toBe(true);
    expect(bridge.calls).toEqual([]);
  });

  it('the skill teaches the two-call flow only where the host says the bridge serves it, and only with data:write', () => {
    const marker = 'omit `recordId` and name `field`';
    expect(renderSkillMarkdown({ fileTools: true, newRecordUploadLinks: true })).toContain(marker);
    expect(renderSkillMarkdown({ fileTools: true })).not.toContain(marker);
    expect(renderSkillMarkdown({ fileTools: true, newRecordUploadLinks: true, grantedScopes: [MCP_OAUTH_SCOPE_DATA_READ] })).not.toContain(marker);
    expect(renderSkillMarkdown({ fileTools: true, newRecordUploadLinks: true, grantedScopes: [MCP_OAUTH_SCOPE_DATA_WRITE] })).toContain(marker);
    expect(renderSkillMarkdown({ newRecordUploadLinks: true })).not.toContain(marker);
  });
});

describe('[#32747] create_upload_link: one link, several files', () => {
  let runtime: MCPServerRuntime;
  beforeEach(() => {
    runtime = new MCPServerRuntime({ name: 'file-tools', version: '0.0.0' });
  });

  /** A new-record bridge answering as many ids as `count` asks for. */
  function countingBridge() {
    const bridge = newRecordBridge();
    Object.assign(bridge, {
      async createUploadLinkForNewRecord(object: string, target: { field: string; count?: number }) {
        bridge.calls.push(['createUploadLinkForNewRecord', object, target]);
        return {
          url: 'https://acme.test/api/v1/storage/upload-links/f1.sec',
          expiresAt: '2026-11-13T12:10:00.000Z',
          fileIds: Array.from({ length: target.count ?? 1 }, (_, i) => `f${i + 1}`),
        };
      },
    } satisfies McpFileBridge);
    return bridge;
  }

  it('count passes through to the bridge and the answer carries every id, with instructions to pick them all', async () => {
    const bridge = countingBridge();
    const result = await callTool(runtime, bridge, 'create_upload_link', { objectName: 'claim', field: 'scans', count: 3 });
    expect(result.isError).toBeFalsy();
    expect(bridge.calls).toEqual([['createUploadLinkForNewRecord', 'claim', { field: 'scans', count: 3 }]]);
    const facts = factsOf(result);
    expect(facts.fileIds).toEqual(['f1', 'f2', 'f3']);
    expect(facts.instructions).toContain('pick all 3 files');
    expect(facts.instructions).toContain('set to fileIds (all 3)');
  });

  it('no count asks the bridge as before', async () => {
    const bridge = countingBridge();
    await callTool(runtime, bridge, 'create_upload_link', { objectName: 'claim', field: 'scans' });
    expect(bridge.calls).toEqual([['createUploadLinkForNewRecord', 'claim', { field: 'scans' }]]);
  });

  it('count with a recordId is refused before the bridge is asked', async () => {
    const bridge = countingBridge();
    const result = await callTool(runtime, bridge, 'create_upload_link', { objectName: 'claim', recordId: 'c1', field: 'scans', count: 2 });
    expect(result.isError).toBe(true);
    expect(textOf(result.content[0])).toContain('count is for a record not yet created');
    expect(bridge.calls).toEqual([]);
  });

  it('count is listed only where a link can name no record, and the description says a multi-file link takes several', async () => {
    const served = await uploadLinkSchema(runtime, countingBridge());
    expect(Object.keys(served.inputSchema.properties)).toContain('count');
    // The storage door's cap (UPLOAD_LINK_MAX_FILES), declared where the agent reads it.
    expect(served.inputSchema.properties.count).toMatchObject({ type: 'integer', minimum: 1, maximum: 10 });
    expect(served.description).toContain('takes several files, up to 10');
    const notServed = await uploadLinkSchema(runtime, fullBridge());
    expect(Object.keys(notServed.inputSchema.properties)).not.toContain('count');
    expect(notServed.description).not.toContain('uploads one file');
  });

  it('the skill teaches several files and count', () => {
    const skill = renderSkillMarkdown({ fileTools: true, newRecordUploadLinks: true });
    expect(skill).toContain('takes up to 10 files');
    expect(skill).toContain('send\n  `count` (up to 10)');
    expect(renderSkillMarkdown({ fileTools: true })).not.toContain('`count`');
  });
});

describe('the skill teaches the file tools exactly where they register', () => {
  it('names both for a host that carries them, and each only for the scope that registers it', () => {
    const all = renderSkillMarkdown({ fileTools: true });
    for (const name of FILE_TOOLS) expect(all).toContain(name);
    const read = renderSkillMarkdown({ fileTools: true, grantedScopes: [MCP_OAUTH_SCOPE_DATA_READ] });
    expect(read).toContain('read_file');
    expect(read).not.toContain('create_upload_link');
    const write = renderSkillMarkdown({ fileTools: true, grantedScopes: [MCP_OAUTH_SCOPE_DATA_WRITE] });
    expect(write).toContain('create_upload_link');
    expect(write).not.toContain('read_file');
  });

  it('names neither for a host that does not', () => {
    const md = renderSkillMarkdown();
    for (const name of FILE_TOOLS) expect(md).not.toContain(name);
  });
});

describe('read_file bounds PDF and Word extraction by the host\'s CPU budget and concurrency cap', () => {
  let runtime: MCPServerRuntime;
  const DEFAULTS = { cpuBudgetMs: READ_FILE_CPU_BUDGET_MS_DEFAULT, maxConcurrent: READ_FILE_MAX_CONCURRENT_DEFAULT };
  beforeEach(() => {
    runtime = new MCPServerRuntime({ name: 'file-tools', version: '0.0.0' });
    configureReadFileExtraction(DEFAULTS);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    configureReadFileExtraction(DEFAULTS);
  });

  /**
   * Process CPU time that advances `stepMs` on every read, so "the budget is
   * spent" is decided by how many times the clock is read, never by how fast
   * this machine is.
   */
  function steppingCpuClock(stepMs: number) {
    let now = 0;
    return vi.spyOn(process, 'cpuUsage').mockImplementation((previous?: NodeJS.CpuUsage) => {
      now += stepMs * 1000;
      return previous ? { user: now - previous.user - previous.system, system: 0 } : { user: now, system: 0 };
    });
  }

  const PAGES = ['Page one opens', 'Page two follows', 'Page three closes'];

  it('the two host variables: unset reads the defaults, a positive integer is taken, anything else fails naming the variable', () => {
    expect(resolveReadFileExtractionLimits({})).toEqual(DEFAULTS);
    expect(
      resolveReadFileExtractionLimits({ [READ_FILE_CPU_BUDGET_MS_ENV]: ' 750 ', [READ_FILE_MAX_CONCURRENT_ENV]: '2' }),
    ).toEqual({ cpuBudgetMs: 750, maxConcurrent: 2 });
    for (const bad of ['0', '-5', '1.5', 'abc', '2s']) {
      expect(() => resolveReadFileExtractionLimits({ [READ_FILE_CPU_BUDGET_MS_ENV]: bad })).toThrow(
        `${READ_FILE_CPU_BUDGET_MS_ENV} must be a positive integer`,
      );
      expect(() => resolveReadFileExtractionLimits({ [READ_FILE_MAX_CONCURRENT_ENV]: bad })).toThrow(
        `${READ_FILE_MAX_CONCURRENT_ENV} must be a positive integer`,
      );
    }
  });

  it('CONTROL: under the defaults a small PDF and a small Word document read in full, as before', async () => {
    const bridge = fullBridge();
    const pdf = multiPagePdf(PAGES);
    bridge.next = { name: 'three.pdf', mimeType: 'application/pdf', size: pdf.length, bytes: pdf };
    const fromPdf = await callTool(runtime, bridge, 'read_file', { objectName: 'claim', recordId: 'c1', field: 'policy' });
    expect(fromPdf.isError).toBeUndefined();
    expect(factsOf(fromPdf).truncated).toBeUndefined();
    expect(factsOf(fromPdf).note).toBeUndefined();
    expect(textOf(fromPdf.content[1])).toBe(PAGES.join('\n\n'));

    const docx = zip({ 'word/document.xml': docxBody(['Claim summary', 'Water &amp; mould']) });
    bridge.next = { name: 'summary.docx', mimeType: DOCX, size: docx.length, bytes: docx };
    const fromDocx = await callTool(runtime, bridge, 'read_file', { objectName: 'claim', recordId: 'c1', field: 'policy' });
    expect(factsOf(fromDocx).truncated).toBeUndefined();
    expect(textOf(fromDocx.content[1])).toBe('Claim summary\nWater & mould');
  });

  it('a PDF out of CPU budget answers the pages read so far, truncated, with a note naming the budget and the link', async () => {
    configureReadFileExtraction({ cpuBudgetMs: 1, maxConcurrent: 4 });
    steppingCpuClock(1);
    const bridge = fullBridge();
    const pdf = multiPagePdf(PAGES);
    bridge.next = { name: 'three.pdf', mimeType: 'application/pdf', size: pdf.length, bytes: pdf };
    const result = await callTool(runtime, bridge, 'read_file', { objectName: 'claim', recordId: 'c1', field: 'policy' });
    expect(result.isError).toBeUndefined();
    expect(factsOf(result)).toMatchObject({ content: 'text', format: 'application/pdf', truncated: true });
    expect(factsOf(result).note).toBe(
      'Reading stopped at the CPU-time budget for one file (1 ms) after page 1 of 3, so the text is partial. '
        + 'Download the file with the link for the rest.',
    );
    expect(factsOf(result).download).toBeTruthy();
    expect(textOf(result.content[1])).toBe('Page one opens');
  });

  it('a Word document out of CPU budget answers the paragraphs read so far, stopping between paragraphs', async () => {
    configureReadFileExtraction({ cpuBudgetMs: 1, maxConcurrent: 4 });
    steppingCpuClock(1);
    const bridge = fullBridge();
    const paragraphs = Array.from({ length: 200 }, (_, i) => `P${i + 1}`);
    const docx = zip({ 'word/document.xml': docxBody(paragraphs) });
    bridge.next = { name: 'long.docx', mimeType: DOCX, size: docx.length, bytes: docx };
    const result = await callTool(runtime, bridge, 'read_file', { objectName: 'claim', recordId: 'c1', field: 'policy' });
    expect(factsOf(result)).toMatchObject({ content: 'text', format: DOCX, truncated: true });
    expect(factsOf(result).note).toContain('CPU-time budget for one file (1 ms) after 64 paragraphs');
    expect(textOf(result.content[1])).toBe(paragraphs.slice(0, 64).join('\n'));
  });

  it('out of CPU budget after pages or paragraphs that held no text: no text, and a note that never calls the text partial', async () => {
    configureReadFileExtraction({ cpuBudgetMs: 1, maxConcurrent: 4 });
    steppingCpuClock(1);
    const bridge = fullBridge();
    const pdf = multiPagePdf(['', '', '']);
    bridge.next = { name: 'scan.pdf', mimeType: 'application/pdf', size: pdf.length, bytes: pdf };
    const fromPdf = await callTool(runtime, bridge, 'read_file', { objectName: 'claim', recordId: 'c1', field: 'policy' });
    expect(factsOf(fromPdf)).toMatchObject({
      content: 'none',
      note: 'Reading stopped at the CPU-time budget for one file (1 ms) after page 1 of 3, and no text was found in what was read. '
        + 'Download the file with the link instead.',
    });
    expect(fromPdf.content).toHaveLength(1);

    const docx = zip({ 'word/document.xml': docxBody(Array.from({ length: 200 }, () => '')) });
    bridge.next = { name: 'blank.docx', mimeType: DOCX, size: docx.length, bytes: docx };
    const fromDocx = await callTool(runtime, bridge, 'read_file', { objectName: 'claim', recordId: 'c1', field: 'policy' });
    expect(factsOf(fromDocx)).toMatchObject({
      content: 'none',
      note: 'Reading stopped at the CPU-time budget for one file (1 ms) after 64 paragraphs, and no text was found in what was read. '
        + 'Download the file with the link instead.',
    });
    expect(fromDocx.content).toHaveLength(1);
  });

  it('one extraction over the process-wide cap is refused at once with a retryable SERVICE_UNAVAILABLE, never queued', async () => {
    configureReadFileExtraction({ cpuBudgetMs: 3000, maxConcurrent: 2 });
    const pdf = minimalPdf('Held open');
    const release = holdPdfOpens();
    const held = [
      extractFileContent(pdf, 'application/pdf', 'a.pdf'),
      extractFileContent(pdf, 'application/pdf', 'b.pdf'),
    ];
    try {
      const bridge = fullBridge();
      bridge.next = { name: 'policy.pdf', mimeType: 'application/pdf', size: pdf.length, bytes: pdf };
      const refused = await callTool(runtime, bridge, 'read_file', { objectName: 'claim', recordId: 'c1', field: 'policy' });
      expect(refused.isError).toBe(true);
      expect(JSON.parse(textOf(refused.content[0])).error).toEqual({
        code: 'SERVICE_UNAVAILABLE',
        status: 503,
        message: 'The server is already reading 2 files, the most it reads at once, so this file was not read. Try again in about 3 seconds.',
        details: { retryAfterSeconds: 3 },
      });
      // A text file is no document extraction: the cap does not touch it.
      bridge.next = { name: 'note.txt', mimeType: 'text/plain', size: 2, bytes: new Uint8Array(Buffer.from('ok')) };
      const text = await callTool(runtime, bridge, 'read_file', { objectName: 'claim', recordId: 'c1', field: 'policy' });
      expect(text.isError).toBeUndefined();
    } finally {
      // Let the held two finish even when an assertion above failed, so no
      // slot stays taken into the next test.
      release();
      await Promise.allSettled(held);
    }
    for (const done of await Promise.all(held)) expect(done).toMatchObject({ kind: 'text', text: 'Held open' });
    // The held two finished, so their slots are free again.
    await expect(extractFileContent(pdf, 'application/pdf', 'c.pdf')).resolves.toMatchObject({ kind: 'text' });
  });

  it('the cap counts every extraction in flight: N run, the N+1th is refused', async () => {
    configureReadFileExtraction({ cpuBudgetMs: 1000, maxConcurrent: 3 });
    const pdf = minimalPdf('Counted');
    const docx = zip({ 'word/document.xml': docxBody(['Counted']) });
    const release = holdPdfOpens();
    const attempts = [1, 2, 3, 4].map((n) => extractFileContent(pdf, 'application/pdf', `${n}.pdf`).then(
      (content) => ({ content }),
      (error: unknown) => ({ error }),
    ));
    release();
    const settled = await Promise.all(attempts);
    expect(settled.slice(0, 3).every((s) => 'content' in s)).toBe(true);
    expect(settled[3]).toEqual({ error: expect.any(ReadFileExtractionBusyError) });
    // Word extraction holds a slot too, and is refused the same way when none is free.
    configureReadFileExtraction({ cpuBudgetMs: 1000, maxConcurrent: 1 });
    const holdOne = holdPdfOpens();
    const pdfInFlight = extractFileContent(pdf, 'application/pdf', 'held.pdf');
    await expect(extractFileContent(docx, DOCX, 'w.docx')).rejects.toBeInstanceOf(ReadFileExtractionBusyError);
    holdOne();
    await pdfInFlight;
  });

  it('an extraction that throws releases its slot', async () => {
    configureReadFileExtraction({ cpuBudgetMs: 1000, maxConcurrent: 1 });
    vi.spyOn(process, 'cpuUsage').mockImplementationOnce(() => {
      throw new Error('clock unavailable');
    });
    const bridge = fullBridge();
    const pdf = minimalPdf('After the throw');
    bridge.next = { name: 'policy.pdf', mimeType: 'application/pdf', size: pdf.length, bytes: pdf };
    const thrown = await callTool(runtime, bridge, 'read_file', { objectName: 'claim', recordId: 'c1', field: 'policy' });
    expect(factsOf(thrown)).toMatchObject({ content: 'none', note: 'The file\'s content could not be read. Download it with the link instead.' });
    const next = await callTool(runtime, bridge, 'read_file', { objectName: 'claim', recordId: 'c1', field: 'policy' });
    expect(next.isError).toBeUndefined();
    expect(textOf(next.content[1])).toBe('After the throw');
  });
});
