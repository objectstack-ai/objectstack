// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The hidden password prompt of `os login`, `os register` and `os cloud login`.
 *
 * One copy, because each command once had its own: a repair made to one of them
 * left the other two waiting on a pasted password.
 */

import * as readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';

/**
 * Prompt for a password with masked input (shows * per character).
 *
 * **TTY only** — the caller checks `process.stdin.isTTY` first, and closes any
 * `readline` interface it holds: raw mode cannot coexist with an open one.
 */
export async function promptPassword(promptText: string): Promise<string> {
  return new Promise((resolve) => {
    const chars: string[] = [];
    // Raw mode BEFORE the prompt: until it is on, the terminal itself echoes
    // what is typed or pasted, so a quick answer to the prompt showed the password.
    process.stdin.setRawMode(true);
    process.stdout.write(promptText);
    process.stdin.resume();
    process.stdin.setEncoding('utf8');

    const cleanup = () => {
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdin.removeListener('data', handler);
      process.stdout.write('\n');
    };

    // Pasted text arrives as one chunk, its Enter included, so a chunk is read
    // character by character: as one "character" its Enter was never seen.
    const handler = (chunk: string) => {
      for (const char of chunk) {
        switch (char) {
          case '\u0003': // Ctrl+C
            cleanup();
            process.kill(process.pid, 'SIGINT');
            return;
          case '\r':
          case '\n': // Enter
            cleanup();
            resolve(chars.join(''));
            return;
          case '\u007f': // Backspace
            if (chars.length > 0) {
              chars.pop();
              process.stdout.clearLine(0);
              process.stdout.cursorTo(0);
              process.stdout.write(promptText + '*'.repeat(chars.length));
            }
            break;
          default:
            chars.push(char);
            process.stdout.write('*');
            break;
        }
      }
    };

    process.stdin.on('data', handler);
  });
}

/**
 * {@link promptPassword} on a terminal; on any other input, one plain line.
 *
 * `os login` does not use the second half: it asks both of its questions on one
 * `readline` interface, so that an input that ends early fails with a message.
 */
export async function promptPasswordOrReadLine(promptText: string): Promise<string> {
  if (process.stdin.isTTY) return promptPassword(promptText);
  const rl = readline.createInterface({ input, output });
  const answer = await rl.question(promptText);
  rl.close();
  return answer;
}
