'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { evaluateDamage, WsRefresh, analyzeMagic, WS_MAX_OPTIONS } = require('../ws-engine.js');
const { normalize, encode, decode } = require('../ws-request.js');
const { run } = require('../ws-cli.cjs');

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-11, a + ' != ' + b);
const sum = arr => arr.reduce((a, b) => a + b, 0);
const base = { level: 3, clock: 6, deck: 6, deckCX: 3, hits: [0] };
const known = { waiting: 4, waitingCX: 1, clockCX: 0 };
const mill = { after: 0, type: 'mill', count: 2, from: 'bottom', target: 'cx', mode: 'check', damage: 1 };
const xHit = { after: 0, type: 'mill', count: 2, from: 'bottom', target: 'cx', mode: 'x' };
const repeat = { ...mill, mode: 'repeat' };
const stack = { after: 0, type: 'stack', target: 'nonCX', count: 1 };
const back = { after: 0, type: 'return', mode: 'fixed', count: 3 };

function checked(board) {
  const r = evaluateDamage(board);
  near(sum(r.dist) + r.unknown, 1);
  near(r.kill, r.dist[4] + r.deckOut);
  for (const stat of r.optionStats || []) {
    assert.ok(sum(stat.counts) <= stat.reached + 1e-11);
    assert.ok(stat.counts.every(p => p >= 0));
  }
  return r;
}

test('same two-card mill, three different kill rates: once, combined or separate packets', () => {
  for (const [op, kill] of [[mill, .45], [xHit, .40], [repeat, .50]]) {
    const r = checked({ ...base, options: [op] });
    // X = 0, 1, 2 has weights 3/15, 9/15, 3/15. For X=2, the remaining
    // deck has just one CX: two 1s guarantee a hit but a single 2 only has 50%.
    assert.deepEqual(r.optionStats[0].counts, [.2, .6, .2]);
    near(r.kill, kill);
  }
});

test('a canceled leading hit still mills, a lethal hit ends the sequence, a zero slot stays addressable', () => {
  const board = { ...base, hits: [1, 0], options: [{ ...mill, after: 1 }, { ...mill, after: 2 }] };
  const [first, second] = checked(board).optionStats;
  near(first.reached, .5);
  near(first.counts[0], .5 * 3 / 10);
  assert.ok(second.reached > 0 && second.reached < first.reached);
  near(checked({ ...board, deckCX: 0 }).optionStats[0].reached, 0);
});

test('the last milled card enters waiting before refresh, unlike a damage reveal', () => {
  const board = { ...base, ...known, deck: 1, deckCX: 1, clock: 4, withRefresh: true,
    waiting: 3, waitingCX: 0, options: [{ ...mill, count: 1 }] };
  const r = WsRefresh.calculate(board);
  assert.equal(r.maxRefresh, 1);
  near(r.finalClocks['3-5'], 1/4);
  near(r.finalClocks['3-6'], 3/4);
  near(r.optionStats[0].counts[1], 1);
  near(checked({ ...board, withRefresh: false }).unknown, 1);
  near(checked({ ...board, clock: 6 }).kill, 1);
  near(checked({ ...board, waiting: 0 }).deckOut, 1);
});

test('X counts both decks, excludes refresh penalty and stays fixed for subsequent burns', () => {
  const board = { ...base, ...known, level: 1, clock: 0, withRefresh: true,
    deck: 1, deckCX: 1, waiting: 5, waitingCX: 1, options: [repeat] };
  const r = checked(board);
  near(r.optionStats[0].counts[1], 2/3);
  near(r.optionStats[0].counts[2], 1/3);
  const full = { ...board, deck: 18, deckCX: 7, waiting: 12, waitingCX: 1,
    options: [{ ...repeat, count: 18, damage: 2 }] };
  const all = checked(full);
  near(all.optionStats[0].counts[7], 1);
  // Expand the penalty separately, including its CX in the new clock.
  const cond = [0, 1].map(cx => checked({ ...board, deck: 29, deckCX: 8 - cx,
    waiting: 0, waitingCX: 0, clock: 1, clockCX: cx, hits: Array(7).fill(2), options: [] }));
  all.dist.forEach((v, i) => near(v, (22 * cond[0].dist[i] + 8 * cond[1].dist[i]) / 30));
});

