'use strict';

// Only numbers and fixed markers cross the URL boundary. A label, result or
// arbitrary JSON from the sender never becomes part of a recipient's UI.
const WsRequest = (() => {
  const engine = typeof module !== 'undefined' && module.exports ? require('./ws-engine.js') : WsEngine;
  const refreshKeys = ['waiting', 'waitingCX', 'clockCX'];
  const fields = ['deck', 'deckCX', 'level', 'clock', 'hits', 'withRefresh', 'magic', 'options', ...refreshKeys];

  function checkFields(value, allowed) {
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw new TypeError('条件はJSONオブジェクトで指定してください。');
    const extra = Object.keys(value).filter(key => !allowed.includes(key));
    if (extra.length) throw new TypeError('不明な項目: ' + extra.join(', '));
  }

  function normalize(input) {
    checkFields(input, fields);
    const { deck, deckCX, level, clock, hits, withRefresh = false, magic } = input;
    if (typeof withRefresh !== 'boolean') throw new TypeError('withRefresh は true または false です。');
    const board = { deck, deckCX, level, clock, hits, withRefresh };
    if (input.options !== undefined) {
      engine.validateOptions(input.options, hits?.length);
      if (input.options.length) board.options = input.options.map(op => ({ ...op }));
    }
    for (const key of refreshKeys) {
      if (engine.usesWaiting(board)) board[key] = input[key];
      else if (key in input) throw new TypeError(key + ' はリフONまたは逆圧縮・盛りを使うときだけ指定できます。');
    }
    engine.validateBoard(board);
    board.hits = hits.slice();
    if (magic !== undefined) {
      checkFields(magic, ['stock', 'stockCX']);
      const { stock, stockCX } = magic;
      engine.magicBranches(board, stock, stockCX);
      board.magic = { stock, stockCX };
    }
    return board;
  }

  function encodeOption(op) {
    const target = op.target === 'cx' ? 'c' : 'n';
    if (op.type === 'stack') return op.after + 's' + op.count + target;
    if (op.type === 'return') return op.after + (op.mode === 'fixed' ? 'f' : 'l') + op.count;
    return op.after + (op.from === 'bottom' ? 'b' : 't') + op.count + target
      + ({ check: 'k', x: 'x', repeat: 'r' })[op.mode] + (op.damage ?? '');
  }

  function decodeOption(code) {
    const match = /^(\d{1,2})(?:([tb])(\d{1,2})([cn])(x|[kr]\d{1,2})|s(\d{1,2})([cn])|([fl])(\d{1,2}))$/.exec(code);
    if (!match || match[0] !== code) throw new TypeError('オプションの形式が正しくありません。');
    const [, pos, side, count, kind, burn, stacked, stackedKind, mode, returned] = match;
    const after = +pos;
    const target = (kind || stackedKind) === 'c' ? 'cx' : 'nonCX';
    if (mode) return { after, type: 'return', mode: mode === 'f' ? 'fixed' : 'leaveCX', count: +returned };
    if (stacked) return { after, type: 'stack', target, count: +stacked };
    const op = { after, type: 'mill', from: side === 't' ? 'top' : 'bottom', count: +count,
      target, mode: ({ k: 'check', x: 'x', r: 'repeat' })[burn[0]] };
    if (op.mode !== 'x') op.damage = +burn.slice(1);
    return op;
  }

  function encode(input) {
    const b = normalize(input);
    const version = b.options ? 2 : 1;
    let hash = `#ws-v${version}=${b.level}-${b.clock}/${b.deck}-${b.deckCX}/${b.hits.join(',')}`;
    if (engine.usesWaiting(b)) hash += `/${b.withRefresh ? 'r' : 'w'}${b.waiting}-${b.waitingCX}-${b.clockCX}`;
    if (b.magic) hash += `/m${b.magic.stock}-${b.magic.stockCX}`;
    if (b.options) hash += '/o' + b.options.map(encodeOption).join('.');
    return hash;
  }

  function decode(hash) {
    const pattern = /^#ws-v([12])=(\d)-(\d)\/(\d{1,2})-(\d)\/(\d{1,2}(?:,\d{1,2})*)(?:\/([rw])(\d{1,2})-(\d)-(\d))?(?:\/m(\d{1,2})-(\d))?(?:\/o([a-z0-9.]+))?$/;
    const m = typeof hash === 'string' && hash.length <= 512 && pattern.exec(hash);
    if (!m || m[0] !== hash)
      throw new TypeError('対応していない形式の共有URLです。');
    const [, version, level, clock, deck, deckCX, hits, pool, waiting, waitingCX, clockCX, stock, stockCX, ops] = m;
    if ((version === '2') !== Boolean(ops)) throw new TypeError('URLの版とオプション指定が一致しません。');
    const input = { level: +level, clock: +clock, deck: +deck, deckCX: +deckCX, hits: hits.split(',').map(Number) };
    if (pool) Object.assign(input, {
      withRefresh: pool === 'r', waiting: +waiting, waitingCX: +waitingCX, clockCX: +clockCX
    });
    if (stock !== undefined) input.magic = { stock: +stock, stockCX: +stockCX };
    if (ops) input.options = ops.split('.').map(decodeOption);
    return normalize(input);
  }

  return { normalize, encode, decode };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = WsRequest;
