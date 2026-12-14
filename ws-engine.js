'use strict';

// The PWA and Node load this same file. No browser, storage or network APIs.
const WsEngine = (() => {
  const WS_MAX_HITS = 20;
  const ENGINE_VERSION = '3.1.0';

  // OFF: every branch reaching the last card is unknown, even on the last hit.
  function calculateLegacy(n, c, lv, ck, hits) {
    let states = [{ n, c, h: 7 * lv + ck, p: 1 }], unknown = 0;
    for (const hit of hits) {
      if (!hit) continue;
      const next = new Map();
      function add(n, c, h, p) {
        if (!(p > 0)) return;
        const key = n + ',' + c + ',' + h;
        const t = next.get(key);
        if (t) t.p += p;
        else next.set(key, { n, c, h, p });
      }
      for (const t of states) {
        if (t.h >= 28) {
          add(0, 0, 28, t.p);
          continue;
        }
        let q = t.p;
        for (let i = 0; i < hit; i++) {
          const rem = t.n - i;
          if (rem <= 1) {
            unknown += q;
            break;
          }
          const cancel = q * t.c / rem;
          add(rem - 1, t.c - 1, t.h, cancel);
          q *= Math.max(0, rem - t.c) / rem;
          if (q === 0) break;
          if (i === hit - 1) {
            const h = Math.min(28, t.h + hit);
            add(h === 28 ? 0 : rem - 1, h === 28 ? 0 : t.c, h, q);
          }
        }
      }
      states = [...next.values()];
    }
    const dist = [0, 0, 0, 0, 0];
    for (const t of states) dist[Math.min(4, Math.floor(t.h / 7))] += t.p;
    return { dist, unknown };
  }

  const WS_MAX_OPTIONS = 20;
  const inRange = (n, lo, hi) => Number.isInteger(n) && lo <= n && n <= hi;
  function validateOptions(options, hits) {
    if (!Array.isArray(options) || options.length > WS_MAX_OPTIONS)
      throw new RangeError('オプションは最大' + WS_MAX_OPTIONS + '件です。');
    let previous = 0;
    for (const op of options) {
      if (!op || !inRange(op.after, previous, hits) || Array.isArray(op))
        throw new RangeError('オプションは挿入位置を打点順に指定してください。');
      previous = op.after;
      const fields = ['after', 'type', 'count'];
      const targetOK = op.target === 'cx' || op.target === 'nonCX';
      let valid = inRange(op.count, 1, 50);
      switch (op.type) {
        case 'mill':
          fields.push('from', 'target', 'mode');
          valid &&= targetOK && ['top', 'bottom'].includes(op.from)
            && ['check', 'x', 'repeat'].includes(op.mode);
          if (op.mode !== 'x') {
            fields.push('damage');
            valid &&= inRange(op.damage, 1, 10);
          }
          break;
        case 'return':
          fields.push('mode');
          valid = op.mode === 'leaveCX' ? inRange(op.count, 0, 8) : op.mode === 'fixed' && valid;
          break;
        case 'stack':
          fields.push('target');
          valid &&= targetOK && (op.target !== 'cx' || op.count <= 8);
          break;
        default:
          valid = false;
      }
      if (!valid || Object.keys(op).some(key => !fields.includes(key)))
        throw new RangeError('オプションの種類・枚数・対象・打点を確認してください。');
    }
  }

  // Waiting-room effects need the real pool even if the user elects to stop at refresh.
  function usesWaiting(board) {
    return Boolean(board.withRefresh || (Array.isArray(board.options) && board.options.some(op => op?.type !== 'mill')));
  }

  /* WS damage-only exact enumeration (rule 1.115 §§4.12, 9.1–9.4). */
  function validateBoard(board, withRefresh = board.withRefresh, minDeck = 1) {
    const { deck, deckCX, waiting, waitingCX, level, clock, clockCX, hits } = board;
    if (!Number.isInteger(level) || level < 0 || level > 3 ||
        !Number.isInteger(clock) || clock < 0 || clock > 6)
      throw new RangeError('レベルは0〜3、クロックは0〜6で指定してください。');
    if (!Number.isInteger(deck) || deck < minDeck || deck > 50 ||
        !Number.isInteger(deckCX) || deckCX < 0 || deckCX > Math.min(deck, 8))
      throw new RangeError('山札の枚数とCX枚数を確認してください。');
    if (!Array.isArray(hits) || !hits.length || hits.length > WS_MAX_HITS ||
        hits.some(hit => !Number.isInteger(hit) || hit < 0 || hit > 10))
      throw new RangeError('打点は0〜10、打点列は1〜' + WS_MAX_HITS + '個で指定してください。');
    if (board.options !== undefined) validateOptions(board.options, hits.length);
    if (!withRefresh && !usesWaiting(board)) return;
    if (!Number.isInteger(waiting) || waiting < 0 || waiting > 50 ||
        !Number.isInteger(waitingCX) || waitingCX < 0 || waitingCX > Math.min(waiting, 8))
      throw new RangeError('控え室の枚数とCX枚数を確認してください。');
    if (!Number.isInteger(clockCX) || clockCX < 0 || clockCX > clock)
      throw new RangeError('クロックの枚数とCX枚数を確認してください。');
    if (deck + waiting + clock + level > 50)
      throw new RangeError('山札・控え室・クロック・レベル置場の合計は50枚以内です。');
    if (deckCX + waitingCX + clockCX > 8)
      throw new RangeError('山札・控え室・クロックのCX合計は8枚以内です。');
  }

  function validate(board) {
    // The low-level refresh simulator also accepts a pending empty-deck interrupt.
    validateBoard(board, true, 0);
  }

  function calculate(input) {
    validate(input);
    return simulate(input, true);
  }

  // Probability pools merge only branches with the same future. While milling,
  // remaining cards and observed X are separate keys outside the state pool.
  function merge(pool, s, p, refreshes) {
    // At checkpoints fewer than seven cards remain in clock. All will be
    // part of the same future level-up, so their order cannot affect play.
    s[6] = (1 << count(s[6])) - 1;
    const key = s.join(',');
    const current = pool.get(key);
    if (current) {
      current.p += p;
      current.refreshes = Math.max(current.refreshes, refreshes);
    } else {
      pool.set(key, { s, p, refreshes });
    }
  }
  function choose(n, k) {
    if (k < 0 || k > n) return 0;
    k = Math.min(k, n - k);
    let result = 1;
    for (let i = 1; i <= k; ++i) result = result * (n - i + 1) / i;
    return result;
  }
  function draw(n, c, p, emit) {
    if (n > c) emit(0, p * ((n - c) / n));
    if (c) emit(1, p * (c / n));
  }
  function count(bits) {
    let n = 0;
    while (bits) { bits &= bits - 1; n++; }
    return n;
  }
  const countCX = top => top.split('1').length - 1;

  // n and c include the known prefix. Only the rest is exchangeable.
  // Take a contiguous batch up to (never past) the next refresh interrupt.
  function millBatch(s, size, from, p, emit) {
    const [n, c, w, wc, lv, cl, mask, top] = s;
    const random = n - top.length, randomCX = c - countCX(top);
    const fixed = from === 'top' ? Math.min(size, top.length) : Math.max(0, size - random);
    const rest = from === 'top' ? top.slice(fixed) : top.slice(0, top.length - fixed);
    const fixedCX = countCX(top) - countCX(rest);
    const take = size - fixed;
    const denom = choose(random, take);
    for (let x = Math.max(0, take - random + randomCX); x <= Math.min(take, randomCX); x++) {
      const cx = fixedCX + x;
      const q = choose(randomCX, x) * choose(random - randomCX, take - x) / denom;
      emit([n - size, c - cx, w + size, wc + cx, lv, cl, mask, rest], p * q, cx);
    }
  }

  function simulate(input, withRefresh) {
    const { deck, deckCX, level, clock, hits, options = [] } = input;
    const track = withRefresh || usesWaiting(input);
    const result = { levels: [0, 0, 0, 0, 0], finalClocks: {}, deckOut: 0,
      uncalculated: 0, kill: 0, total: 0, maxRefresh: 0 };
    if (options.length) result.optionStats = [];

    // s = [deck, deckCX, waiting, waitingCX, level, clock, clockCX mask, known top].
    // Bit 0 is the bottom clock card. All initial cards fit in the first seven.
    // hit=null is a checkpoint. Damage reveals stay outside waiting until cancel.
    function visit(s, p, refreshes, emit, hit = null, revealed = 0, canceled = false) {
      const [n, c, w, wc, lv, cl, mask, top] = s;
      result.maxRefresh = Math.max(result.maxRefresh, refreshes);
      if (cl >= 7) {
        const cx = count(mask & 127);
        visit([n, c, w + 6, wc + cx - Number(cx === 7), lv + 1, cl - 7, mask >>> 7, top],
          p, refreshes, emit, hit, revealed, canceled);
        return;
      }
      if (lv >= 4) {
        result.levels[4] += p;
        return;
      }
      if (n === 0) {
        if (!withRefresh) {
          result.uncalculated += p;
          return;
        }
        if (w) {
          draw(w, wc, p, (cx, q) =>
            visit([w - 1, wc - cx, 0, 0, lv, cl + 1, mask | (cx << cl), ''],
              q, refreshes + 1, emit, hit, revealed, canceled));
          return;
        }
        if (!canceled) {
          result.deckOut += p;
          result.levels[lv] += p;
          return;
        }
        // The canceled last CX will supply a waiting room before the next hit.
      }
      if (hit === null) {
        emit(s, p, refreshes);
      } else if (canceled) {
        visit([n, c, w + revealed + 1, wc + 1, lv, cl, mask, top], p, refreshes, emit);
      } else if (revealed === hit) {
        visit([n, c, w, wc, lv, cl + hit, mask, top], p, refreshes, emit);
      } else {
        function reveal(cx, q) {
          visit([n - 1, c - cx, w, wc, lv, cl, mask, top.slice(1)],
            q, refreshes, emit, hit, revealed + (1 - cx), cx === 1);
        }
        if (top) reveal(Number(top[0]), p);
        else draw(n, c, p, reveal);
      }
    }

    function damage(pool, hit, out) {
      const accept = (s, p, r) => merge(out, s, p, r);
      for (const { s, p, refreshes } of pool.values()) visit(s, p, refreshes, accept, hit);
    }

    function mill(pool, op, stats) {
      // byLeft[remaining] -> Map<X, pool>. All cards moved up to a refresh,
      // including the last, are already in waiting. The penalty never counts for X.
      const byLeft = Array.from({ length: op.count + 1 }, () => new Map());
      byLeft[op.count].set(0, pool);
      for (let left = op.count; left > 0; left--) {
        for (const [seen, states] of byLeft[left]) {
          for (const { s, p, refreshes } of states.values()) {
            const size = Math.min(left, s[0]);
            const next = byLeft[left - size];
            millBatch(s, size, op.from, p, (moved, q, cx) => {
              const x = seen + (op.target === 'cx' ? cx : size - cx);
              if (!next.has(x)) next.set(x, new Map());
              const group = next.get(x);
              visit(moved, q, refreshes, (state, prob, r) => merge(group, state, prob, r));
            });
          }
        }
        byLeft[left].clear();
      }
      const groups = byLeft[0];
      for (const [x, states] of groups) {
        for (const { p } of states.values()) stats.counts[x] += p;
      }
      // X is fixed at the end of the mill. Repeated packets each cancel
      // separately. Merge branches once they have the same packet count left.
      for (let x = op.count; x > 0; x--) {
        if (!groups.has(x)) continue;
        const remaining = op.mode === 'repeat' ? x - 1 : 0;
        if (!groups.has(remaining)) groups.set(remaining, new Map());
        damage(groups.get(x), op.mode === 'x' ? x : op.damage, groups.get(remaining));
        groups.delete(x);
      }
      return groups.get(0) || new Map();
    }

    function applyOption(pool, op) {
      const max = op.type === 'mill' ? op.count : 50;
      const stats = { reached: 0, counts: Array(max + 1).fill(0) };
      result.optionStats.push(stats);
      for (const { p } of pool.values()) stats.reached += p;
      if (op.type === 'mill') return mill(pool, op, stats);
      const out = new Map();
      for (const { s, p, refreshes } of pool.values()) {
        const [n, c, w, wc, lv, cl, mask, top] = s;
        let normal = 0, cx = 0, prefix = '';
        if (op.type === 'return') {
          // Shuffle the entire deck, including any previously known prefix.
          if (op.mode === 'leaveCX') {
            normal = w - wc;
            cx = Math.max(0, wc - op.count);
          } else normal = Math.min(op.count, w - wc);
        } else {
          if (op.target === 'cx') cx = Math.min(op.count, wc);
          else normal = Math.min(op.count, w - wc);
          prefix = '1'.repeat(cx) + '0'.repeat(normal) + top;
        }
        const moved = normal + cx;
        stats.counts[moved] += p;
        merge(out, [n + moved, c + cx, w - moved, wc - cx, lv, cl, mask, prefix], p, refreshes);
      }
      return out;
    }

    let pool = new Map();
    visit([deck, deckCX, track ? input.waiting : 0, track ? input.waitingCX : 0, level, clock,
      track ? (1 << input.clockCX) - 1 : 0, ''], 1, 0, (s, p, r) => merge(pool, s, p, r));
    let index = 0;
    for (let i = 0; i <= hits.length; i++) {
      if (i && hits[i - 1]) {
        const out = new Map();
        damage(pool, hits[i - 1], out);
        pool = out;
      }
      while (options[index]?.after === i) pool = applyOption(pool, options[index++]);
    }
    for (const { s, p } of pool.values()) {
      const [, , , , lv, cl] = s;
      result.levels[lv] += p;
      const key = lv + '-' + cl;
      result.finalClocks[key] = (result.finalClocks[key] ?? 0) + p;
    }
    result.kill = result.levels[4] + result.deckOut;
    result.total = result.levels.reduce((sum, p) => sum + p, result.uncalculated);
    return result;
  }

  const WsRefresh = { calculate, validate };

  const WsMagic = (() => {
    function distribution(n,c,s,k) {
      if (![n,c,s,k].every(Number.isInteger)||n<1||s<0||n+s>50||c<0||c>n||k<0||k>s||c+k>8)
        throw new RangeError('山札・ストックとCXの枚数を確認（山札＋ストックは50枚、CXは合計8枚まで）。');
      const total=n+s, cx=c+k, normal=total-cx, denom=choose(total,s);
      const branches=[];
      for(let x=Math.max(0,s-normal);x<=Math.min(s,cx);x++)
        branches.push({absorbed:x,deckCX:cx-x,p:choose(cx,x)*choose(normal,s-x)/denom});
      return branches;
    }
    function sample(branches,u=Math.random()) {
      if(!(u>=0&&u<1))throw new RangeError('抽選値は0以上1未満です。');
      let accum=0;
      for(const row of branches){accum+=row.p;if(u<accum)return row;}
      return branches[branches.length-1]; // floating point tail only
    }
    function aggregate(branches,evaluate) {
      const out={dist:[0,0,0,0,0],kill:0,unknown:0,deckOut:0};
      for(const {deckCX,p} of branches){
        const r=evaluate(deckCX);
        for(let lv=0;lv<5;lv++)out.dist[lv]+=p*r.dist[lv];
        out.kill+=p*r.kill;out.unknown+=p*r.unknown;out.deckOut+=p*r.deckOut;
        if (r.optionStats) {
          out.optionStats ??= r.optionStats.map(stat => ({ reached: 0, counts: stat.counts.map(() => 0) }));
          r.optionStats.forEach((stat, i) => {
            const sum = out.optionStats[i];
            sum.reached += p * stat.reached;
            stat.counts.forEach((value, x) => { sum.counts[x] += p * value; });
          });
        }
      }
      return out;
    }
    return {distribution,sample,aggregate};
  })();
  function evaluateDamage(board) {
    const {deck,deckCX,level,clock,hits,withRefresh}=board;
    validateBoard(board);
    if (withRefresh || board.options?.length) {
      const r = simulate(board, withRefresh);
      const out = {dist:r.levels,kill:r.kill,unknown:r.uncalculated,deckOut:r.deckOut};
      if (r.optionStats) out.optionStats = r.optionStats;
      return out;
    }
    const r=calculateLegacy(deck,deckCX,level,clock,hits);
    return {...r,kill:r.dist[4],deckOut:0};
  }
  function magicBranches(board,stock,stockCX) {
    const rows=WsMagic.distribution(board.deck,board.deckCX,stock,stockCX);
    if(usesWaiting(board)){
      validateBoard(board);
      if(board.deck+stock+board.waiting+board.clock+board.level>50)
        throw new RangeError('山札・ストック・控え室・クロック・レベル置場の合計は50枚以内です。');
      if(board.deckCX+stockCX+board.waitingCX+board.clockCX>8)
        throw new RangeError('山札・ストック・控え室・クロックのCX合計は8枚以内です。');
    }
    return rows;
  }

  function analyzeMagic(board,stock,cx,evaluate=deckCX=>evaluateDamage({...board,deckCX})) {
    const branches=magicBranches(board,stock,cx);
    // Every legal scenario changes only post-Magic deck CX. Reuse those at most nine damage runs.
    const byCX=new Map();
    const damage=deckCX=>{
      if(!byCX.has(deckCX)) byCX.set(deckCX,evaluate(deckCX));
      return byCX.get(deckCX);
    };
    const before=damage(board.deckCX);
    const after=WsMagic.aggregate(branches,damage);
    const maxStock=50-board.deck-(usesWaiting(board)?board.waiting+board.clock+board.level:0);
    const maxCX=Math.min(stock,8-board.deckCX-(usesWaiting(board)?board.waitingCX+board.clockCX:0));
    const stockSweep=[], cxSweep=[];
    for(let value=cx;value<=maxStock;value++)
      stockSweep.push({value,...WsMagic.aggregate(magicBranches(board,value,cx),damage)});
    for(let value=0;value<=maxCX;value++)
      cxSweep.push({value,...WsMagic.aggregate(magicBranches(board,stock,value),damage)});
    return {
      before, after, stockSweep, cxSweep,
      branches: branches.map(row => ({ ...row, result: damage(row.deckCX) })),
      killDeltaPoints: 100 * (after.kill - before.kill),
      partial: before.unknown > 0 || after.unknown > 0
    };
  }

  return {
    ENGINE_VERSION, WS_MAX_HITS, WS_MAX_OPTIONS, validateOptions, usesWaiting, WsRefresh, WsMagic, calculateLegacy, validateBoard,
    evaluateDamage, magicBranches, analyzeMagic
  };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = WsEngine;
