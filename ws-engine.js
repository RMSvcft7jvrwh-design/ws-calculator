'use strict';

// The PWA and Node load this same file. No browser, storage or network APIs.
const WsEngine = (() => {
  const WS_MAX_HITS = 20;
  const ENGINE_VERSION = '3.0.0';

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
    // OFF does not assume a size or CX count for any unobserved zone.
    if (!withRefresh) return;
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
    const { deck, deckCX, waiting, waitingCX, level, clock, clockCX, hits } = input;
    const result = { levels: [0, 0, 0, 0, 0], finalClocks: {}, deckOut: 0,
      uncalculated: 0, kill: 0, total: 0, maxRefresh: 0 };

    // The initial clock is at most 6 cards, so it is entirely inside the next
    // bottom-seven group. Its order cannot affect the modeled level choice.
    const initialMask = (1 << clockCX) - 1;
    let next = new Map();
    // State: deck N/CX, waiting N/CX, level, clock length and CX bitmask.
    // The bit at index 0 is the bottom clock card.
    function add(s, p, refreshes) {
      const key = s.join(',');
      const current = next.get(key);
      if (current) {
        current.p += p;
        current.refreshes = Math.max(current.refreshes, refreshes);
      } else {
        next.set(key, { s, p, refreshes });
      }
    }
    function accept(s, p, refreshes) {
      add(s, p, refreshes);
    }
    function draw(n, c, p, f) {
      if (n > c) f(0, p * ((n - c) / n));
      if (c) f(1, p * (c / n));
    }
    function count(bits) {
      let n = 0;
      while (bits) { bits &= bits - 1; n++; }
      return n;
    }

    // Revealed non-CX count plus the CX flag fully describes the resolution
    // zone of one packet: the first revealed CX always ends its reveals.
    // hit=null means a check timing, not an active damage resolution.
    function visit(s, p, refreshes, hit, revealed, canceled) {
      let [n, c, w, wc, lv, cl, mask] = s;
      result.maxRefresh = Math.max(result.maxRefresh, refreshes);

      // §9.1: if both interrupts are due for this player, choose level first.
      // This can supply a waiting room when the refresh point used the last card.
      if (cl >= 7) {
        const cx = count(mask & 127);
        visit([n, c, w + 6, wc + cx - Number(cx === 7), lv + 1, cl - 7, mask >>> 7],
          p, refreshes, hit, revealed, canceled);
        return;
      }
      // Starting from level 4, no remaining event can undo the loss.
      if (lv >= 4) {
        result.levels[4] += p;
        return;
      }
      if (n === 0) {
        if (w) {
          draw(w, wc, p, (cx, q) =>
            visit([w - 1, wc - cx, 0, 0, lv, cl + 1, mask | (cx << cl)],
              q, refreshes + 1, hit, revealed, canceled));
          return;
        }
        if (!canceled) {
          // §9.2.2.1 immediate loss during damage; §9.4.1.2 at checkpoints.
          result.deckOut += p;
          result.levels[lv] += p;
          return;
        }
        // If the last card was a CX and waiting was empty, the empty refresh
        // attempt ends. The canceled reveals then create a new waiting room,
        // re-enabling refresh before the next packet.
      }
      if (hit === null) {
        accept(s, p, refreshes);
      } else if (canceled) {
        visit([n, c, w + revealed + 1, wc + 1, lv, cl, mask],
          p, refreshes, null, 0, false);
      } else if (revealed === hit) {
        visit([n, c, w, wc, lv, cl + hit, mask],
          p, refreshes, null, 0, false);
      } else {
        draw(n, c, p, (cx, q) =>
          visit([n - 1, c - cx, w, wc, lv, cl, mask],
            q, refreshes, hit, revealed + (1 - cx), cx === 1));
      }
    }

    visit([deck, deckCX, waiting, waitingCX, level, clock, initialMask], 1, 0, null, 0, false);
    for (const hit of hits) {
      if (!hit) continue;
      const previous = next;
      next = new Map();
      for (const { s, p, refreshes } of previous.values()) visit(s, p, refreshes, hit, 0, false);
    }
    for (const { s, p } of next.values()) {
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
    function choose(n,k) {
      if(k<0||k>n)return 0;
      k=Math.min(k,n-k);
      let result=1;
      for(let i=1;i<=k;i++) result=result*(n-i+1)/i;
      return result;
    }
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
      }
      return out;
    }
    return {distribution,sample,aggregate};
  })();
  function evaluateDamage(board) {
    const {deck,deckCX,level,clock,hits,withRefresh}=board;
    if(withRefresh){
      const r=WsRefresh.calculate(board);
      return {dist:r.levels,kill:r.kill,unknown:r.uncalculated,deckOut:r.deckOut};
    }
    validateBoard(board, false);
    const r=calculateLegacy(deck,deckCX,level,clock,hits);
    return {...r,kill:r.dist[4],deckOut:0};
  }
  function magicBranches(board,stock,stockCX) {
    const rows=WsMagic.distribution(board.deck,board.deckCX,stock,stockCX);
    if(board.withRefresh){
      WsRefresh.validate(board);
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
    const maxStock=50-board.deck-(board.withRefresh?board.waiting+board.clock+board.level:0);
    const maxCX=Math.min(stock,8-board.deckCX-(board.withRefresh?board.waitingCX+board.clockCX:0));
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
    ENGINE_VERSION, WS_MAX_HITS, WsRefresh, WsMagic, calculateLegacy, validateBoard,
    evaluateDamage, magicBranches, analyzeMagic
  };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = WsEngine;
