// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0106 D1/D5] The stdio transport's object-schema reads answer the field
 * set every other object-schema exit answers the same caller: `describe_object`,
 * `list_objects`' `fieldCount`, `validate_expression`'s fields in scope and the
 * `objectstack://objects` resources serve no field the principal cannot read.
 *
 * Driven by the SAME case table the REST and dispatcher `/meta` suites run
 * (`OBJECT_SCHEMA_MASK_CASES`, `@objectstack/metadata-core/testing`), so every
 * tier is judged here as it is there: the projection (D1), the three D6
 * failure postures, the D4 exemptions, the D7 fallback and the D8 switch. The
 * table's own matcher reads a `fields` RECORD and the `/meta` document's other
 * positions; `describe_object` answers a field LIST and none of those
 * positions, so the verdict is restated here over what the tool serves:
 *
 *  - `fields` — exactly the present names, in declared order, and no absent
 *    name anywhere in the tool's text, as an identifier token;
 *  - `unmasked` — the answer is byte-identical to the one a deployment with
 *    no security service gets, which is the shape this tool always served;
 *  - `fault` — a coded tool error carrying the `/meta` door's code and status
 *    (`FIELD_VISIBILITY_UNRESOLVED`, 503) and no field.
 *
 * The plugin composition is pinned beneath the table: `MCPServerPlugin` hands
 * the bridge and the object resources the host's `security` service.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { IDataEngine, IMetadataService } from '@objectstack/spec/contracts';
import {
  FLS_CONTRACT_ALL_FIELDS,
  FLS_CONTRACT_OBJECT,
  OBJECT_SCHEMA_MASK_CASES,
  securityDoubleFor,
  type ObjectSchemaMaskCase,
} from '@objectstack/metadata-core/testing';
import {
  OBJECT_SCHEMA_MASK_DISABLE_ENV,
  applyInjectedSystemColumns,
  assertEngineUpdateDispatch,
  type ObjectSchemaReadDelegateSource,
} from '@objectstack/metadata-core';
import { SEARCH_COMPANION_FIELD } from '@objectstack/spec/data';
import { provisionSearchCompanion } from '@objectstack/objectql/core';
import { callerObjectView, createStdioDataBridge, stdioObjectView } from './stdio-data-bridge.js';
import { registerObjectTools } from './mcp-http-tools.js';
import { MCPServerPlugin } from './plugin.js';
import { buildObjectSchemaResource, type MCPServerRuntime } from './mcp-server-runtime.js';

const OBJECT = FLS_CONTRACT_OBJECT.name;
const account = () => JSON.parse(JSON.stringify(FLS_CONTRACT_OBJECT));

/** Does `name` occur in `text` as an identifier token? */
const mentions = (text: string, name: string) => (text.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? ([] as string[])).includes(name);

interface ToolAnswer {
  isError: boolean;
  text: string;
  json: any;
}

/** The stdio bridge under `testCase`'s caller and security service, behind the real tools. */
async function connectBridge(testCase: ObjectSchemaMaskCase | undefined, schemaReadDelegates?: ObjectSchemaReadDelegateSource) {
  const security = testCase ? securityDoubleFor(testCase) : undefined;
  const metadataService = {
    listObjects: vi.fn(async () => [account()]),
    getObject: vi.fn(async (name: string) => (name === OBJECT ? account() : undefined)),
  };
  const bridge = createStdioDataBridge({
    engine: {} as unknown as IDataEngine,
    metadataService: metadataService as unknown as IMetadataService,
    resolvePrincipal: async () => ({ ...(testCase?.context ?? { userId: 'u_staff' }) }) as unknown as ExecutionContext,
    ...(security ? { security: () => security } : {}),
    ...(schemaReadDelegates ? { schemaReadDelegates } : {}),
  });
  const server = new McpServer({ name: 'pin', version: '0' });
  registerObjectTools(server, bridge);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: 'pin', version: '0' });
  await client.connect(clientSide);
  const call = async (name: string, args: Record<string, unknown>): Promise<ToolAnswer> => {
    const res = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: Array<{ text: string }> };
    const text = res.content[0]!.text;
    let json: any;
    try { json = JSON.parse(text); } catch { json = undefined; }
    return { isError: res.isError === true, text, json };
  };
  return { call, close: () => client.close() };
}

/** Run `run` with the D8 switch set as `testCase` asks. */
async function underDeployment<T>(testCase: ObjectSchemaMaskCase | undefined, run: () => Promise<T>): Promise<T> {
  const previous = process.env[OBJECT_SCHEMA_MASK_DISABLE_ENV];
  if (testCase?.maskingDisabled) process.env[OBJECT_SCHEMA_MASK_DISABLE_ENV] = '1';
  else delete process.env[OBJECT_SCHEMA_MASK_DISABLE_ENV];
  try {
    return await run();
  } finally {
    if (previous === undefined) delete process.env[OBJECT_SCHEMA_MASK_DISABLE_ENV];
    else process.env[OBJECT_SCHEMA_MASK_DISABLE_ENV] = previous;
  }
}

