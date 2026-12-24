// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Shape guarantees for PLATFORM_PROVIDED_TOOL_NAMES (issue #3820, ADR-0109).
//
// Unlike platform-object-names, the OWNING packages live in the separate
// `cloud` repository (`service-ai` / `service-ai-studio`), so the "does the
// list match what is actually registered" conformance half of the contract is
// tested THERE — same split as CLOUD_PROVIDED_OBJECT_NAMES. What this repo can
// and does pin: the list's internal invariants, so a bad entry cannot poison
// every consumer silently.

import { describe, it, expect } from 'vitest';
import {
  PLATFORM_TOOLS_BY_PACKAGE,
  PLATFORM_PROVIDED_TOOL_NAMES,
  PLATFORM_TOOL_FAMILY_PREFIXES,
  MCP_DOOR_TOOL_NAMES,
  MCP_FILE_TOOL_NAMES,
  isPlatformProvidedToolName,
} from './platform-tool-names';
import { LIST_DATASETS_TOOL_NAME, QUERY_DATASET_TOOL_NAME } from '../../ai/dataset-tools.zod';
import { GET_RECORD_CONTEXT_TOOL_NAME } from '../../ai/record-context-tools.zod';
import { ToolSchema } from '../../ai/tool.zod';

describe('PLATFORM_PROVIDED_TOOL_NAMES — internal invariants', () => {
  it('every name is snake_case (ToolSchema name grammar)', () => {
    for (const name of PLATFORM_PROVIDED_TOOL_NAMES) {
      expect(name).toMatch(/^[a-z_][a-z0-9_]*$/);
    }
  });

  it('no name collides across owning packages', () => {
    const all = Object.values(PLATFORM_TOOLS_BY_PACKAGE).flat();
    expect(new Set(all).size).toBe(all.length);
  });

  it('no static name sits inside a materialised family namespace', () => {
    // A statically-listed `action_x` would shadow the dynamic family and make
    // the resolution ladder ambiguous — families resolve against the stack's
    // own actions, never this registry.
    for (const name of PLATFORM_PROVIDED_TOOL_NAMES) {
      for (const prefix of PLATFORM_TOOL_FAMILY_PREFIXES) {
        expect(name.startsWith(prefix)).toBe(false);
      }
    }
  });

  it('the membership helper answers from the flattened set', () => {
    expect(isPlatformProvidedToolName('describe_object')).toBe(true);
    expect(isPlatformProvidedToolName('query_records')).toBe(true);
    // The HotCRM audit's fictional reference — the case the registry exists
    // to catch.
    expect(isPlatformProvidedToolName('forecast_revenue')).toBe(false);
    expect(isPlatformProvidedToolName('action_create_case')).toBe(false);
  });

  it('lists the service-ai dataset pair the ask agent registers (cloud#4551)', () => {
    // Cloud `service-ai` registers both for the ask agent. While the registry
    // lacked them, a skill naming either read as a fictional tool and the chat
    // showed the raw tool id as the step name.
    // The spelling is the one ADR-0149 D2 declares for both registrations.
    expect(PLATFORM_TOOLS_BY_PACKAGE['service-ai']).toEqual(
      expect.arrayContaining([LIST_DATASETS_TOOL_NAME, QUERY_DATASET_TOOL_NAME]),
    );
    expect(isPlatformProvidedToolName(LIST_DATASETS_TOOL_NAME)).toBe(true);
    expect(isPlatformProvidedToolName(QUERY_DATASET_TOOL_NAME)).toBe(true);
    // The control: a neighbour spelling nobody registers still misses.
    expect(isPlatformProvidedToolName('query_datasets')).toBe(false);
  });

  it('lists get_record_context in the service-ai group and at the MCP door alike (ADR-0160 D4)', () => {
    // Cloud `service-ai` registers the tool for the in-app assistant from the
    // same definition the MCP door serves, delegating to the same executor.
    // Until the group carried it, a skill kept out of MCP (`mcpPrompt: false`)
    // that named it was reported as served over MCP only.
    expect(PLATFORM_TOOLS_BY_PACKAGE['service-ai']).toContain(GET_RECORD_CONTEXT_TOOL_NAME);
    expect(MCP_DOOR_TOOL_NAMES).toContain(GET_RECORD_CONTEXT_TOOL_NAME);
    // It is one cloud package's registration, not the authoring product's.
    expect(PLATFORM_TOOLS_BY_PACKAGE['service-ai-studio']).not.toContain(GET_RECORD_CONTEXT_TOOL_NAME);
  });

  it('lists the build agent\'s read-only flow-run reader', () => {
    // Cloud `service-ai-studio` registers it; while the registry lacked it, a
    // skill naming it read as a fictional tool.
    expect(PLATFORM_TOOLS_BY_PACKAGE['service-ai-studio']).toContain('list_flow_runs');
    expect(isPlatformProvidedToolName('list_flow_runs')).toBe(true);
    // The control: the singular nobody registers still misses.
    expect(isPlatformProvidedToolName('list_flow_run')).toBe(false);
  });

  it('lists the ask agent\'s read-only approval-inbox and flow-definition readers', () => {
    // Cloud `service-ai-studio` registers both; while the registry lacked them,
    // a skill naming either read as a fictional tool, and the chat step fell
    // back to the English sentence-cased title for want of a label keyed on
    // the registry.
    for (const name of ['list_my_approvals', 'describe_flow']) {
      expect(PLATFORM_TOOLS_BY_PACKAGE['service-ai-studio']).toContain(name);
      expect(isPlatformProvidedToolName(name)).toBe(true);
    }
    // The control: near-miss spellings nobody registers still miss.
    expect(isPlatformProvidedToolName('list_approvals')).toBe(false);
    expect(isPlatformProvidedToolName('describe_flows')).toBe(false);
  });

  it('lists the ask agent\'s read-only look back in the conversation, and reserves its name', () => {
    // Cloud `service-ai` registers it. The name also joins the reserved ones:
    // an authored tool record that takes it is refused at `name`.
    expect(PLATFORM_TOOLS_BY_PACKAGE['service-ai']).toContain('search_conversation');
    expect(isPlatformProvidedToolName('search_conversation')).toBe(true);
    const record = { label: 'Look back', description: 'Finds earlier messages.', parameters: {} };
    const issue = (name: string) =>
      ToolSchema.safeParse({ ...record, name }).error?.issues.find((i) => i.path.join('.') === 'name');
    expect(issue('search_conversation')).toBeDefined();
    // The control: near-miss spellings nobody registers miss, and stay free.
    expect(isPlatformProvidedToolName('search_conversations')).toBe(false);
    expect(issue('search_conversations')).toBeUndefined();
  });

  it('each group is sorted, so diffs stay reviewable', () => {
    for (const [pkg, names] of Object.entries(PLATFORM_TOOLS_BY_PACKAGE)) {
      expect([...names].sort(), pkg).toEqual([...names]);
    }
  });
});

