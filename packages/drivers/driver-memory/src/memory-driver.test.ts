import { describe, it, expect, beforeEach, vi } from 'vitest';
import { InMemoryDriver } from './memory-driver.js';

describe('InMemoryDriver', () => {
  let driver: InMemoryDriver;
  const testTable = 'test_table';

  beforeEach(async () => {
    driver = new InMemoryDriver({ persistence: false });
    await driver.connect();
  });

  describe('Lifecycle', () => {
    it('should connect successfully', async () => {
      expect(driver.checkHealth()).resolves.toBe(true);
    });

    it('should clear data on disconnect', async () => {
      await driver.create(testTable, { id: '1', name: 'test' });
      await driver.disconnect();
      const results = await driver.find(testTable, { fields: ['id'] });
      expect(results).toHaveLength(0);
    });
  });

  describe('Plugin Installation', () => {
      it('should register driver with engine', () => {
          const registerDriverFn = vi.fn();
          const mockEngine = {
              ql: {
                  registerDriver: registerDriverFn
              }
          };
          
          driver.install({ engine: mockEngine });
          expect(registerDriverFn).toHaveBeenCalledWith(driver);
      });
      
       it('should handle missing engine gracefully', () => {
          const mockCtx = {}; // No engine
          // Should not throw
          driver.install(mockCtx);
      });
  });

  describe('CRUD Operations', () => {
    it('should create and find records', async () => {
      const data = { id: '1', name: 'Alice', age: 30 };
      const created = await driver.create(testTable, data);
      expect(created.id).toBe('1');

      const results = await driver.find(testTable, { 
          fields: ['id', 'name', 'age'],
      });
      
      expect(results).toHaveLength(1);
      expect(results[0].id).toBe('1');
      expect(results[0].name).toBe('Alice');
    });

    it('should support updating records by ID', async () => {
      await driver.create(testTable, { id: '1', name: 'Bob', active: true });
      
      const updateResult = await driver.update(
          testTable, 
          '1', 
          { active: false }
      );
      
      // The declared type carries the not-found arm (#13878); a caller reading
      // fields narrows first. The row exists, so the arm is not taken here.
      expect(updateResult).not.toBeNull();
      expect(updateResult!.active).toBe(false);
      
      const results = await driver.find(testTable, { fields: ['active'] });
      expect(results[0].active).toBe(false);
    });

    it('should support deleting records by ID', async () => {
       await driver.create(testTable, { id: '1', name: 'Charlie' });
       await driver.create(testTable, { id: '2', name: 'David' });
       
       const deleteResult = await driver.delete(testTable, '1');
       expect(deleteResult).toBe(true);
       
       const results = await driver.find(testTable, { fields: ['name'] });
       expect(results).toHaveLength(1);
       expect(results[0].name).toBe('David');
    });

    it('should return a copy of created record (immutability)', async () => {
      const created = await driver.create(testTable, { id: '1', name: 'Alice' });
      created.name = 'Modified';
      
      const found = await driver.find(testTable, {});
      expect(found[0].name).toBe('Alice');
    });

    it('should preserve created_at on update', async () => {
      const created = await driver.create(testTable, { id: '1', name: 'Alice' });
      const originalCreatedAt = created.created_at;
      
      const updated = await driver.update(testTable, '1', { name: 'Alice Updated' });
      expect(updated).not.toBeNull();
      expect(updated!.created_at).toBe(originalCreatedAt);
      expect(updated!.name).toBe('Alice Updated');
    });
  });
  
  describe('Query Capability', () => {
      it('should filter results', async () => {
          await driver.create(testTable, { id: '1', role: 'admin' });
          await driver.create(testTable, { id: '2', role: 'user' });
          await driver.create(testTable, { id: '3', role: 'user' });
          
          const results = await driver.find(testTable, {
              fields: ['id'],
              where: { role: 'user' }
          });
          
          expect(results).toHaveLength(2);
      });

      it('should limit results', async () => {
           await driver.create(testTable, { id: '1' });
           await driver.create(testTable, { id: '2' });
           await driver.create(testTable, { id: '3' });
          
          const results = await driver.find(testTable, {
              fields: ['id'],
              limit: 2
          });
          
          expect(results).toHaveLength(2);
      });

      it('should project specific fields', async () => {
        await driver.create(testTable, { id: '1', name: 'Alice', age: 30, role: 'admin' });
        
        const results = await driver.find(testTable, {
          fields: ['name', 'age'],
        });
        
        expect(results).toHaveLength(1);
        expect(results[0].name).toBe('Alice');
        expect(results[0].age).toBe(30);
        expect(results[0].id).toBe('1'); // id always included
        expect(results[0].role).toBeUndefined();
      });
  });

  describe('Initial Data', () => {
    it('should load initial data on connect', async () => {
      const driverWithData = new InMemoryDriver({
        persistence: false,
        initialData: {
          users: [
            { id: '1', name: 'Alice' },
            { id: '2', name: 'Bob' },
          ],
          posts: [
            { id: '1', title: 'Hello World' },
          ],
        },
      });
      await driverWithData.connect();

      const users = await driverWithData.find('users', {});
      expect(users).toHaveLength(2);
      expect(users[0].name).toBe('Alice');

      const posts = await driverWithData.find('posts', {});
      expect(posts).toHaveLength(1);
    });

    it('should generate IDs for initial data without IDs', async () => {
      const driverWithData = new InMemoryDriver({
        persistence: false,
        initialData: {
          items: [{ name: 'Widget' }],
        },
      });
      await driverWithData.connect();

      const items = await driverWithData.find('items', {});
      expect(items).toHaveLength(1);
      expect(items[0].id).toBeDefined();
      expect(typeof items[0].id).toBe('string');
    });
  });

  describe('Strict Mode', () => {
    it('should throw on update of missing record in strict mode', async () => {
      const strictDriver = new InMemoryDriver({ strictMode: true });
      await strictDriver.connect();

      await expect(
        strictDriver.update(testTable, 'non-existent', { name: 'Test' })
      ).rejects.toThrow('Record with ID non-existent not found');
    });

    it('should throw on delete of missing record in strict mode', async () => {
      const strictDriver = new InMemoryDriver({ strictMode: true });
      await strictDriver.connect();

      await expect(
        strictDriver.delete(testTable, 'non-existent')
      ).rejects.toThrow('Record with ID non-existent not found');
    });

    it('should return null on update of missing record in default mode', async () => {
      const result = await driver.update(testTable, 'non-existent', { name: 'Test' });
      expect(result).toBeNull();
    });

    it('should return false on delete of missing record in default mode', async () => {
      const result = await driver.delete(testTable, 'non-existent');
      expect(result).toBe(false);
    });
  });

  describe('Transaction Support', () => {
    it('should begin and commit a transaction', async () => {
      await driver.create(testTable, { id: '1', name: 'Alice' });
      
      const tx = await driver.beginTransaction();
      await driver.create(testTable, { id: '2', name: 'Bob' });
      await driver.commit(tx);

      const results = await driver.find(testTable, {});
      expect(results).toHaveLength(2);
    });

    it('should rollback a transaction', async () => {
      await driver.create(testTable, { id: '1', name: 'Alice' });
      
      const tx = await driver.beginTransaction();
      await driver.create(testTable, { id: '2', name: 'Bob' });
      
      // Verify Bob exists before rollback
      let results = await driver.find(testTable, {});
      expect(results).toHaveLength(2);

      await driver.rollback(tx);

      // After rollback, Bob should be gone
      results = await driver.find(testTable, {});
      expect(results).toHaveLength(1);
      expect(results[0].name).toBe('Alice');
    });

    it('should handle rollback of updates', async () => {
      await driver.create(testTable, { id: '1', name: 'Alice' });
      
      const tx = await driver.beginTransaction();
      await driver.update(testTable, '1', { name: 'Alice Modified' });
      await driver.rollback(tx);

      const results = await driver.find(testTable, {});
      expect(results[0].name).toBe('Alice');
    });

    it('advertises readableIdsLeaf, atomicIncrement and phoneDigitsMatch only — transactions are expressed by the methods (#4634)', () => {
      // `supports.transactions` was one of the 31 inert bits retired in #4634:
      // the engine gates transaction use on `driver.beginTransaction` presence
      // (proven by the rollback test above), never on a boolean.
      // [#33876] The one bit it declares: it evaluates a composed
      // `ReadableIds` leaf in process, so the engine plans a nested-relation
      // condition on a read verb as that leaf here instead of refusing it.
      // [#44246] And `atomicIncrement`: `incrementById` checks and stores in one turn.
      // And `phoneDigitsMatch`: `$icontains` evaluates a `PhoneDigits` comparand.
      expect(driver.supports).toEqual({ readableIdsLeaf: true, atomicIncrement: true, phoneDigitsMatch: true });
    });
  });

  describe('Utility Methods', () => {
    it('should clear all data', async () => {
      await driver.create(testTable, { id: '1', name: 'Alice' });
      await driver.create('other_table', { id: '1', name: 'Bob' });
      
      expect(driver.getSize()).toBe(2);
      
      await driver.clear();
      
      expect(driver.getSize()).toBe(0);
    });

    it('should return correct size', async () => {
      expect(driver.getSize()).toBe(0);
      
      await driver.create(testTable, { id: '1' });
      expect(driver.getSize()).toBe(1);
      
      await driver.create(testTable, { id: '2' });
      expect(driver.getSize()).toBe(2);
      
      await driver.create('other', { id: '1' });
      expect(driver.getSize()).toBe(3);
    });

    it('should return distinct values for a field', async () => {
      await driver.create(testTable, { id: '1', role: 'admin' });
      await driver.create(testTable, { id: '2', role: 'user' });
      await driver.create(testTable, { id: '3', role: 'user' });
      await driver.create(testTable, { id: '4', role: 'moderator' });

      const roles = await driver.distinct(testTable, 'role');
      expect(roles).toHaveLength(3);
      expect(roles).toContain('admin');
      expect(roles).toContain('user');
      expect(roles).toContain('moderator');
    });

    it('should return distinct values with filter', async () => {
      await driver.create(testTable, { id: '1', role: 'admin', active: true });
      await driver.create(testTable, { id: '2', role: 'user', active: false });
      await driver.create(testTable, { id: '3', role: 'user', active: true });

      const roles = await driver.distinct(testTable, 'role', {
        where: { active: true },
      });
      expect(roles).toHaveLength(2);
      expect(roles).toContain('admin');
      expect(roles).toContain('user');
    });
  });

  describe('Schema Management', () => {
    it('should create table on syncSchema', async () => {
      await driver.syncSchema('new_table', {});
      const results = await driver.find('new_table', {});
      expect(results).toHaveLength(0);
    });

    it('should drop table', async () => {
      await driver.create(testTable, { id: '1', name: 'test' });
      await driver.dropTable(testTable);
      const results = await driver.find(testTable, {});
      expect(results).toHaveLength(0);
    });
  });

  describe('Bulk Operations', () => {
    it('should bulk create records', async () => {
      const records = [
        { name: 'Alice' },
        { name: 'Bob' },
        { name: 'Charlie' },
      ];
      const results = await driver.bulkCreate(testTable, records);
      expect(results).toHaveLength(3);
      expect(results[0].name).toBe('Alice');
      expect(results[1].name).toBe('Bob');
    });

    it('should count records', async () => {
      await driver.create(testTable, { id: '1', role: 'admin' });
      await driver.create(testTable, { id: '2', role: 'user' });
      await driver.create(testTable, { id: '3', role: 'user' });

      const total = await driver.count(testTable);
      expect(total).toBe(3);

      const userCount = await driver.count(testTable, {
        where: { role: 'user' },
      });
      expect(userCount).toBe(2);
    });
  });

  describe('ID Generation', () => {
    it('should generate unique counter-based IDs', async () => {
      const r1 = await driver.create(testTable, { name: 'A' });
      const r2 = await driver.create(testTable, { name: 'B' });
      
      expect(r1.id).toBeDefined();
      expect(r2.id).toBeDefined();
      expect(r1.id).not.toBe(r2.id);
      // Counter-based IDs include the table name
      expect(r1.id).toContain(testTable);
    });
  });

  describe('Version', () => {
    it('should report version 1.0.0', () => {
      expect(driver.version).toBe('1.0.0');
    });
  });

  describe('Mingo Aggregation Pipeline', () => {
    beforeEach(async () => {
      // Seed order data for aggregation tests
      await driver.create('orders', { id: '1', customer: 'alice', amount: 100, status: 'completed' });
      await driver.create('orders', { id: '2', customer: 'bob',   amount: 200, status: 'completed' });
      await driver.create('orders', { id: '3', customer: 'alice', amount: 150, status: 'pending' });
      await driver.create('orders', { id: '4', customer: 'bob',   amount: 300, status: 'completed' });
      await driver.create('orders', { id: '5', customer: 'charlie', amount: 50, status: 'cancelled' });
    });

    it('should $group and $sum', async () => {
      const results = await driver.aggregate('orders', [
        { $match: { status: 'completed' } },
        { $group: { _id: '$customer', totalAmount: { $sum: '$amount' } } },
        { $sort: { _id: 1 } },
      ]);

      expect(results).toHaveLength(2);
      expect(results[0]._id).toBe('alice');
      expect(results[0].totalAmount).toBe(100);
      expect(results[1]._id).toBe('bob');
      expect(results[1].totalAmount).toBe(500);
    });

    it('should $group with $avg', async () => {
      const results = await driver.aggregate('orders', [
        { $group: { _id: null, avgAmount: { $avg: '$amount' } } },
      ]);

      expect(results).toHaveLength(1);
      expect(results[0].avgAmount).toBe(160); // (100+200+150+300+50)/5
    });

    it('should $group with $min and $max', async () => {
      const results = await driver.aggregate('orders', [
        { $group: { _id: null, minAmount: { $min: '$amount' }, maxAmount: { $max: '$amount' } } },
      ]);

      expect(results).toHaveLength(1);
      expect(results[0].minAmount).toBe(50);
      expect(results[0].maxAmount).toBe(300);
    });

    it('should $group with $count', async () => {
      const results = await driver.aggregate('orders', [
        { $match: { status: 'completed' } },
        { $count: 'completedCount' },
      ]);

      expect(results).toHaveLength(1);
      expect(results[0].completedCount).toBe(3);
    });

    it('should $sort pipeline stage', async () => {
      const results = await driver.aggregate('orders', [
        { $sort: { amount: -1 } },
        { $limit: 3 },
      ]);

      expect(results).toHaveLength(3);
      expect(results[0].amount).toBe(300);
      expect(results[1].amount).toBe(200);
      expect(results[2].amount).toBe(150);
    });

    it('should $project pipeline stage', async () => {
      const results = await driver.aggregate('orders', [
        { $match: { customer: 'alice' } },
        { $project: { customer: 1, amount: 1, _id: 0 } },
        { $sort: { amount: 1 } },
      ]);

      expect(results).toHaveLength(2);
      expect(results[0]).toEqual({ customer: 'alice', amount: 100 });
      expect(results[1]).toEqual({ customer: 'alice', amount: 150 });
    });

    it('should $group with $push (collect values)', async () => {
      const results = await driver.aggregate('orders', [
        { $match: { status: 'completed' } },
        { $group: { _id: '$customer', amounts: { $push: '$amount' } } },
        { $sort: { _id: 1 } },
      ]);

      expect(results).toHaveLength(2);
      expect(results[0]._id).toBe('alice');
      expect(results[0].amounts).toEqual([100]);
      expect(results[1]._id).toBe('bob');
      expect(results[1].amounts).toEqual([200, 300]);
    });
  });

  describe('Mingo Query Operators', () => {
    beforeEach(async () => {
      await driver.create(testTable, { id: '1', name: 'Alice', age: 30, score: 85 });
      await driver.create(testTable, { id: '2', name: 'Bob', age: 25, score: 92 });
      await driver.create(testTable, { id: '3', name: 'Charlie', age: 35, score: 78 });
      await driver.create(testTable, { id: '4', name: 'Diana', age: 28, score: 95 });
    });

    it('should filter with $gt operator', async () => {
      const results = await driver.find(testTable, {
        where: { age: { $gt: 28 } },
      });
      expect(results).toHaveLength(2);
      expect(results.map((r: any) => r.name).sort()).toEqual(['Alice', 'Charlie']);
    });

    it('should filter with $in operator', async () => {
      const results = await driver.find(testTable, {
        where: { name: { $in: ['Alice', 'Diana'] } },
      });
      expect(results).toHaveLength(2);
    });

    it('should filter with $and operator', async () => {
      const results = await driver.find(testTable, {
        where: { $and: [{ age: { $gte: 28 } }, { score: { $gt: 80 } }] },
      });
      expect(results).toHaveLength(2);
      expect(results.map((r: any) => r.name).sort()).toEqual(['Alice', 'Diana']);
    });

    it('should filter with $or operator', async () => {
      const results = await driver.find(testTable, {
        where: { $or: [{ age: { $lt: 26 } }, { score: { $gte: 95 } }] },
      });
      expect(results).toHaveLength(2);
      expect(results.map((r: any) => r.name).sort()).toEqual(['Bob', 'Diana']);
    });

    // [#5702] REPLACED WHOLESALE, not re-spelled. This case used to read
    // `should filter with $regex operator` and asserted that
    // `{ name: { $regex: /^[AB]/ } }` returned Alice and Bob — i.e. it pinned
    // the real `RegExp` evaluation that made this driver the only backend in
    // the repo answering `$regex` as a pattern while every SQL backend answered
    // it as a literal substring. That divergence is what #4706 retired the
    // operator over, so the limb is gone and its fixture cannot be re-spelled
    // into the new world: there is no `$regex` answer left to assert.
    //
    // What replaces it pins the retirement instead — and pins `code`/`status`,
    // not merely that something threw, because a bare `toThrow()` here would
    // stay green against any error at all, including the uncoded engine errors
    // #5324 spent a whole issue routing back into the ADR-0112 envelope.
    it('refuses the retired $regex operator, in the ADR-0112 envelope', async () => {
      const err = await driver
        .find(testTable, { where: { name: { $regex: '^[AB]' } } })
        .then(() => null, (e: any) => e);
      expect(err).toBeInstanceOf(Error);
      expect(err.code).toBe('INVALID_FILTER');
      expect(err.status).toBe(400);
      expect(err.message).toContain('$regex');
      // The prescription, not just the verdict: an author who wrote `$regex`
      // needs the name of what replaces it.
      expect(err.message).toContain('$icontains');
    });

    it('should count with complex filter', async () => {
      const count = await driver.count(testTable, {
        where: { age: { $gte: 30 } },
      });
      expect(count).toBe(2);
    });
  });

  describe('Aggregation Edge Cases', () => {
    it('should aggregate empty collection', async () => {
      const results = await driver.aggregate('empty_table', [
        { $group: { _id: null, total: { $sum: '$amount' } } },
      ]);
      expect(results).toHaveLength(0);
    });

    it('should handle pipeline with only $match', async () => {
      await driver.create(testTable, { id: '1', status: 'active' });
      await driver.create(testTable, { id: '2', status: 'inactive' });

      const results = await driver.aggregate(testTable, [
        { $match: { status: 'active' } },
      ]);
      expect(results).toHaveLength(1);
      expect(results[0].status).toBe('active');
    });
  });

  describe('AST Filter Conversion', () => {
    beforeEach(async () => {
      await driver.create(testTable, { id: '1', name: 'Alice', age: 30 });
      await driver.create(testTable, { id: '2', name: 'Bob', age: 25 });
      await driver.create(testTable, { id: '3', name: 'Charlie', age: 35 });
    });

    it('should handle AST comparison node filter', async () => {
      const results = await driver.find(testTable, {
        where: { type: 'comparison', field: 'age', operator: '>', value: 28 },
      });
      expect(results).toHaveLength(2);
    });

    it('should handle AST logical node filter', async () => {
      const results = await driver.find(testTable, {
        where: {
          type: 'logical',
          operator: 'or',
          conditions: [
            { type: 'comparison', field: 'name', operator: '=', value: 'Alice' },
            { type: 'comparison', field: 'name', operator: '=', value: 'Charlie' },
          ],
        },
      });
      expect(results).toHaveLength(2);
    });

    it('should handle empty where clause', async () => {
      const results = await driver.find(testTable, {
      });
      expect(results).toHaveLength(3);
    });
  });

  describe('FilterCondition Object Format (from parseFilterAST)', () => {
    beforeEach(async () => {
      await driver.create(testTable, { id: '1', name: 'Alice Johnson', age: 30, email: 'alice@example.com', bio: null });
      await driver.create(testTable, { id: '2', name: 'Bob Smith', age: 25, email: 'bob@test.com', bio: 'Developer' });
      await driver.create(testTable, { id: '3', name: 'Charlie Brown', age: 35, email: 'charlie@example.com', bio: '' });
      await driver.create(testTable, { id: '4', name: 'Evan Davis', age: 28, email: 'evan@test.com', bio: 'Designer' });
    });

    it('should filter with $contains operator', async () => {
      const results = await driver.find(testTable, {
        where: { name: { $contains: 'Evan' } },
      });
      expect(results).toHaveLength(1);
      expect(results[0].name).toBe('Evan Davis');
    });

    // [#6682] Flipped, not deleted. This row pinned the fold; #4706 Q2 = A rules
    // the `$contains` family case-SENSITIVE on every backend, so the same input
    // now selects nothing — and the case-insensitive answer it used to assert
    // has a spelling of its own, `$icontains`, pinned beside it so the pair
    // still covers both behaviours rather than losing one.
    it('should filter with $contains case-SENSITIVELY', async () => {
      const results = await driver.find(testTable, {
        where: { name: { $contains: 'alice' } },
      });
      expect(results).toHaveLength(0);

      const exact = await driver.find(testTable, {
        where: { name: { $contains: 'Alice' } },
      });
      expect(exact).toHaveLength(1);
      expect(exact[0].name).toBe('Alice Johnson');
    });

    it('should filter case-insensitively with $icontains, the operator that spells it', async () => {
      const results = await driver.find(testTable, {
        where: { name: { $icontains: 'alice' } },
      });
      expect(results).toHaveLength(1);
      expect(results[0].name).toBe('Alice Johnson');
    });

    it('should filter with $notContains operator', async () => {
      const results = await driver.find(testTable, {
        where: { email: { $notContains: 'example' } },
      });
      expect(results).toHaveLength(2);
      expect(results.map((r: any) => r.name).sort()).toEqual(['Bob Smith', 'Evan Davis']);
    });

    it('should filter with $startsWith operator', async () => {
      const results = await driver.find(testTable, {
        where: { name: { $startsWith: 'Ch' } },
      });
      expect(results).toHaveLength(1);
      expect(results[0].name).toBe('Charlie Brown');
    });

    it('should filter with $endsWith operator', async () => {
      const results = await driver.find(testTable, {
        where: { email: { $endsWith: '.com' } },
      });
      expect(results).toHaveLength(4);
    });

    it('should filter with $between operator', async () => {
      const results = await driver.find(testTable, {
        where: { age: { $between: [26, 32] } },
      });
      expect(results).toHaveLength(2);
      expect(results.map((r: any) => r.name).sort()).toEqual(['Alice Johnson', 'Evan Davis']);
    });

    it('should filter with $null: true', async () => {
      const results = await driver.find(testTable, {
        where: { bio: { $null: true } },
      });
      expect(results).toHaveLength(1);
      expect(results[0].name).toBe('Alice Johnson');
    });

    it('should filter with $null: false', async () => {
      const results = await driver.find(testTable, {
        where: { bio: { $null: false } },
      });
      expect(results).toHaveLength(3);
    });

    // [#6682] The subject here is COMBINATION — a `$contains` under `$and` — so
    // the comparand moved rather than the expectation: `'a'` matched
    // `Alice Johnson` only through the fold this card removed (that name carries
    // no lower-case `a`). `'o'` is case-exact for both surviving rows, and it
    // also makes the conjunction do visible work: on its own it selects
    // `Bob Smith` too, whom the age bound excludes.
    it('should handle $contains inside $and', async () => {
      const results = await driver.find(testTable, {
        where: { $and: [{ name: { $contains: 'o' } }, { age: { $gte: 30 } }] },
      });
      expect(results).toHaveLength(2);
      expect(results.map((r: any) => r.name).sort()).toEqual(['Alice Johnson', 'Charlie Brown']);
    });

    it('should handle $startsWith inside $or', async () => {
      const results = await driver.find(testTable, {
        where: { $or: [{ name: { $startsWith: 'Al' } }, { name: { $startsWith: 'Ev' } }] },
      });
      expect(results).toHaveLength(2);
      expect(results.map((r: any) => r.name).sort()).toEqual(['Alice Johnson', 'Evan Davis']);
    });

    it('should handle AST-converted notcontains via convertConditionToMongo', async () => {
      const results = await driver.find(testTable, {
        where: { type: 'comparison', field: 'name', operator: 'notcontains', value: 'Bob' },
      });
      expect(results).toHaveLength(3);
    });

    it('should handle combined $startsWith + $endsWith on same field', async () => {
      const results = await driver.find(testTable, {
        where: { name: { $startsWith: 'A', $endsWith: 'son' } },
      });
      expect(results).toHaveLength(1);
      expect(results[0].name).toBe('Alice Johnson');
    });

    it('should filter with $null: true on missing fields', async () => {
      // bio is null for Alice Johnson — should match
      // Records without bio field at all should also match $null: true
      await driver.create(testTable, { id: '5', name: 'Frank', age: 40, email: 'frank@test.com' });
      const results = await driver.find(testTable, {
        where: { bio: { $null: true } },
      });
      // Alice (bio: null), Frank (bio: missing)
      expect(results.length).toBeGreaterThanOrEqual(2);
      expect(results.map((r: any) => r.name)).toContain('Alice Johnson');
      expect(results.map((r: any) => r.name)).toContain('Frank');
    });
  });

  describe('Read isolation (no live references into the backing table)', () => {
    // Callers (notably the ObjectQL engine's read-time mutations — secret-field
    // masking, expand, afterFind hooks) mutate returned rows in place. find /
    // findOne must therefore hand back COPIES, never live references into the
    // stored table — otherwise a read would corrupt the persisted record (e.g.
    // overwrite a `secret:` ref with the read mask, permanently losing the
    // secret). `create()` already honors this; these guard find / findOne.
    beforeEach(async () => {
      await driver.create(testTable, { id: '1', name: 'original', secret_ref: 'secret:abc123' });
    });

    it('find() returns copies — mutating a result does not change the store', async () => {
      const first = await driver.find(testTable, { where: { id: '1' } });
      (first[0] as any).secret_ref = '••••••••'; // simulate engine masking the row in place

      const second = await driver.find(testTable, { where: { id: '1' } });
      expect((second[0] as any).secret_ref).toBe('secret:abc123'); // store intact
      expect(second[0]).not.toBe(first[0]); // distinct object identity
    });

    it('findOne() returns a copy — mutating it does not change the store', async () => {
      const first = await driver.findOne(testTable, { where: { id: '1' } });
      (first as any).secret_ref = '••••••••';

      const second = await driver.findOne(testTable, { where: { id: '1' } });
      expect((second as any).secret_ref).toBe('secret:abc123');
      expect(second).not.toBe(first);
    });
  });

  describe('aggregate() — QueryAST shape (analytics fallback path)', () => {
    let driver: InMemoryDriver;
    const tbl = 'expenses';

    beforeEach(async () => {
      driver = new InMemoryDriver({});
      await driver.connect();
      await driver.create(tbl, { id: '1', category: 'travel', amount: 100 });
      await driver.create(tbl, { id: '2', category: 'travel', amount: 50 });
      await driver.create(tbl, { id: '3', category: 'meals', amount: 30 });
    });

    it('accepts the engine AST ({groupBy, aggregations}) and returns grouped sums', async () => {
      const rows = await driver.aggregate(tbl, {
        groupBy: ['category'],
        aggregations: [{ function: 'sum', field: 'amount', alias: 'amount' }],
      });
      const byCat = Object.fromEntries(rows.map((r: any) => [r.category, r.amount]));
      expect(byCat).toEqual({ travel: 150, meals: 30 });
    });

    it('AST with no groupBy returns a single total row; where filters first', async () => {
      const rows = await driver.aggregate(tbl, {
        where: { category: 'travel' },
        aggregations: [{ function: 'sum', field: 'amount', alias: 'total' }, { function: 'count', field: '*', alias: 'count' }],
      });
      expect(rows).toEqual([{ total: 150, count: 2 }]);
    });

    it('still accepts a real MongoDB pipeline array (Mingo passthrough)', async () => {
      const rows = await driver.aggregate(tbl, [
        { $match: { category: 'travel' } },
        { $group: { _id: null, total: { $sum: '$amount' } } },
      ]);
      expect((rows[0] as any).total).toBe(150);
    });
  });

  // The observation behind fresh-datastore attestation (#3438, ADR-0104):
  // a store where this process created every table and found none had no
  // history, so it can hold no legacy value.
  describe('getSchemaSyncStats', () => {
    it('starts at zero — a driver that synced nothing vouches for nothing', () => {
      expect(driver.getSchemaSyncStats()).toEqual({ created: 0, existing: 0 });
    });

    it('counts each table it creates', async () => {
      await driver.syncSchema('alpha', { fields: {} });
      await driver.syncSchema('beta', { fields: {} });

      expect(driver.getSchemaSyncStats()).toEqual({ created: 2, existing: 0 });
    });

    it('counts a table that already held rows as pre-existing', async () => {
      // What a persistence adapter's restore looks like: rows land before any
      // schema is declared, so the store did not start empty here.
      await driver.create('restored', { id: '1' });

      await driver.syncSchema('restored', { fields: {} });

      expect(driver.getSchemaSyncStats()).toEqual({ created: 0, existing: 1 });
    });

    /**
     * Boot syncs the schema more than once, and objects registered later sync
     * on demand — so a table we created ourselves comes back around. Counting
     * that as pre-existing would make every store look like it had history and
     * silently kill attestation everywhere.
     */
    it('ignores a re-sync of a table it created this boot', async () => {
      await driver.syncSchema('alpha', { fields: {} });
      await driver.syncSchema('alpha', { fields: {} });
      await driver.syncSchema('alpha', { fields: {} });

      expect(driver.getSchemaSyncStats()).toEqual({ created: 1, existing: 0 });
    });

    it('counts each pre-existing table once, however often it is synced', async () => {
      await driver.create('restored', { id: '1' });

      await driver.syncSchema('restored', { fields: {} });
      await driver.syncSchema('restored', { fields: {} });

      expect(driver.getSchemaSyncStats()).toEqual({ created: 0, existing: 1 });
    });
  });

});

