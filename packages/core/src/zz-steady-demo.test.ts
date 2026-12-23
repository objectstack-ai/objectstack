import { expect, it } from 'vitest';
it('is steady', () => { let n = 0; for (let i = 0; i < 3e7; i++) n += i % 3; expect(n).toBeGreaterThan(0); });
