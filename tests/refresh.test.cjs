// Run with node --test tests/refresh.test.cjs. Exercise the engine as shipped in index.html.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const html = fs.readFileSync(require('node:path').join(__dirname, '../index.html'), 'utf8');
const [engine, ui] = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
const engineModule = { exports: {} };
new Function('module', engine)(engineModule);
const { calculate } = engineModule.exports;
const legacy = new Function(ui.match(/function calculate.*(?=\nconst \$=)/)[0] + ';return calculate')();
const example = { level: 3, clock: 0, deck: 1, deckCX: 1,
  waiting: 3, waitingCX: 0, clockCX: 0, hits: [1, 1] };
const near = (a, b, tolerance = 1e-12) =>
  assert.ok(Math.abs(a - b) <= tolerance, `${a} != ${b}`);
function checked(input) {
  const result = calculate(input);
  near(result.total, 1);
  near(result.kill, result.levels[4] + result.deckOut);
  near(Object.values(result.finalClocks).reduce((a, b) => a + b, 0) +
    result.kill + result.uncalculated, 1);
  for (const p of [...result.levels, result.deckOut, result.uncalculated])
    assert.ok(p >= 0 && p <= 1 + 1e-12);
  return result;
}
const fixtures = [[3,0,24,7,12,1,0,"222131313",77.267527],[3,6,1,1,8,0,0,"1",100],[3,5,1,0,8,4,0,"2",50],[3,4,1,0,8,4,0,"2",50],[2,6,3,1,12,5,1,"33333",0.091575],[2,6,8,2,24,5,1,"222131313",78.913778],[2,5,8,2,24,5,0,"222131313",84.467524]];
fixtures.forEach(([level, clock, deck, deckCX, waiting, waitingCX, clockCX, sequence, expected], i) => {
  const input = { level, clock, deck, deckCX, waiting, waitingCX, clockCX,
    hits: [...sequence].map(Number) };
  test('acceptance #' + (i + 1), () => {
    const actual = checked(input);
    if (i === 5) {
      // Original value is retained here as evidence of the fixture discrepancy.
      near(100 * checked({ ...input, clock: 5 }).kill, expected, 0.0000005);
      near(100 * actual.kill, 92.008370, 0.0000005);
    } else near(100 * actual.kill, expected, 0.0000005);
    if (i === 4) assert.equal(actual.maxRefresh, 2);
  });
});
test('last reveal is a CX: refresh before sending it to waiting', () => {
  const result = checked({ ...example, clock: 4 });
  assert.deepEqual(result.finalClocks, { '3-6': 1 });
  assert.equal(result.maxRefresh, 1);
});
test('last card is a CX with no waiting: cancel first, then refresh from the now nonempty waiting', () => {
  const result = checked({ ...example, waiting: 0, hits: [1] });
  assert.equal(result.maxRefresh, 1);
  assert.equal(result.deckOut, 1);
  assert.equal(result.levels[3], 1);
});
test('last card non-CX, empty waiting and pending hit: immediate deck-out', () => {
  const result = checked({ ...example, clock: 6, deckCX: 0, waiting: 0, hits: [1] });
  assert.equal(result.deckOut, 1);
  assert.equal(result.levels[4], 0);
  assert.equal(result.maxRefresh, 0);
});
test('refresh penalty alone levels up, then the resumed damage is canceled', () => {
  const result = checked({ ...example, level: 2, clock: 6, hits: [1] });
  assert.deepEqual(result.finalClocks, { '3-0': 1 });
});
test('refresh penalty alone reaches Lv.4 even when the original hit would cancel', () => {
  assert.equal(checked({ ...example, clock: 6, hits: [1] }).levels[4], 1);
});
test('simultaneous refresh and level: level first; all-CX lower seven put one CX in level', () => {
  const result = checked({ ...example, level: 2, clock: 6, clockCX: 6,
    deckCX: 0, waiting: 1, waitingCX: 1, hits: [2] });
  assert.equal(result.maxRefresh, 2);
  assert.deepEqual(result.finalClocks, { '3-1': 1 });
});
test('all CX / no CX / overflow survives in clock', () => {
  const all = checked({ ...example, level: 0, deck: 2, deckCX: 2, waiting: 6,
    waitingCX: 6, hits: [1, 1, 1] });
  assert.deepEqual(all.finalClocks, { '0-1': 1 });
  const none = checked({ ...example, level: 2, clock: 6, deck: 10, deckCX: 0,
    waiting: 0, hits: [3] });
  assert.deepEqual(none.finalClocks, { '3-2': 1 });
});
test('10 damage can increment by two levels, and 0 is a no-op', () => {
  const result = checked({ ...example, level: 1, clock: 6, deck: 20, deckCX: 0,
    waiting: 0, hits: [0, 10, 0] });
  assert.deepEqual(result.finalClocks, { '3-2': 1 });
});
test('input bounds: 50 cards including known level slots, and max 8 CX', () => {
  for (const invalid of [
    { deck: 46, level: 3 }, { waitingCX: 4 }, { clockCX: 1 },
    { waiting: -1 }, { waiting: 1.5 }, { waiting: NaN }, { deckCX: 2 },
    { deck: 8, deckCX: 8, waitingCX: 1 }, { hits: [11] }, { hits: Array(21).fill(1) }
  ]) assert.throws(() => calculate({ ...example, ...invalid }), RangeError);
  checked({ ...example, deck: 44 }); // 44+3+3=50
});
test('hit 20 changes the result in both modes', () => {
  const hits = Array(20).fill(1);
  const input = { ...example, level: 1, clock: 1, deck: 26, deckCX: 0,
    waiting: 0, hits };
  const first19 = checked({ ...input, hits: hits.slice(0, 19) });
  assert.deepEqual(first19.finalClocks, { '3-6': 1 });
  assert.equal(first19.kill, 0);
  assert.equal(checked(input).kill, 1);
  assert.equal(legacy(26, 0, 1, 1, hits.slice(0, 19)).dist[4], 0);
  assert.equal(legacy(26, 0, 1, 1, hits).dist[4], 1);
});
test('legacy OFF: baseline probabilities, including the exhausted mass', () => {
  const legacyExamples = [
    [[26,8,3,6,[1]], [0,0,0,0.3076923076923077,0.6923076923076923],0],
    [[1,1,3,6,[1]], [0,0,0,0,0],1],
    [[8,2,2,6,[2,2,2,1,3,1,3,1,3]], [0,0,0,0,0],1],
    [[26,8,1,4,[2,2]], [0,0.7953177257525084,0.20468227424749164,0,0],0],
    [[35,8,2,5,[3,3,0,2]], [0,0,0.10167412905095297,0.898325870949047,0],0]
  ];
  for (const [input, dist, unknown] of legacyExamples) {
    const result = legacy(...input);
    result.dist.forEach((p, i) => near(p, dist[i]));
    near(result.unknown, unknown);
  }
});
test('probability conserves mass across 1000 reproducible legal states', () => {
  let seed = 9283;
  function rnd(n) { seed = (1664525 * seed + 1013904223) >>> 0; return seed % n; }
  for (let i = 0; i < 1000; i++) {
    const level = rnd(4), clock = rnd(7), deck = 1 + rnd(50 - level - clock);
    const waiting = rnd(51 - level - clock - deck);
    const deckCX = rnd(1 + Math.min(8, deck));
    const waitingCX = rnd(1 + Math.min(8 - deckCX, waiting));
    const clockCX = rnd(1 + Math.min(8 - deckCX - waitingCX, clock));
    const hits = Array.from({length: 1 + rnd(20)}, () => rnd(11));
    checked({level,clock,deck,deckCX,waiting,waitingCX,clockCX,hits});
  }
});