/**
 * A read on an object no schema sync has declared yet answers from an empty
 * table and leaves the store as it found it. A boot guard probes the ledger
 * before the schema sync runs; had that read allocated the table, the sync
 * would count it as found rather than created, and a store born empty this
 * boot would report history it does not have.
 */
describe('InMemoryDriver reads on an unsynced object', () => {
  let driver: InMemoryDriver;
  const ledger = 'sys_migration';

  beforeEach(async () => {
    driver = new InMemoryDriver({ persistence: false });
    await driver.connect();
  });

  it('answers each read verb from an empty table', async () => {
    expect(await driver.find(ledger, { where: { id: 'x' } })).toEqual([]);
    expect(await driver.findOne(ledger, { where: { id: 'x' } })).toBeNull();
    expect(await driver.count(ledger, { where: { id: 'x' } })).toBe(0);
    expect(await driver.aggregate(ledger, { aggregations: [{ function: 'count', field: '*', alias: 'n' }] } as never)).toEqual([{ n: 0 }]);
    expect(await driver.aggregate(ledger, [{ $match: { id: 'x' } }])).toEqual([]);
    expect(await driver.distinct(ledger, 'id')).toEqual([]);
  });

  it('a read before the sync leaves the table one the sync creates, never one it found', async () => {
    await driver.findOne(ledger, { where: { id: 'x' } });
    await driver.find('sys_metadata', {});
    await driver.count(ledger, { where: { id: 'x' } });
    await driver.aggregate('sys_metadata', { aggregations: [{ function: 'count', field: '*', alias: 'n' }] } as never);
    await driver.aggregate(ledger, [{ $match: { id: 'x' } }]);
    await driver.distinct(ledger, 'id');

    await driver.syncSchema(ledger, { fields: {} });
    await driver.syncSchema('sys_metadata', { fields: {} });

    expect(driver.getSchemaSyncStats()).toEqual({ created: 2, existing: 0 });
  });

  // Control: the fix is to reads only. A write still makes the table, so a
  // store that held rows before the sync is still reported as found.
  it('a write before the sync still makes the table, which the sync then counts as found', async () => {
    await driver.findOne(ledger, { where: { id: 'x' } });
    await driver.create(ledger, { id: 'earlier' });

    await driver.syncSchema(ledger, { fields: {} });

    expect(driver.getSchemaSyncStats()).toEqual({ created: 0, existing: 1 });
    expect(await driver.findOne(ledger, { where: { id: 'earlier' } })).toMatchObject({ id: 'earlier' });
  });

  // Control: after the sync the read path serves the live table, not a copy
  // taken when the object was first read.
  it('a read after the sync sees the rows written since', async () => {
    expect(await driver.count(ledger)).toBe(0);
    await driver.syncSchema(ledger, { fields: {} });
    await driver.create(ledger, { id: 'one' });
    await driver.create(ledger, { id: 'two' });

    expect((await driver.find(ledger, {})).map((r) => r.id)).toEqual(['one', 'two']);
    expect(await driver.count(ledger)).toBe(2);
    expect(await driver.distinct(ledger, 'id')).toEqual(['one', 'two']);
    expect(driver.getSchemaSyncStats()).toEqual({ created: 1, existing: 0 });
  });
});