/** One case's answers from the three tools that serve the object's fields. */
async function answersUnder(testCase: ObjectSchemaMaskCase | undefined, schemaReadDelegates?: ObjectSchemaReadDelegateSource) {
  return underDeployment(testCase, async () => {
    const session = await connectBridge(testCase, schemaReadDelegates);
    try {
      return {
        described: await session.call('describe_object', { objectName: OBJECT }),
        listed: await session.call('list_objects', {}),
        validated: await session.call('validate_expression', { objectName: OBJECT, expression: 'record.name' }),
        // The same principal's answers for a name nothing declares.
        unknownDescribed: await session.call('describe_object', { objectName: 'no_such_object' }),
        unknownValidated: await session.call('validate_expression', { objectName: 'no_such_object', expression: 'record.name' }),
      };
    } finally {
      await session.close();
    }
  });
}

/**
 * The answer this tool serves an unrestricted caller: the declared fields with
 * what a write needs ([#32435]: `readonly`, `system`, a select's options as
 * value + label), and the declared rules' messages without their expressions.
 */
const DECLARED_ANSWER = {
  name: FLS_CONTRACT_OBJECT.name,
  label: FLS_CONTRACT_OBJECT.label,
  fields: [
    { name: 'id', type: 'text', label: 'Id', required: false, readonly: false, system: false },
    { name: 'name', type: 'text', label: 'Name', required: false, readonly: false, system: false },
    {
      name: 'salary_grade',
      type: 'select',
      label: 'Salary Grade',
      required: false,
      readonly: false,
      system: false,
      options: [{ value: 'band_a', label: 'Band A' }, { value: 'band_b', label: 'Band B' }],
    },
    // [#32530] A formula is computed on read: a write to it never stands.
    { name: 'bonus_formula', type: 'formula', label: 'Bonus', required: false, readonly: true, system: false },
  ],
  validations: [
    { name: 'graded_account_needs_name', type: 'script', message: 'A graded account needs a name.', fields: [] },
    { name: 'bonus_needs_name', type: 'cross_field', message: 'A bonus needs a name.', fields: ['bonus_formula', 'name'] },
    { name: 'name_not_blank', type: 'script', message: 'Name must not be blank.', fields: [] },
  ].map(({ fields, ...rule }) => ({ ...rule, severity: 'error', events: ['insert', 'update'], fields })),
  enableFeatures: (FLS_CONTRACT_OBJECT as { enable?: unknown }).enable ?? {},
};

describe('[ADR-0106] stdio describe_object / list_objects / validate_expression — the shared case table', () => {
  let baseline: Awaited<ReturnType<typeof answersUnder>>;
  beforeEach(async () => {
    // No security service at all: D6 tier 1, the answer as declared.
    baseline = await answersUnder(undefined);
  });

  it('the baseline is the answer this tool always served', () => {
    expect(baseline.described.isError).toBe(false);
    expect(baseline.described.json).toEqual(DECLARED_ANSWER);
    expect(baseline.described.json.fields.map((f: any) => f.name)).toEqual([...FLS_CONTRACT_ALL_FIELDS]);
  });

  for (const testCase of OBJECT_SCHEMA_MASK_CASES) {
    it(testCase.id, async () => {
      const { described, listed, validated, unknownDescribed, unknownValidated } = await answersUnder(testCase);
      const expected = testCase.expect;
      if (expected.kind === 'absent') {
        // [ruling record 6787890900] Answered exactly as a name nothing
        // declares — the object's own name aside — and left out of the listing.
        const asUnknown = (text: string) => text.split(OBJECT).join('no_such_object');
        expect(described.isError).toBe(unknownDescribed.isError);
        expect(asUnknown(described.text)).toBe(unknownDescribed.text);
        expect(asUnknown(validated.text)).toBe(unknownValidated.text);
        expect(listed.json.objects.map((o: any) => o.name)).not.toContain(OBJECT);
        return;
      }
      if (expected.kind === 'fault') {
        for (const answer of [described, listed, validated]) {
          expect(answer.isError, `${testCase.id}: refused, never served`).toBe(true);
          expect({ code: answer.json?.error?.code, status: answer.json?.error?.status })
            .toEqual({ code: 'FIELD_VISIBILITY_UNRESOLVED', status: 503 });
          expect(mentions(answer.text, 'salary_grade')).toBe(false);
        }
        return;
      }
      expect(described.isError).toBe(false);
      const fieldCount = listed.json.objects.find((o: any) => o.name === OBJECT)?.fieldCount;
      if (expected.kind === 'unmasked') {
        // Byte-identical to the unrestricted answer, not merely equal in names.
        expect(described.text).toBe(baseline.described.text);
        expect(listed.text).toBe(baseline.listed.text);
        expect(validated.text).toBe(baseline.validated.text);
        expect(fieldCount).toBe(FLS_CONTRACT_ALL_FIELDS.length);
        return;
      }
      expect(described.json.fields.map((f: any) => f.name)).toEqual(
        FLS_CONTRACT_ALL_FIELDS.filter((name) => expected.present.includes(name)),
      );
      expect(fieldCount).toBe(expected.present.length);
      for (const name of expected.absent) {
        for (const answer of [described, listed, validated]) {
          expect(mentions(answer.text, name), `${testCase.id}: '${name}' must not exist for this caller`).toBe(false);
        }
      }
    });
  }
});

