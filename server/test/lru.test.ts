import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TtlCache } from '../src/lib/lru.js';

const sized = (max: number, maxWeight: number) =>
  new TtlCache<string>(max, 60_000, { maxWeight, weigh: (v) => v.length });

test('evicts the least recently used entries to stay under the weight budget', () => {
  const cache = sized(100, 10);
  cache.set('a', 'xxxx');
  cache.set('b', 'xxxx');
  cache.get('a'); // a is now the most recently used
  cache.set('c', 'xxxx'); // 12 > 10: b goes
  assert.equal(cache.get('b'), undefined);
  assert.equal(cache.get('a'), 'xxxx');
  assert.equal(cache.get('c'), 'xxxx');
  assert.equal(cache.weight, 8);
});

test('still caps the entry count, and keeps the weight in step', () => {
  const cache = sized(2, 1_000);
  cache.set('a', 'x');
  cache.set('b', 'xx');
  cache.set('c', 'xxx');
  assert.equal(cache.size, 2);
  assert.equal(cache.weight, 5);
});

test('replacing, deleting and clearing keep the weight exact', () => {
  const cache = sized(10, 100);
  cache.set('a', 'xxxx');
  cache.set('a', 'xx');
  assert.equal(cache.weight, 2);
  cache.delete('a');
  assert.equal(cache.weight, 0);
  cache.set('b', 'xxx');
  cache.clear();
  assert.equal(cache.weight, 0);
  assert.equal(cache.size, 0);
});

test('a value larger than the whole budget is not cached', async () => {
  const cache = sized(10, 3);
  cache.set('small', 'xx');
  const big = await cache.getOrLoad('big', async () => 'xxxxxx');
  assert.equal(big, 'xxxxxx'); // still returned to the caller
  assert.equal(cache.get('big'), undefined);
  assert.equal(cache.get('small'), 'xx'); // and nothing else was evicted for it
});

test('expired entries release their weight', () => {
  const cache = new TtlCache<string>(10, 60_000, { maxWeight: 100, weigh: (v) => v.length });
  cache.set('a', 'xxxx', -1);
  assert.equal(cache.get('a'), undefined);
  assert.equal(cache.weight, 0);
});
