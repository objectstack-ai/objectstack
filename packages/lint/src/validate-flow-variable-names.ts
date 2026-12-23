// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A flow that binds a variable under a name no `{{ }}` hole can read.
 *
 * A variable named `金额` or `a b` saved, published and ran, and every text slot
 * refused to read it: the hole's grammar admits ASCII letters, digits, `_`, `$`
 * and `.` only. The author met the refusal at the text, worded about the hole,
 * and never at the name that caused it.
 *
 * ## One grammar, the hole's
 *
 * The verdict is `isTemplateReadableName` (`@objectstack/formula`), derived from
 * the hole's own reading. ⛔ No name pattern is written here. A name led by a
 * digit (`1a`), dotted (`a.b`) or with a `$` inside is readable, so it is never
 * refused.
 *
 * ## Every place a flow names a variable
 *
 * A declared variable, an `assignment` node's targets, the
 * {@link VARIABLE_NAME_CONFIG_KEYS} of any node, and a `screen` node's
 * `idVariable` and field names, in every region graph. `screen`'s `idVariable`
 * and `script`'s `outputVariable` are trimmed by their executors before they
 * bind, so they are judged trimmed. A blank name binds nothing and is not judged
 * here.
 *
 * ## An authoring rule, not part of the flow's schema
 *
 * `FlowSchema` also parses a stored flow on its way into the engine, and an
 * unreadable name is not a dead one: a CEL expression reads it as `vars["金额"]`,
 * a script function through its `variables`, and a caller by the name it passes.
 * A flow in use may do any of them. So the schema and the engine keep taking the
 * name (such a flow loads, runs and resumes as before), and the doors an author
 * writes through refuse it. For the same reason the metadata protocol's publish
 * gate reports a name the LIVE flow already binds as an advisory
 * (`flow-variable-names-held.ts`, `@objectstack/metadata-protocol`): a flow in
 * use can still be edited.
 */

import { exampleTemplateReadableName, isTemplateReadableName } from '@objectstack/formula';
import { collectFlowGraphs, type FlowNodeParsed } from '@objectstack/spec/automation';
import { assignmentTargets, VARIABLE_NAME_CONFIG_KEYS } from './flow-variable-scope.js';
import { flowDisplayLabel, flowNodeLabel } from './flow-walk.js';
import { recordsOf } from './object-graph.js';
import type { UserTextParams } from './finding-user-text.js';

export const FLOW_VARIABLE_NAME_UNREADABLE = 'flow-variable-name-unreadable';

/** One place a flow names a variable. */
export interface FlowVariableNameSite {
  /** The name the run binds. */
  readonly name: string;
  /** What the name is: `variable`, `outputVariable`, `screen field`, … */
  readonly role: string;
  /** The key path from the flow root, dotted (`nodes.1.config.outputVariable`). */
  readonly field: string;
  /** The node that binds it; absent for a declared variable. */
  readonly nodeId?: string;
  /** That node's label, else its id: the name a user sentence shows. */
  readonly nodeLabel?: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/** Every place `flow` names a variable, at any region depth, blank names left out. */
export function flowVariableNameSites(flow: unknown): FlowVariableNameSite[] {
  if (!isRecord(flow)) return [];
  const sites: FlowVariableNameSite[] = [];
  const add = (name: unknown, role: string, path: readonly (string | number)[], node?: { nodeId: string; nodeLabel: string }): void => {
    if (typeof name !== 'string' || !name.trim()) return;
    sites.push({ name, role, field: path.join('.'), ...node });
  };
  if (Array.isArray(flow.variables)) {
    flow.variables.forEach((variable: unknown, index) => {
      if (isRecord(variable)) add(variable.name, 'variable', ['variables', index, 'name']);
    });
  }
  for (const graph of collectFlowGraphs(flow as { nodes?: readonly FlowNodeParsed[] })) {
    graph.nodes.forEach((node, index) => {
      if (!isRecord(node) || !isRecord(node.config)) return;
      const { config } = node;
      const owner = { nodeId: String(node.id), nodeLabel: flowNodeLabel(node, index) };
      const at = [...graph.path, 'nodes', index, 'config'];
      for (const key of VARIABLE_NAME_CONFIG_KEYS) {
        const value = config[key];
        add(node.type === 'script' && typeof value === 'string' ? value.trim() : value, key, [...at, key], owner);
      }
      if (node.type === 'assignment') {
        for (const target of assignmentTargets(config)) add(target.name, 'assignment target', [...at, ...target.path], owner);
      }
      if (node.type === 'screen') {
        const { idVariable, fields } = config;
        add(typeof idVariable === 'string' ? idVariable.trim() : undefined, 'idVariable', [...at, 'idVariable'], owner);
        if (Array.isArray(fields)) {
          fields.forEach((field: unknown, i) => {
            if (isRecord(field)) add(field.name, 'screen field', [...at, 'fields', i, 'name'], owner);
          });
        }
      }
    });
  }
  return sites;
}

/** The places `flow` binds a variable under a name no `{{ }}` hole reads. */
export function unreadableFlowVariableNameSites(flow: unknown): FlowVariableNameSite[] {
  return flowVariableNameSites(flow).filter(({ name }) => !isTemplateReadableName(name));
}

export interface FlowVariableNameFinding {
  severity: 'error';
  rule: string;
  where: string;
  path: string;
  message: string;
  hint: string;
  /** What the rule's user sentence interpolates (`validate-flow-variable-names.user-text.ts`); see `AuthoringFinding.userTextParams`. */
  userTextParams: UserTextParams;
}

/** Flag every variable name in the stack's flows that a `{{ }}` hole cannot read. */
export function validateFlowVariableNames(stack: Record<string, unknown>): FlowVariableNameFinding[] {
  const findings: FlowVariableNameFinding[] = [];
  if (!stack || typeof stack !== 'object') return findings;
  const flowList: readonly unknown[] = Array.isArray(stack.flows) ? stack.flows : [];
  for (const [index, flow] of recordsOf(stack.flows).entries()) {
    const flowName = typeof flow.name === 'string' ? flow.name : '(unnamed flow)';
    const flowPath = `flows[${Math.max(flowList.indexOf(flow), 0)}]`;
    for (const { name, role, field, nodeId, nodeLabel } of unreadableFlowVariableNameSites(flow)) {
      // A step may write into a value (`cfg.mode`), so its example keeps the dots.
      const example = exampleTemplateReadableName(name, { dotted: nodeId !== undefined });
      findings.push({
        severity: 'error',
        rule: FLOW_VARIABLE_NAME_UNREADABLE,
        where: nodeId === undefined ? `flow '${flowName}'` : `flow '${flowName}' · node '${nodeId}'`,
        path: `${flowPath}.${field}`,
        message:
          `The ${role} name ${JSON.stringify(name)} cannot be read in a text: a \`{{ }}\` hole takes letters A to Z, ` +
          'digits, `_` and `.` only, with no space.',
        hint:
          `Rename it, for example to \`${example}\`, read as \`{{ ${example} }}\`, and ` +
          'update every expression, script and caller that uses the old name.',
        userTextParams: { flow: flowDisplayLabel(flow, index), node: nodeLabel ?? '', name, example },
      });
    }
  }
  return findings;
}