// [#46630] The tool gives the save's option-label refusal, which names the field
// and the stored value. A caller not served the field gets neither.
describe('[ADR-0106] validate_expression names no option of a field the caller is not served', () => {
  const MASKED = OBJECT_SCHEMA_MASK_CASES.find((c) => c.expect.kind === 'fields' && c.expect.absent.includes('salary_grade'))!;
  const judgedBy = (testCase: ObjectSchemaMaskCase | undefined, site: string) =>
    underDeployment(testCase, async () => {
      const session = await connectBridge(testCase);
      try {
        return await session.call('validate_expression', { objectName: OBJECT, expression: "record.salary_grade == 'Band A'", site });
      } finally {
        await session.close();
      }
    });

  for (const site of ['validation', 'flow_condition']) {
    it(`site ${site}`, async () => {
      const served = await judgedBy(undefined, site);
      expect(served.json.ok).toBe(false);
      expect(served.text).toContain('band_a');

      const masked = await judgedBy(MASKED, site);
      expect(masked.json.inScope.fields).not.toContain('salary_grade');
      expect(masked.text).not.toMatch(/band_a|band_b|Band B|option-label/);
    });
  }
});

describe('[decision 6840464379] an unreadable object its owner opens through a schemaReadDelegate', () => {
  const UNREADABLE = OBJECT_SCHEMA_MASK_CASES.find((c) => c.id === 'unreadable-object/absent')!;
  const caseWith = (readable: readonly string[]): ObjectSchemaMaskCase => ({ ...UNREADABLE, readable });
  /** A source whose `account` names `owner_door`, a service answering `verdict`. */
  const sourceAnswering = (verdict: boolean) => {
    const authorizeSchemaRead = vi.fn(async () => verdict);
    const source: ObjectSchemaReadDelegateSource = {
      declaredDelegate: (name) => (name === OBJECT ? 'owner_door' : undefined),
      service: (name) => (name === 'owner_door' ? { authorizeSchemaRead } : undefined),
    };
    return { source, authorizeSchemaRead };
  };

  it('serves it to a principal the delegate admits, projected by their field security', async () => {
    const { source, authorizeSchemaRead } = sourceAnswering(true);
    const { described, listed, validated } = await answersUnder(caseWith(['id', 'name']), source);
    expect(described.isError).toBe(false);
    expect(described.json.fields.map((f: any) => f.name)).toEqual(['id', 'name']);
    expect(listed.json.objects.find((o: any) => o.name === OBJECT)?.fieldCount).toBe(2);
    expect(validated.isError).toBe(false);
    for (const answer of [described, listed, validated]) {
      expect(mentions(answer.text, 'salary_grade')).toBe(false);
      expect(mentions(answer.text, 'bonus_formula')).toBe(false);
    }
    // Asked about this transport's principal, for the object it declares.
    const [object, context] = authorizeSchemaRead.mock.calls[0] as unknown as [string, any];
    expect(object).toBe(OBJECT);
    expect(context.userId).toBe(UNREADABLE.context.userId);
  });

  it('keeps it absent for a principal the delegate refuses, exactly as with no delegate', async () => {
    const refused = await answersUnder(caseWith(['id', 'name']), sourceAnswering(false).source);
    const undeclared = await answersUnder(caseWith(['id', 'name']));
    for (const answers of [refused, undeclared]) {
      expect(answers.described.text.split(OBJECT).join('no_such_object')).toBe(answers.unknownDescribed.text);
      expect(answers.listed.json.objects.map((o: any) => o.name)).not.toContain(OBJECT);
    }
  });
});

