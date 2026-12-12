'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { join } = require('node:path');
const { ENGINE_VERSION, evaluateDamage } = require('../ws-engine.js');
const { normalize, encode, decode } = require('../ws-request.js');
const { run } = require('../ws-cli.cjs');
const examples = require('../examples/research.json');

const cli = join(__dirname, '../ws-cli.cjs');
const single = { level: 3, clock: 6, deck: 4, deckCX: 1, hits: [1] };
const refresh = { ...single, withRefresh: true, waiting: 10, waitingCX: 0, clockCX: 0 };
const magic = { stock: 2, stockCX: 0 };
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-12,
  actual + ' != ' + expected);
function invoke(input, args = []) {
  return spawnSync(process.execPath, [cli, ...args], { input, encoding: 'utf8' });
}

test('stdin and a single request produce one machine-readable and replayable result', () => {
  const output = invoke(JSON.stringify(single));
  assert.equal(output.status, 0);
  assert.equal(output.stderr, '');
  const report = JSON.parse(output.stdout);
  assert.equal(report.schemaVersion, 1);
  assert.equal(report.engineVersion, ENGINE_VERSION);
  assert.equal(report.cases.length, 1);
  const [row] = report.cases;
  assert.equal(row.shareUrl, 'https://rmsvcft7jvrwh-design.github.io/ws-calculator/#ws-v1=3-6/4-1/1');
  assert.deepEqual(row.input, { ...single, withRefresh: false });
  assert.deepEqual(row.result, { dist: [0, 0, 0, 0.25, 0.75], unknown: 0, kill: 0.75, deckOut: 0 });
  assert.deepEqual(run(row.input), report);
});

test('file input, stable order, custom URL, deltas and lower bounds in all three modes', () => {
  const base = 'http://localhost:8080/sub/index.html?demo=1';
  const output = invoke('', [join(__dirname, '../examples/research.json'), '--base-url', base]);
  assert.equal(output.status, 0);
  const { cases, comparison } = JSON.parse(output.stdout);
  assert.deepEqual(cases.map(x => x.id), examples.map(x => x.id));
  assert.equal(comparison.baselineId, cases[0].id);
  near(cases[0].result.unknown, 0.18200549450549447);
  near(cases[1].result.kill, 0.556879931459763);
  near(cases[2].result.kill, 0.8957170186232142);
  near(cases[2].magic.killDeltaPoints, 33.88370871634512);
  assert.equal(cases[2].magic.partial, false);
  assert.deepEqual(cases[2].magic.before, cases[1].result);
  for (const [i, row] of cases.entries()) {
    assert.ok(row.shareUrl.startsWith(base + '#ws-v1='));
    assert.deepEqual(decode(new URL(row.shareUrl).hash), row.input);
    near(row.result.dist.reduce((a, b) => a + b) + row.result.unknown, 1);
    near(comparison.rows[i].killDeltaPoints, 100 * (row.result.kill - cases[0].result.kill));
    near(comparison.rows[i].unknownDeltaPoints, 100 * (row.result.unknown - cases[0].result.unknown));
    assert.equal(comparison.rows[i].partial, true);
  }
});

test('magic comparison uses weighted results, including uncalculated mass, without random sampling', () => {
  const board = Object.freeze({ ...single, level: 0, clock: 0, hits: [2, 3], magic });
  const [row] = run(board).cases;
  assert.deepEqual(row, run(board).cases[0]);
  assert.deepEqual(row.result, row.magic.after);
  near(row.result.unknown, 5 / 6);
  near(row.result.dist[0], 1 / 6);
  assert.equal(row.magic.partial, true);
  const [other] = run({ ...refresh, magic }).cases;
  near(other.magic.before.kill, 3 / 4);
  near(other.magic.after.kill, 5 / 6);
  near(other.magic.branches[1].p, 1 / 3);
  near(other.magic.cxSweep[1].kill, 2 / 3);
  near(other.magic.stockSweep[4].kill, 7 / 8);
  near(other.magic.killDeltaPoints, 100 / 12);
});

test('deck-out remains separate from Lv.4, unknown is not treated as a loss', () => {
  const [off, on] = run([{ ...single, deck: 1 }, { ...refresh, deck: 1, deckCX: 0, waiting: 0 }]).cases;
  assert.equal(off.result.unknown, 1);
  assert.equal(off.result.kill, 0);
  assert.equal(on.result.unknown, 0);
  assert.equal(on.result.kill, 1);
  assert.equal(on.result.deckOut, 1);
  assert.equal(on.result.dist[3], 1);
  assert.equal(on.result.dist[4], 0);
});

test('v1 URL round trips zero hits, 10 damage, 20 slots, stock CX, and both switches', () => {
  for (const board of [single, refresh]) {
    for (const opt of [{}, { magic: { stock: 0, stockCX: 0 } }, { magic: { stock: 12, stockCX: 1 } }]) {
      const raw = { ...board, ...opt, hits: [0, ...Array(19).fill(10)] };
      const parsed = decode(encode(raw));
      assert.deepEqual(parsed, normalize(raw));
      assert.deepEqual(evaluateDamage(parsed), evaluateDamage(raw));
    }
  }
  const { shareUrl } = run({ id: '非公開の条件名', ...refresh, magic }, 'file:///tmp/index.html').cases[0];
  assert.equal(shareUrl, 'file:///tmp/index.html#ws-v1=3-6/4-1/1/r10-0-0/m2-0');
});

test('invalid URL, impossible allocations, unsafe protocols and partial payloads fail closed', () => {
  for (const hash of ['', '#million-v1=no', '#ws-v2=3-6/4-1/1', '#ws-v1=3-6/4-1/1/r2',
    '#ws-v1=3-6/4-1/1/m1-2', '#ws-v1=3-6/4-1/1/r50-2-0', '#ws-v1=3-6/4-1/1/r1-1-0/m1-8',
    '#ws-v1=3-6/4-1/11', '#ws-v1=3-6/4-1/1<script>', '#ws-v1=3-6/4-1/' + '1,'.repeat(1000) + '1'])
    assert.throws(() => decode(hash));
  for (const base of ['javascript:alert(1)', 'data:text/plain,abc', 'https://user:password@example.net/'])
    assert.throws(() => run(single, base));
  for (const value of [null, true, [], [[]], {}, { ...single, deck: '4' }, { ...single, level: 4 },
    { ...single, hits: [1.5] }, { ...single, hits: Array(21).fill(1) }, { ...single, hits: [] },
    { ...single, hits: [null] }, { ...single, withRefresh: 1 }, { ...single, withRefresh: true },
    { ...single, waiting: 1 }, { ...refresh, clockCX: 7 }, { ...refresh, deck: 0, deckCX: 0 },
    { ...single, magic: { stock: 1 } }, { ...single, magic: { ...magic, cx: 0 } },
    { ...single, magic: null }, { ...single, typo: 0 }, { ...single, id: '' },
    [{ ...single, id: 'A' }, { ...single, id: 'A' }]])
    assert.throws(() => run(value));
});

test('malformed JSON and invalid batch exit nonzero without emitting a partial report', () => {
  for (const input of ['{broken', JSON.stringify([single, { ...single, hits: [12] }])]) {
    const proc = invoke(input, ['-']);
    assert.notEqual(proc.status, 0);
    assert.equal(proc.stdout, '');
    const { error } = JSON.parse(proc.stderr);
    assert.ok(error);
    if (input.startsWith('[')) assert.match(error, /cases\[1\]/);
  }
});