test('large non-CX X is not truncated at the manual hit limit, and a multi-refresh mill terminates', () => {
  const r = checked({ ...base, deck: 26, deckCX: 0, clock: 3, level: 2,
    options: [{ ...xHit, target: 'nonCX', count: 11 }] });
  near(r.kill, 1);
  const tiny = WsRefresh.calculate({ ...base, ...known, level: 0, clock: 0, deck: 2,
    deckCX: 0, waiting: 2, waitingCX: 0, options: [{ ...mill, count: 50 }] });
  assert.ok(tiny.maxRefresh >= 3);
  near(tiny.deckOut, 1);
});

test('prefix is LIFO, persists across hits and bottom draws, and gets consumed by top draws', () => {
  const b = { ...base, ...known, deck: 4, deckCX: 4, hits: [1] };
  const cx = { ...stack, target: 'cx' };
  near(checked({ ...b, options: [cx, stack] }).kill, 1);
  near(checked({ ...b, options: [stack, cx] }).kill, 0);
  near(checked({ ...b, options: [stack, cx], hits: [1, 1] }).kill, 1);
  const bottom = checked({ ...b, hits: [0], options: [stack, { ...mill, count: 1 }] });
  const top = checked({ ...b, hits: [0], options: [stack, { ...mill, count: 1, from: 'top' }] });
  near(bottom.kill, 1);
  near(top.kill, 0);
  near(top.optionStats[1].counts[0], 1);
  const mixed = checked({ ...b, hits: [0], options: [stack, cx, { ...mill, count: 5 }] });
  near(mixed.optionStats[2].counts[4], 1);
});

test('fixed and leave-CX returns cap at actual supply, rescan waiting and shuffle a known prefix', () => {
  const b = { ...base, ...known, hits: [1] };
  near(checked({ ...b, options: [stack, back] }).kill, 6/9);
  near(checked({ ...b, options: [{ ...back, count: 2 }, stack] }).kill, 1);
  const both = checked({ ...b, options: [back, stack, back] });
  near(both.optionStats[0].counts[3], 1);
  near(both.optionStats[1].counts[0], 1);
  near(both.optionStats[2].counts[0], 1);
  const leave = { ...back, mode: 'leaveCX', count: 1 };
  near(checked({ ...b, waitingCX: 2, options: [leave] }).kill, 5/9);
  near(checked({ ...b, waitingCX: 2, options: [{...leave, count: 0}] }).kill, .5);
  const fresh = checked({ ...b, waiting: 0, waitingCX: 0, hits: [2, 1], options: [{ ...back, after: 1 }] });
  near(fresh.optionStats[0].counts[1], 3/6 * 3/5);
});

test('OFF does not redistribute exhaustion, including exhaustion during an added packet', () => {
  const r = checked({ ...base, deck: 3, deckCX: 1, options: [mill] });
  near(r.unknown, 2/3);
  near(r.dist[3], 1/3);
  near(r.kill, 0);
});

test('magic applies before the first option and weights its distribution for every stock branch', () => {
  const b = { ...base, ...known, options: [stack, mill, back] };
  const r = analyzeMagic(b, 3, 1);
  assert.equal(r.stockSweep.at(-1).value, 31);
  assert.equal(r.cxSweep.at(-1).value, 3);
  near(r.after.kill, sum(r.branches.map(x => x.p * x.result.kill)));
  near(r.after.optionStats[1].counts[2], sum(r.branches.map(x => x.p * x.result.optionStats[1].counts[2])));
  assert.throws(() => analyzeMagic(b, 32, 1));
});