describe('[ADR-0106] MCPServerPlugin hands the stdio bridge and the object resources the host security service', () => {
  const originalEnv = { ...process.env };
  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env[OBJECT_SCHEMA_MASK_DISABLE_ENV];
    process.env.OS_MCP_STDIO_API_KEY = 'osk_object_schema_mask_pin';
  });
  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  /** The plugin over a security service answering `readable`, and a client on its long-lived server. */
  async function boot(
    readable: readonly string[] | 'throw',
    opts: { objectReadable?: boolean; delegate?: (object: string, context: any) => boolean } = {},
  ) {
    const metadata = {
      listObjects: vi.fn(async () => [account()]),
      getObject: vi.fn(async (name: string) => (name === OBJECT ? account() : null)),
      get: vi.fn(async () => null),
      list: vi.fn(async () => []),
      exists: vi.fn(async () => false),
      getRegisteredTypes: vi.fn(async () => ['object']),
      register: vi.fn(),
      unregister: vi.fn(),
    };
    const objectql = {
      // The stdio principal resolves from this key row and its owner.
      find: vi.fn(async (object: string, query?: any) => {
        if (object === 'sys_api_key') return [{ id: 'k1', user_id: 'usr_stdio', revoked: false }];
        if (object === 'sys_user') return query?.where?.id === 'usr_stdio' ? [{ id: 'usr_stdio' }] : [];
        return [];
      }),
      update: vi.fn(async (_o: string, data: Record<string, unknown>, options?: any) => {
        assertEngineUpdateDispatch(data, options);
        return {};
      }),
      // [decision 6840464379] The registered definition the delegate source reads.
      getSchema: vi.fn((name: string) => (name === OBJECT && opts.delegate ? { ...account(), schemaReadDelegate: 'owner_door' } : undefined)),
    };
    const answer = async () => {
      if (readable === 'throw') throw new Error('security service unhealthy (test)');
      return [...readable];
    };
    const security = {
      getReadableFields: vi.fn(answer),
      getMetadataReadableFields: vi.fn(answer),
      ...(opts.objectReadable === false ? { canReadObject: vi.fn(async () => false) } : {}),
    };
    const registry = new Map<string, unknown>([['metadata', metadata], ['objectql', objectql], ['security', security]]);
    if (opts.delegate) registry.set('owner_door', { authorizeSchemaRead: vi.fn(async (o: string, c: any) => opts.delegate!(o, c)) });
    const ctx: any = {
      registerService: vi.fn((name: string, service: unknown) => registry.set(name, service)),
      getService: vi.fn((name: string) => {
        if (!registry.has(name)) throw new Error(`Service "${name}" not found`);
        return registry.get(name);
      }),
      replaceService: vi.fn(),
      getServices: vi.fn(() => registry),
      hook: vi.fn(),
      trigger: vi.fn(async () => {}),
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
      getKernel: vi.fn(() => ({})),
    };
    const plugin = new MCPServerPlugin({ autoStart: true });
    await plugin.init(ctx);
    const runtime = registry.get('mcp') as MCPServerRuntime;
    // `start()` would claim this process's real stdin/stdout.
    vi.spyOn(runtime, 'start').mockResolvedValue(undefined);
    await plugin.start(ctx);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await runtime.server.connect(serverSide);
    const client = new Client({ name: 'pin', version: '0' });
    await client.connect(clientSide);
    const tool = async (name: string, args: Record<string, unknown>) => {
      const res = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: Array<{ text: string }> };
      return { isError: res.isError === true, text: res.content[0]!.text };
    };
    const resource = async (uri: string) => {
      const res = await client.readResource({ uri });
      return (res.contents[0] as { text: string }).text;
    };
    return { tool, resource, security, close: () => client.close() };
  }

  it('a field the key principal cannot read is in neither the tools nor the resources', async () => {
    const k = await boot(['id', 'name']);
    try {
      const described = await k.tool('describe_object', { objectName: OBJECT });
      expect(described.isError).toBe(false);
      expect(JSON.parse(described.text).fields.map((f: any) => f.name)).toEqual(['id', 'name']);
      const schema = await k.resource(`objectstack://objects/${OBJECT}`);
      expect(JSON.parse(schema).fields.map((f: any) => f.name)).toEqual(['id', 'name']);
      const listing = JSON.parse(await k.resource('objectstack://objects'));
      expect(listing.objects.find((o: any) => o.name === OBJECT)?.fieldCount).toBe(2);
      for (const text of [described.text, schema]) {
        expect(mentions(text, 'salary_grade')).toBe(false);
        expect(mentions(text, 'bonus_formula')).toBe(false);
      }
      // Asked about the key's own principal, never a system context.
      const [, context] = k.security.getMetadataReadableFields.mock.calls[0] as unknown as [string, any];
      expect(context.userId).toBe('usr_stdio');
      expect(context.isSystem).toBe(false);
    } finally {
      await k.close();
    }
  });

  it('a field visibility that cannot be evaluated refuses the tool and the resources with the door code', async () => {
    const k = await boot('throw');
    try {
      const described = await k.tool('describe_object', { objectName: OBJECT });
      expect(described.isError).toBe(true);
      expect(JSON.parse(described.text).error).toMatchObject({ code: 'FIELD_VISIBILITY_UNRESOLVED', status: 503 });
      for (const uri of [`objectstack://objects/${OBJECT}`, 'objectstack://objects']) {
        const body = JSON.parse(await k.resource(uri));
        expect({ code: body.code, status: body.status }).toEqual({ code: 'FIELD_VISIBILITY_UNRESOLVED', status: 503 });
        expect(body.fields).toBeUndefined();
        expect(body.objects).toBeUndefined();
      }
    } finally {
      await k.close();
    }
  });

  it('[decision 6840464379] an unreadable object is served on both to the key principal its declared delegate admits', async () => {
    const admitted = await boot(['id', 'name'], { objectReadable: false, delegate: (_o, c) => c?.userId === 'usr_stdio' });
    try {
      const described = await admitted.tool('describe_object', { objectName: OBJECT });
      expect(described.isError).toBe(false);
      expect(JSON.parse(described.text).fields.map((f: any) => f.name)).toEqual(['id', 'name']);
      expect(JSON.parse(await admitted.resource(`objectstack://objects/${OBJECT}`)).fields.map((f: any) => f.name))
        .toEqual(['id', 'name']);
    } finally {
      await admitted.close();
    }
    const refused = await boot(['id', 'name'], { objectReadable: false, delegate: () => false });
    try {
      expect((await refused.tool('describe_object', { objectName: OBJECT })).isError).toBe(true);
      const listing = JSON.parse(await refused.resource('objectstack://objects'));
      expect(listing.objects.map((o: any) => o.name)).not.toContain(OBJECT);
    } finally {
      await refused.close();
    }
  });

  it('CONTROL — a principal who may read every field is served the declared answer on both', async () => {
    const k = await boot([...FLS_CONTRACT_ALL_FIELDS]);
    try {
      const described = await k.tool('describe_object', { objectName: OBJECT });
      expect(JSON.parse(described.text)).toEqual(DECLARED_ANSWER);
      expect(JSON.parse(await k.resource(`objectstack://objects/${OBJECT}`)).fields.map((f: any) => f.name))
        .toEqual([...FLS_CONTRACT_ALL_FIELDS]);
    } finally {
      await k.close();
    }
  });
});

