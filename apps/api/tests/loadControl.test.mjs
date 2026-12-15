import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { asyncRoute, limitConcurrentRequests, positiveIntegerEnv, singleFlightCache } from '../build/helpers/loadControl.js';

function response() {
  return Object.assign(new EventEmitter(), {
    headers: {}, set(key, value) { this.headers[key] = value; return this; },
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; },
  });
}

test('concurrent cache misses share one refresh; failures permit retry', async () => {
  let calls = 0;
  let resolve;
  const cached = singleFlightCache(() => { calls++; return new Promise(r => { resolve = r; }); }, 10000);
  const requests = Array.from({ length: 100 }, () => cached());
  await Promise.resolve();
  assert.equal(calls, 1);
  resolve({ college: ['Berkeley'] });
  const results = await Promise.all(requests);
  assert.ok(results.every(value => value === results[0]));
  assert.equal(await cached(), results[0]);
  assert.equal(calls, 1);
  let attempts = 0;
  const retry = singleFlightCache(async () => { if(++attempts === 1) throw new Error('db down'); return 'ok'; }, 1000);
  await assert.rejects(retry(), /db down/);
  assert.equal(await retry(), 'ok');
});

test('admission rejects excess work and releases each response only once', () => {
  const limit = limitConcurrentRequests(1);
  let admitted = 0;
  const first = response();
  limit({}, first, () => admitted++);
  const blocked = response();
  limit({}, blocked, () => admitted++);
  assert.equal(admitted, 1);
  assert.equal(blocked.code, 503);
  assert.equal(blocked.headers['Retry-After'], '2');
  first.emit('finish');
  first.emit('close');
  const second = response();
  limit({}, second, () => admitted++);
  limit({}, response(), () => admitted++);
  assert.equal(admitted, 2);
  second.emit('close');
  limit({}, response(), () => admitted++);
  assert.equal(admitted, 3);
});

test('async route forwards rejected promises and synchronous exceptions', async () => {
  for(const handler of [async () => { throw new Error('pool timeout'); }, () => { throw new Error('sync'); }]) {
    const error = await new Promise(resolve => asyncRoute(handler)({}, {}, resolve));
    assert.ok(error instanceof Error);
  }
});

test('pool configuration rejects invalid limits', () => {
  const name = 'YALIES_TEST_POOL_LIMIT';
  try {
    assert.equal(positiveIntegerEnv(name, 5), 5);
    for(const value of ['0', '-1', 'NaN', '1.5', '']) {
      process.env[name] = value;
      assert.throws(() => positiveIntegerEnv(name, 5));
    }
  } finally { delete process.env[name]; }
});

test('expired cache refreshes instead of retaining stale data', async () => {
  let calls = 0;
  const cached = singleFlightCache(async () => ++calls, -1);
  assert.equal(await cached(), 1);
  assert.equal(await cached(), 2);
});

test('filter endpoint coalesces bursts and serializes category queries', async () => {
  const { default: PersonModel } = await import('../build/helpers/models/PersonModel.js');
  const { default: FiltersRouter } = await import('../build/helpers/routes/filtersRouter.js');
  const { DEFAULT_FILTER_FIELDS } = await import('yalies-shared');
  const original = PersonModel.findAll;
  let queries = 0;
  let active = 0;
  let peak = 0;
  PersonModel.findAll = async () => {
    queries++;
    active++;
    peak = Math.max(peak, active);
    await new Promise(resolve => setImmediate(resolve));
    active--;
    return [{ get: () => 'value' }];
  };
  try {
    let majorRevision = "0";
    const router = new FiltersRouter(async () => ({ roster: "0", majors: majorRevision }));
    const responses = Array.from({ length: 100 }, response);
    await Promise.all(responses.map(res => router.getFilters({}, res)));
    assert.equal(queries, DEFAULT_FILTER_FIELDS.length);
    assert.equal(peak, 1);
    assert.ok(responses.every(res => res.code === 200 && res.headers["Cache-Control"] === "no-store"));
    majorRevision = "1";
    await Promise.all(responses.map(res => router.getFilters({}, res)));
    assert.equal(queries, DEFAULT_FILTER_FIELDS.length + 1, "only major options are reloaded once");
    assert.equal(peak, 1);
  } finally { PersonModel.findAll = original; }
});
