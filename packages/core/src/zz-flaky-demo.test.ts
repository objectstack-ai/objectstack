import { spawn } from 'node:child_process';
import { expect, it } from 'vitest';
it('assumes a child process is done after a fixed wait', async () => {
  const child = spawn(process.execPath, ['-e', '0']);
  await new Promise((r) => setTimeout(r, 75));
  expect(child.exitCode).toBe(0);
});