describe('[#32435] stdio describe_object serves what a write needs, as the caller is served the object', () => {
  const WRITE_OBJECT = {
    name: 'leave_request',
    label: 'Leave request',
    fields: {
      subject: { type: 'text', label: 'Subject', required: true },
      leave_type: {
        type: 'select',
        label: 'Leave type',
        required: true,
        // `color` is presentation: the answer carries value + label only.
        options: [{ value: 'annual', label: 'Annual', color: '#0a0' }, { value: 'sick', label: 'Sick' }],
        defaultValue: 'annual',
      },
      secret_margin: { type: 'currency', label: 'Margin' },
      created_at: { type: 'datetime', label: 'Created At', readonly: true, system: true },
    },
    validations: [
      { type: 'script', name: 'subject_not_blank', condition: 'record.subject == ""', message: 'Subject must not be blank.' },
      {
        type: 'cross_field',
        name: 'margin_needs_subject',
        fields: ['secret_margin', 'subject'],
        condition: 'record.subject == null',
        message: 'A margin needs a subject.',
      },
      // Names the hidden field in its MESSAGE alone.
      { type: 'script', name: 'message_names_hidden', condition: 'record.subject == "x"', message: 'Fill secret_margin first.' },
      { type: 'script', name: 'retired_rule', active: false, condition: 'record.subject == "y"', message: 'Retired.' },
      {
        type: 'state_machine',
        name: 'leave_type_flow',
        field: 'leave_type',
        transitions: { annual: ['sick'] },
        severity: 'warning',
        events: ['update'],
        message: 'Leave type cannot change back.',
      },
      {
        type: 'conditional',
        name: 'sick_needs_subject',
        when: 'record.leave_type == "sick"',
        message: 'Sick leave validation',
        then: { type: 'script', name: 'sick_subject', condition: 'record.subject == null', message: 'Sick leave needs a subject.' },
      },
    ],
  };

  async function describeAs(readable: readonly string[] | undefined) {
    const security = readable
      ? {
          getReadableFields: async () => [...readable],
          getMetadataReadableFields: async () => [...readable],
          canReadObject: async () => true,
        }
      : undefined;
    const object = () => JSON.parse(JSON.stringify(WRITE_OBJECT));
    const bridge = createStdioDataBridge({
      engine: {} as unknown as IDataEngine,
      metadataService: {
        listObjects: vi.fn(async () => [object()]),
        getObject: vi.fn(async (name: string) => (name === WRITE_OBJECT.name ? object() : undefined)),
      } as unknown as IMetadataService,
      resolvePrincipal: async () => ({ userId: 'u_member' }) as unknown as ExecutionContext,
      ...(security ? { security: () => security } : {}),
    });
    const server = new McpServer({ name: 'pin', version: '0' });
    registerObjectTools(server, bridge);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    const client = new Client({ name: 'pin', version: '0' });
    await client.connect(clientSide);
    try {
      const res = (await client.callTool({ name: 'describe_object', arguments: { objectName: WRITE_OBJECT.name } })) as {
        isError?: boolean;
        content: Array<{ text: string }>;
      };
      expect(res.isError === true).toBe(false);
      return { text: res.content[0]!.text, json: JSON.parse(res.content[0]!.text) };
    } finally {
      await client.close();
    }
  }

  const SUBJECT = { name: 'subject', type: 'text', label: 'Subject', required: true, readonly: false, system: false };
  const LEAVE_TYPE = {
    name: 'leave_type',
    type: 'select',
    label: 'Leave type',
    required: true,
    readonly: false,
    system: false,
    options: [{ value: 'annual', label: 'Annual' }, { value: 'sick', label: 'Sick' }],
    defaultValue: 'annual',
  };
  const CREATED_AT = { name: 'created_at', type: 'datetime', label: 'Created At', required: false, readonly: true, system: true };
  const RULE = (name: string, type: string, message: string, fields: string[], extra: Record<string, unknown> = {}) => ({
    name, type, message, severity: 'error', events: ['insert', 'update'], fields, ...extra,
  });

  it('a member denied a field is served options, defaults, readonly/system and the rule messages, and nothing of the field', async () => {
    const { text, json } = await describeAs(['subject', 'leave_type', 'created_at']);
    expect(json.fields).toEqual([SUBJECT, LEAVE_TYPE, CREATED_AT]);
    expect(json.validations).toEqual([
      RULE('subject_not_blank', 'script', 'Subject must not be blank.', []),
      RULE('leave_type_flow', 'state_machine', 'Leave type cannot change back.', ['leave_type'], { severity: 'warning', events: ['update'] }),
      RULE('sick_needs_subject', 'conditional', 'Sick leave validation', [], {
        then: RULE('sick_subject', 'script', 'Sick leave needs a subject.', []),
      }),
    ]);
    // The hidden field is named nowhere: not a field, not a rule's `fields`, not a message.
    expect(mentions(text, 'secret_margin')).toBe(false);
    // A rule's expression is never served, only its message and the fields it names.
    expect(text).not.toContain('record.');
  });

  it('CONTROL — a caller who may read every field is served every active rule, the hidden-field ones included', async () => {
    const { text, json } = await describeAs(['subject', 'leave_type', 'secret_margin', 'created_at']);
    expect(json.fields.map((f: any) => f.name)).toEqual(['subject', 'leave_type', 'secret_margin', 'created_at']);
    expect(json.validations.map((r: any) => r.name)).toEqual([
      'subject_not_blank', 'margin_needs_subject', 'message_names_hidden', 'leave_type_flow', 'sick_needs_subject',
    ]);
    expect(json.validations[1].fields).toEqual(['secret_margin', 'subject']);
    // An inactive rule never runs, so it is not described.
    expect(mentions(text, 'retired_rule')).toBe(false);
    expect(text).not.toContain('record.');
    // …and it is the answer a deployment with no security service gets.
    expect(text).toBe((await describeAs(undefined)).text);
  });
});

