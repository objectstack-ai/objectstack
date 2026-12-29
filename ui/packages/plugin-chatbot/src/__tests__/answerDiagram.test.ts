/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { describe, expect, it } from "vitest";
import {
  diagramFileName,
  diagramTitle,
  isFlowchart,
  orientFlowchart,
} from "../chat/answerDiagram";

describe("orientFlowchart — direction follows the answer column", () => {
  it("draws a top-down flowchart left-to-right when the column is wide", () => {
    expect(orientFlowchart('flowchart TD\n  A["a"] --> B["b"]', true)).toBe(
      'flowchart LR\n  A["a"] --> B["b"]'
    );
  });

  it("draws a left-to-right flowchart top-down when the column is narrow", () => {
    expect(orientFlowchart("graph LR\n  A --> B", false)).toBe("graph TD\n  A --> B");
  });

  it("keeps front matter and comments before the header", () => {
    const source = "---\ntitle: x\n---\n%% note\nflowchart TB\n  A --> B";
    expect(orientFlowchart(source, true)).toBe(
      "---\ntitle: x\n---\n%% note\nflowchart LR\n  A --> B"
    );
  });

  it("leaves other diagrams, and a flowchart with no direction, unchanged", () => {
    const sequence = "sequenceDiagram\n  A->>B: hi";
    expect(orientFlowchart(sequence, true)).toBe(sequence);
    expect(orientFlowchart("flowchart\n  A --> B", true)).toBe("flowchart\n  A --> B");
  });

  it("does not touch a node whose label mentions a direction word", () => {
    const source = 'flowchart TD\n  A["graph LR"] --> B';
    expect(orientFlowchart(source, true)).toBe('flowchart LR\n  A["graph LR"] --> B');
  });
});

describe("diagramTitle — accTitle first, then front-matter title", () => {
  it("reads accTitle", () => {
    expect(diagramTitle("flowchart TD\n  accTitle: 出差报销流程\n  A --> B")).toBe(
      "出差报销流程"
    );
  });

  it("reads a front-matter title, unquoted", () => {
    expect(diagramTitle('---\ntitle: "Leave request"\n---\nflowchart TD\n  A --> B')).toBe(
      "Leave request"
    );
  });

  it("is null when the source names no title", () => {
    expect(diagramTitle("flowchart TD\n  A --> B")).toBeNull();
  });
});

describe("diagramFileName — short and safe", () => {
  const now = new Date(2026, 11, 1, 15, 30);

  it("uses the title", () => {
    expect(diagramFileName("出差报销流程", "流程图", now)).toBe("出差报销流程.png");
  });

  it("strips characters a file system refuses and caps the length", () => {
    expect(diagramFileName('a/b:c*"d"', "diagram", now)).toBe("a b c d.png");
    expect(diagramFileName("a\tb\u0001c", "diagram", now)).toBe("a b c.png");
    expect(diagramFileName("x".repeat(60), "diagram", now)).toBe(`${"x".repeat(24)}.png`);
  });

  it("falls back to the word and the time when there is no title", () => {
    expect(diagramFileName(null, "流程图", now)).toBe("流程图-20261201-1530.png");
    expect(diagramFileName("  ", "diagram", now)).toBe("diagram-20261201-1530.png");
  });
});

describe("isFlowchart — only a flowchart offers the direction control", () => {
  it("is true for a flowchart or graph with a direction", () => {
    expect(isFlowchart("flowchart TD\n  A --> B")).toBe(true);
    expect(isFlowchart("%% c\ngraph LR\n  A --> B")).toBe(true);
  });

  it("is false for other diagrams and a flowchart with no direction", () => {
    expect(isFlowchart("sequenceDiagram\n  A->>B: hi")).toBe(false);
    expect(isFlowchart("flowchart\n  A --> B")).toBe(false);
  });
});
