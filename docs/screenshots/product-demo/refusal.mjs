// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** A stop with a named reason. `code` is the process exit code (listed in README.md). */
export class Refusal extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}
