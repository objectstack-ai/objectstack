/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The code surface's highlighter (objectstack#40010), loaded only through
 * `CodeSurface`'s `import()`: `lowlight` and the nine `highlight.js` grammars
 * below never reach the console's first load. `apps/console/vite.config.ts`
 * puts this directory and those packages in the `fields-code-highlight` chunk,
 * and `scripts/check-eager-closure-budget.mjs` errors if that chunk turns eager.
 *
 * The output is React nodes built from lowlight's hast tree, with
 * highlight.js's `hljs-*` class names; `CodeSurface` colours them.
 */
import React from 'react';
import { createLowlight } from 'lowlight';
import bash from 'highlight.js/lib/languages/bash';
import css from 'highlight.js/lib/languages/css';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import python from 'highlight.js/lib/languages/python';
import sql from 'highlight.js/lib/languages/sql';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';

const lowlight = createLowlight({ bash, css, javascript, json, python, sql, typescript, xml, yaml });

/** The hast nodes lowlight emits: a root, elements with classes, and text. */
interface HastText { type: 'text'; value: string }
interface HastElement {
  type: 'element';
  tagName: string;
  properties?: { className?: string[] | string };
  children: HastNode[];
}
type HastNode = HastText | HastElement | { type: string; children?: HastNode[] };

function toReact(node: HastNode, key: number): React.ReactNode {
  if (node.type === 'text') return (node as HastText).value;
  if (node.type !== 'element') return null;
  const el = node as HastElement;
  const cls = el.properties?.className;
  return React.createElement(
    'span',
    { key, className: Array.isArray(cls) ? cls.join(' ') : cls },
    el.children.map(toReact),
  );
}

/**
 * The code as coloured spans, or `null` when the language is not one of the
 * nine registered (aliases count: `js`, `ts`, `py`, `html`, `yml`, `sh`, …),
 * in which case the surface shows plain text.
 */
export function highlightCode(code: string, language: string | undefined): React.ReactNode[] | null {
  const name = language?.trim().toLowerCase();
  if (!name || !lowlight.registered(name)) return null;
  const tree = lowlight.highlight(name, code);
  return tree.children.map((child, i) => toReact(child as HastNode, i));
}