describe('[#32530] stdio describe_object and the objects resource serve readonly where a write never stands', () => {
  const TICKET = {
    name: 'ticket',
    label: 'Ticket',
    fields: {
      // CONTROL: an ordinary field, writable.
      title: { type: 'text', label: 'Title' },
      // CONTROL: a declared `readonly` stays true.
      frozen_note: { type: 'text', label: 'Frozen note', readonly: true },
      // A hand-authored runtime-owned literal: no `readonly` flag.
      ticket_no: { type: 'autonumber', label: 'Ticket No' },
      // Computed on read, no column.
      total: { type: 'formula', label: 'Total', expression: 'record.qty * 2' },
      // The write path strips a formula by its TYPE, an expression or not.
      bare_formula: { type: 'formula', label: 'Bare formula' },
      // A stored field the engine computes on every write.
      doubled: { type: 'number', label: 'Doubled', expression: 'record.qty * 2' },
    },
  };
  const EXPECTED = { title: false, frozen_note: true, ticket_no: true, total: true, bare_formula: true, doubled: true };
  const readonlyOf = (described: any) => Object.fromEntries(described.fields.map((f: any) => [f.name, f.readonly]));
  const metadataService = () => {
    const object = () => JSON.parse(JSON.stringify(TICKET));
    return {
      listObjects: vi.fn(async () => [object()]),
      getObject: vi.fn(async (name: string) => (name === TICKET.name ? object() : undefined)),
    } as unknown as IMetadataService;
  };

  it('describe_object over stdio', async () => {
    const bridge = createStdioDataBridge({
      engine: {} as unknown as IDataEngine,
      metadataService: metadataService(),
      resolvePrincipal: async () => ({ userId: 'u_member' }) as unknown as ExecutionContext,
    });
    const server = new McpServer({ name: 'pin', version: '0' });
    registerObjectTools(server, bridge);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    const client = new Client({ name: 'pin', version: '0' });
    await client.connect(clientSide);
    try {
      const res = (await client.callTool({ name: 'describe_object', arguments: { objectName: TICKET.name } })) as {
        isError?: boolean;
        content: Array<{ text: string }>;
      };
      expect(res.isError === true).toBe(false);
      expect(readonlyOf(JSON.parse(res.content[0]!.text))).toEqual(EXPECTED);
    } finally {
      await client.close();
    }
  });

  it('the objectstack://objects/{name} resource', async () => {
    const result = await buildObjectSchemaResource(metadataService(), TICKET.name);
    expect(readonlyOf(JSON.parse(result.contents[0]!.text))).toEqual(EXPECTED);
  });
});

