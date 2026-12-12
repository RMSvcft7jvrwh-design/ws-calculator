'use strict';

// Only numbers and fixed markers cross the URL boundary. A label, result or
// arbitrary JSON from the sender never becomes part of a recipient's UI.
const WsRequest = (() => {
  const engine = typeof module !== 'undefined' && module.exports ? require('./ws-engine.js') : WsEngine;
  const refreshKeys = ['waiting', 'waitingCX', 'clockCX'];
  const fields = ['deck', 'deckCX', 'level', 'clock', 'hits', 'withRefresh', 'magic', ...refreshKeys];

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
    for (const key of refreshKeys) {
      if (withRefresh) board[key] = input[key];
      else if (key in input) throw new TypeError(key + ' は withRefresh: true のときだけ指定できます。');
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

  function encode(input) {
    const b = normalize(input);
    let hash = `#ws-v1=${b.level}-${b.clock}/${b.deck}-${b.deckCX}/${b.hits.join(',')}`;
    if (b.withRefresh) hash += `/r${b.waiting}-${b.waitingCX}-${b.clockCX}`;
    if (b.magic) hash += `/m${b.magic.stock}-${b.magic.stockCX}`;
    return hash;
  }

  function decode(hash) {
    const pattern = /^#ws-v1=(\d)-(\d)\/(\d{1,2})-(\d)\/(\d{1,2}(?:,\d{1,2})*)(?:\/r(\d{1,2})-(\d)-(\d))?(?:\/m(\d{1,2})-(\d))?$/;
    const m = typeof hash === 'string' && hash.length <= 128 && pattern.exec(hash);
    if (!m || m[0] !== hash) throw new TypeError('対応していない形式の共有URLです。');
    const [, level, clock, deck, deckCX, hits, waiting, waitingCX, clockCX, stock, stockCX] = m;
    const input = { level: +level, clock: +clock, deck: +deck, deckCX: +deckCX, hits: hits.split(',').map(Number) };
    if (waiting !== undefined) Object.assign(input, {
      withRefresh: true, waiting: +waiting, waitingCX: +waitingCX, clockCX: +clockCX
    });
    if (stock !== undefined) input.magic = { stock: +stock, stockCX: +stockCX };
    return normalize(input);
  }

  return { normalize, encode, decode };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = WsRequest;