test('CLI, v2 links, 20 slots and options round trip without changing v1', () => {
  assert.equal(encode(base), '#ws-v1=3-6/6-3/0');
  const options = [stack, { ...stack, target: 'cx' }, back, { ...back, mode: 'leaveCX', count: 0 },
    { ...repeat, after: 1, from: 'top', target: 'nonCX' }, { ...xHit, after: 1 }, { ...mill, after: 1 }];
  for (const withRefresh of [false, true]) {
    const raw = { ...base, ...known, withRefresh, options, magic: { stock: 2, stockCX: 0 } };
    const [row] = run(raw).cases;
    assert.deepEqual(row.input, decode(new URL(row.shareUrl).hash));
    assert.deepEqual(row, run(row.input).cases[0]);
  }
  const many = { ...base, hits: Array(20).fill(10),
    options: Array(WS_MAX_OPTIONS).fill({ ...repeat, count: 50, damage: 10, after: 20 }) };
  assert.deepEqual(decode(encode(many)), normalize(many));
});

test('invalid or incomplete options cannot be applied silently', () => {
  for (const ops of [null, {}, [null], [{...mill, from: 'left'}], [{...repeat, damage: 0}],
    [{...mill, count: 0}], [{...mill, count: 51}], [{...xHit, damage: 2}],
    [{...mill, mode: 'y'}], [{...stack, target: 'other'}], [{...back, mode: 'other'}],
    [{...mill, after: 1}, mill], [{...mill, after: 2}], Array(21).fill(mill), [stack], [back]])
    assert.throws(() => normalize({ ...base, options: ops }));
  for (const code of ['1b2cr', '1t2nq1', '1b2cx1', '2b2cx', '0b2cx.', '.0b2cx', '0s1n', '0b2cx<script>'])
    assert.throws(() => decode('#ws-v2=3-6/6-3/0/o' + code));
  assert.throws(() => decode('#ws-v1=3-6/6-3/0/o0b2cx'));
  assert.throws(() => decode('#ws-v2=3-6/6-3/0'));
  assert.throws(() => normalize({ ...base, ...known, options: [back], waiting: 40 }));
  assert.throws(() => normalize({ ...base, ...known, options: [back], clockCX: 5 }));
});

// Independent enumeration. No state merging or hypergeometric draws. Deal
// every binary deck in order, consume definite top/bottom cards and stop on
// the last card (OFF). Compare terminal mass, not just the chance of X.
test('direct exhaustive enumeration of 1,800 small-deck scenarios matches every burn mode', () => {
  let cases = 0;
  for (let size = 3; size <= 7; ++size) {
    const decks = Array.from({length: size + 1}, () => []);
    for (let bits = 0; bits < 1 << size; ++bits) {
      const cards = [...bits.toString(2).padStart(size, '0')].map(Number);
      decks[sum(cards)].push(cards);
    }
    for (const [cx, rows] of decks.entries()) for (const burn of [mill, xHit, repeat])
      for (const from of ['top','bottom']) for (const target of ['cx','nonCX'])
        for (const count of [1,2,3,4,5]) {
          const op = { ...burn, from, target, count, after: 1 };
          const expected = { kill: 0, unknown: 0, alive: 0 };
          for (const raw of rows) {
            let hp = 3;
            const deck = raw.slice();
            function hit(n) {
              for (let i = 0; i < n; i++) {
                const card = deck.shift();
                if (!deck.length || card) return;
              }
              hp -= n;
            }
            hit(1);
            deck.unshift(0);
            let x = 0;
            for (let i = 0; i < count && deck.length; i++) {
              const card = from === 'top' ? deck.shift() : deck.pop();
              if (card === Number(target === 'cx')) x++;
            }
            if (x && deck.length) {
              if (op.mode === 'x') hit(x);
              else if (op.mode === 'check') hit(1);
              else for (let j = 0; j < x && deck.length && hp > 0; j++) hit(1);
            }
            if (deck.length && hp > 0) hit(2);
            expected[!deck.length ? 'unknown' : hp <= 0 ? 'kill' : 'alive']++;
          }
          const r = checked({ ...base, ...known, deck: size, deckCX: cx, clock: 4, hits: [1,2],
            options: [{ ...stack, after: 1 }, op] });
          near(r.kill, expected.kill / rows.length);
          near(r.unknown, expected.unknown / rows.length);
          near(r.dist[3], expected.alive / rows.length);
          cases++;
        }
  }
  assert.equal(cases, 1800);
});