describe('stdio describe_object and the objects resource judge readonly on the DECLARED field, as the HTTP twin does', () => {
  // The HTTP twin's fixture (`packages/runtime/src/domains/mcp-object-schema-mask.test.ts`,
  // "describe_object serves readonly where a write never stands — the real
  // engine and security layer"): `marked_up` is a stored expression over
  // `hidden_cost`, which the member may not read. Field-level security covers
  // what a value is computed from, so the security service withholds
  // `marked_up` from the member with `hidden_cost`.
  const TICKET = {
    name: 'ticket',
    label: 'Ticket',
    fields: {
      title: { type: 'text', label: 'Title' },
      qty: { type: 'number', label: 'Qty' },
      frozen_note: { type: 'text', label: 'Frozen note', readonly: true },
      ticket_no: { type: 'autonumber', label: 'Ticket No' },
      total: { type: 'formula', label: 'Total', expression: 'record.qty * 2' },
      bare_formula: { type: 'formula', label: 'Bare formula' },
      doubled: { type: 'number', label: 'Doubled', expression: 'record.qty * 2' },
      locked_note: { type: 'text', label: 'Locked note' },
      hidden_cost: { type: 'number', label: 'Hidden cost' },
      marked_up: { type: 'number', label: 'Marked up', expression: 'record.hidden_cost * 2' },
    },
  };
  /**
   * The member's answer, field for field: the map the HTTP twin's PARITY pin
   * holds for the same declaration and the same mask. Neither `hidden_cost`
   * nor `marked_up`, the stored expression over it, is served.
   */
  const MEMBER_READONLY = {
    title: false,
    qty: false,
    frozen_note: true,
    ticket_no: true,
    total: true,
    bare_formula: true,
    doubled: true,
    locked_note: false,
  };
  /** The security service's answer for the member, as the HTTP twin's real one gives it. */
  const READABLE = Object.keys(TICKET.fields).filter((f) => f !== 'hidden_cost' && f !== 'marked_up');
  const memberSecurity = {
    getReadableFields: async () => [...READABLE],
    getMetadataReadableFields: async () => [...READABLE],
    canReadObject: async () => true,
  };
  const readonlyOf = (described: any) => Object.fromEntries(described.fields.map((f: any) => [f.name, f.readonly]));
  const metadataService = () => {
    const object = () => JSON.parse(JSON.stringify(TICKET));
    return {
      listObjects: vi.fn(async () => [object()]),
      getObject: vi.fn(async (name: string) => (name === TICKET.name ? object() : undefined)),
    } as unknown as IMetadataService;
  };
  const MEMBER = async () => ({ userId: 'u_member' }) as unknown as ExecutionContext;

  async function describeOverStdio(): Promise<{ text: string; json: any }> {
    const bridge = createStdioDataBridge({
      engine: {} as unknown as IDataEngine,
      metadataService: metadataService(),
      resolvePrincipal: MEMBER,
      security: () => memberSecurity,
    });
    const server = new McpServer({ name: 'pin', version: '0' });
    registerObjectTools(server, bridge);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    const client = new Client({ name: 'pin', version: '0' });
    await client.connect(clientSide);
    try {
      const res = (await client.callTool({ name: 'describe_object', arguments: { objectName: TICKET.name } })) as {
        isError?: boolean;
        content: Array<{ text: string }>;
      };
      expect(res.isError === true).toBe(false);
      return { text: res.content[0]!.text, json: JSON.parse(res.content[0]!.text) };
    } finally {
      await client.close();
    }
  }

  /** The resource as the plugin wires it for a stdio principal: the caller view over `stdioObjectView`. */
  async function describeOverResource(): Promise<{ text: string; json: any }> {
    const service = metadataService();
    const view = callerObjectView(stdioObjectView({ metadataService: service }), {
      resolvePrincipal: MEMBER,
      security: () => memberSecurity,
    });
    const result = await buildObjectSchemaResource(service, TICKET.name, undefined, view);
    const text = String(result.contents[0]!.text);
    return { text, json: JSON.parse(text) };
  }

  it('precondition: the member\'s served object carries neither hidden_cost nor marked_up, the stored expression over it', async () => {
    const view = callerObjectView(stdioObjectView({ metadataService: metadataService() }), {
      resolvePrincipal: MEMBER,
      security: () => memberSecurity,
    });
    const served = (await view.getObject(TICKET.name)) as any;
    expect(served.fields.marked_up, 'the stored expression over the hidden field is not served').toBeUndefined();
    expect(served.fields.hidden_cost, 'the field it names is not served').toBeUndefined();
    expect(served.fields.doubled, 'CONTROL: a stored expression over a readable field is served').toBeDefined();
  });

  for (const [door, describe] of [
    ['describe_object over stdio', describeOverStdio],
    ['the objectstack://objects/{name} resource', describeOverResource],
  ] as const) {
    it(`${door}: neither marked_up nor hidden_cost is served, and the rest keep their readonly`, async () => {
      const { text, json } = await describe();
      expect(readonlyOf(json)).toEqual(MEMBER_READONLY);
      expect(mentions(text, 'hidden_cost')).toBe(false);
      expect(text).not.toContain('record.');
      expect(json.fields.find((f: any) => f.name === 'marked_up')).toBeUndefined();
    });
  }

  it('the tool and the resource answer the member the same fields', async () => {
    expect((await describeOverResource()).json.fields).toEqual((await describeOverStdio()).json.fields);
  });
});