describe('MCP_FILE_TOOL_NAMES — the MCP door\'s file tools, kept apart from the cloud registry', () => {
  // Which names the door registers is pinned in `@objectstack/mcp`
  // (`mcp-file-tools.test.ts`), and that the lint rule resolves them in
  // `@objectstack/lint`. What this file pins is the list's own shape, and the
  // separation that keeps every PLATFORM_TOOLS_BY_PACKAGE group the exact set
  // one cloud package registers.
  it('is snake_case, sorted and duplicate-free', () => {
    for (const name of MCP_FILE_TOOL_NAMES) {
      expect(name).toMatch(/^[a-z_][a-z0-9_]*$/);
    }
    expect([...MCP_FILE_TOOL_NAMES].sort()).toEqual([...MCP_FILE_TOOL_NAMES]);
    expect(new Set(MCP_FILE_TOOL_NAMES).size).toBe(MCP_FILE_TOOL_NAMES.length);
  });

  it('shares no name with the cloud registry and none sits inside a materialised family', () => {
    for (const name of MCP_FILE_TOOL_NAMES) {
      expect(isPlatformProvidedToolName(name), name).toBe(false);
      for (const prefix of PLATFORM_TOOL_FAMILY_PREFIXES) {
        expect(name.startsWith(prefix), name).toBe(false);
      }
    }
  });
});

describe('MCP_DOOR_TOOL_NAMES — every tool the MCP door registers, kept apart from the cloud registry', () => {
  // Which names the door registers is pinned in `@objectstack/mcp`
  // (`mcp-file-tools.test.ts`), and which the lint rule resolves in
  // `@objectstack/lint`. What this file pins is the list's own shape and how
  // it sits beside the cloud registry and the file pair.
  it('is snake_case, sorted and duplicate-free', () => {
    for (const name of MCP_DOOR_TOOL_NAMES) {
      expect(name).toMatch(/^[a-z_][a-z0-9_]*$/);
    }
    expect([...MCP_DOOR_TOOL_NAMES].sort()).toEqual([...MCP_DOOR_TOOL_NAMES]);
    expect(new Set(MCP_DOOR_TOOL_NAMES).size).toBe(MCP_DOOR_TOOL_NAMES.length);
  });

  it('holds the file pair and the dataset pair, and no name inside a materialised family', () => {
    expect(MCP_DOOR_TOOL_NAMES).toEqual(expect.arrayContaining([...MCP_FILE_TOOL_NAMES]));
    expect(MCP_DOOR_TOOL_NAMES).toEqual(expect.arrayContaining([LIST_DATASETS_TOOL_NAME, QUERY_DATASET_TOOL_NAME]));
    for (const name of MCP_DOOR_TOOL_NAMES) {
      for (const prefix of PLATFORM_TOOL_FAMILY_PREFIXES) {
        expect(name.startsWith(prefix), name).toBe(false);
      }
    }
  });

  it('is not folded into the cloud registry: a name the door alone serves is not a cloud name', () => {
    // Some door names are cloud registrations too (a cloud package registers
    // the same name); the rest are the door's alone and stay out of every
    // PLATFORM_TOOLS_BY_PACKAGE group, each the exact set one cloud package
    // registers.
    const shared = MCP_DOOR_TOOL_NAMES.filter((name) => isPlatformProvidedToolName(name));
    expect(shared).toEqual(expect.arrayContaining(['describe_object', 'get_record', 'query_records']));
    for (const doorOnly of ['run_action', 'delete_records', 'read_file']) {
      expect(MCP_DOOR_TOOL_NAMES, doorOnly).toContain(doorOnly);
      expect(isPlatformProvidedToolName(doorOnly), doorOnly).toBe(false);
    }
  });
});