describe('stdio describe_object and the objects resource never list the hidden search companion', () => {
  // A field-scoped search object as the registry serves it with pinyin search
  // on: the injected system columns, and the companion the engine stamps
  // beside the display field (`provisionSearchCompanion`, the producer's own
  // function, not a transcription of its output). The companion is a column
  // no caller may read, write or name, so the door that offers an agent a
  // field to use does not list it. The HTTP twin is pinned on a real engine in
  // `packages/runtime/src/domains/mcp-object-schema-mask.test.ts`.
  const CONTACT = 'sc_contact';
  const served = () => provisionSearchCompanion(applyInjectedSystemColumns({
    name: CONTACT,
    label: 'Contact',
    fields: {
      name: { type: 'text', label: 'Name', required: true },
      email: { type: 'email', label: 'Email' },
    },
  }));
  const metadataService = () => ({
    listObjects: vi.fn(async () => [served()]),
    getObject: vi.fn(async (name: string) => (name === CONTACT ? served() : undefined)),
  }) as unknown as IMetadataService;
  const KEPT = ['name', 'email', 'created_at', 'updated_at', 'organization_id'];
  const namesOf = (described: any): string[] => described.fields.map((f: any) => f.name);

  it('precondition: the served object carries the companion', () => {
    expect(Object.keys(served().fields)).toContain(SEARCH_COMPANION_FIELD);
  });

  it('describe_object over stdio', async () => {
    const bridge = createStdioDataBridge({
      engine: {} as unknown as IDataEngine,
      metadataService: metadataService(),
      resolvePrincipal: async () => ({ userId: 'u_member' }) as unknown as ExecutionContext,
    });
    expect(Object.keys((await bridge.servedObjectDefinitionOf!(CONTACT))!.fields as object)).toContain(SEARCH_COMPANION_FIELD);
    const server = new McpServer({ name: 'pin', version: '0' });
    registerObjectTools(server, bridge);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    const client = new Client({ name: 'pin', version: '0' });
    await client.connect(clientSide);
    try {
      const res = (await client.callTool({ name: 'describe_object', arguments: { objectName: CONTACT } })) as {
        isError?: boolean;
        content: Array<{ text: string }>;
      };
      expect(res.isError === true).toBe(false);
      const names = namesOf(JSON.parse(res.content[0]!.text));
      expect(names).not.toContain(SEARCH_COMPANION_FIELD);
      expect(names).toEqual(expect.arrayContaining(KEPT));
      expect(res.content[0]!.text).not.toContain(SEARCH_COMPANION_FIELD);
    } finally {
      await client.close();
    }
  });

  it('the objectstack://objects/{name} resource', async () => {
    const result = await buildObjectSchemaResource(metadataService(), CONTACT);
    const text = result.contents[0]!.text;
    expect(namesOf(JSON.parse(text))).toEqual(expect.arrayContaining(KEPT));
    expect(text).not.toContain(SEARCH_COMPANION_FIELD);
  });
});
