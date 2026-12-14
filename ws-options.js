'use strict';

// Presentation and editing only. The CLI and UI both evaluate via ws-engine.js.
const WsOptions = (() => {
  const $ = id => document.getElementById(id);
  const position = n => n === 0 ? '最初の打点の前' : n + '回目の後';
  const target = op => op.target === 'cx' ? 'CX' : '非CX';
  function labels(op) {
    if (op.type === 'return')
      return ['逆圧縮', op.mode === 'fixed' ? '非CX ' + op.count + '枚' : 'CX ' + op.count + '枚残し'];
    if (op.type === 'stack') return ['山札盛り', target(op) + ' ' + op.count + '枚'];
    const from = op.from === 'bottom' ? '下' : '上';
    const burn = op.mode === 'check' ? '有→' + op.damage + '点'
      : op.mode === 'x' ? '→X点' : '→' + op.damage + '点×X';
    return [from + op.count + '枚落下', target(op) + burn];
  }
  function describe(op) {
    if (op.type !== 'mill') return labels(op).join('・');
    const burn = op.mode === 'check' ? '1枚以上で' + op.damage + '点を1回'
      : op.mode === 'x' ? 'の枚数分をまとめて1回' : '1枚につき' + op.damage + '点を1回';
    return labels(op)[0] + '・' + target(op) + burn;
  }
  function sequence(hits, ops) {
    if (!ops?.length) return hits.join('・');
    const entries = [];
    for (let i = 0; i <= hits.length; ++i) {
      if (i) entries.push(hits[i - 1] + '点');
      for (const op of ops) if (op.after === i) entries.push('〔' + describe(op) + '〕');
    }
    return entries.join(' → ');
  }
  function breakdown(ops, stats) {
    $('option-stats').hidden = !stats;
    const notice = $('op-shortage');
    notice.hidden = true;
    const shortages = [];
    const area = $('option-breakdown');
    area.replaceChildren();
    if (!stats) return;
    const pct = p => (100 * p).toFixed(2) + '%';
    const note = document.createElement('p');
    note.textContent = '全体に対する確率です。先に決着した分や、途中でリフ未計算になった分は枚数に含みません。';
    area.append(note);
    stats.forEach(({ reached, counts }, i) => {
      const op = ops[i];
      if (op.type === 'stack' || op.mode === 'fixed') {
        const short = counts.slice(0, op.count).reduce((sum, p) => sum + p, 0);
        if (short > 0) {
          const name = op.type === 'stack' ? '山札盛り' : '逆圧縮';
          const kind = op.type === 'stack' ? target(op) : '非CX';
          shortages.push(position(op.after) + 'の' + name + 'で、控え室の' + kind + 'が'
            + op.count + '枚に足りない確率 ' + pct(short) + '。');
        }
      }
      const row = document.createElement('p');
      const title = document.createElement('strong');
      title.textContent = position(op.after) + '　' + describe(op);
      const summary = ['到達 ' + pct(reached)];
      if (op.type === 'mill') summary.push('追加発生 ' + pct(counts.slice(1).reduce((a, p) => a + p, 0)));
      const values = counts.flatMap((p, x) => p ? [x + '枚 ' + pct(p)] : []);
      row.append(title, document.createElement('br'), summary.join(' ／ '));
      if (values.length) row.append(document.createElement('br'),
        (op.type === 'mill' ? target(op) + '落下' : '移動') + '　' + values.join('・'));
      area.append(row);
    });
    if (shortages.length) {
      notice.textContent = shortages.join(' ') + ' ある分だけ移動しました。';
      notice.hidden = false;
    }
  }

  function setup(read, save) {
    const dialog = $('option-editor');
    const strip = $('hits');
    const tabs = [...dialog.querySelectorAll('[data-type]')];
    let edit, type, pinch;
    function setNumbers(id, min, max, value, label) {
      const field = $(id);
      field.replaceChildren(...Array.from({ length: max - min + 1 }, (_, i) =>
        new Option(label(min + i), String(min + i))));
      field.value = Math.max(min, Math.min(max, value));
    }
    function draft() {
      const op = { after: +$('op-after').value, type, count: +$('op-count').value };
      if (type === 'return') op.mode = $('op-return').value;
      else op.target = $('op-target').value;
      if (type === 'mill') {
        op.from = $('op-from').value;
        op.mode = $('op-mode').value;
        if (op.mode !== 'x') op.damage = +$('op-damage').value;
      }
      return op;
    }
    function sync() {
      const mill = type === 'mill', back = type === 'return';
      const leave = back && $('op-return').value === 'leaveCX';
      const capped = leave || type === 'stack' && $('op-target').value === 'cx';
      for (const tab of tabs) tab.setAttribute('aria-pressed', String(tab.dataset.type === type));
      for (const [id, show] of Object.entries({ from: mill, target: !back, mode: mill,
        damage: mill && $('op-mode').value !== 'x', return: back })) {
        $('op-' + id).parentElement.hidden = !show;
      }
      $('op-count-label').textContent = mill ? '落とす枚数' : !back ? '盛る枚数' : leave ? '残すCX' : '戻す非CX';
      $('op-target-label').textContent = mill ? '数える対象' : '盛るカード';
      const min = leave ? 0 : 1, max = capped ? 8 : 50;
      if ($('op-count').length !== max - min + 1)
        setNumbers('op-count', min, max, +$('op-count').value, i => i + '枚');
      const op = draft();
      $('op-preview').textContent = position(op.after) + '　' + describe(op);
      $('op-hint').textContent = mill
        ? 'Xは落ちた対象の枚数です。先行バーンは通常の打点欄に入れます。直前の打点がキャンセルされても落下します。'
        : (back ? (leave ? '残すCX以外をすべて戻します。' : '') + '山札全体をシャッフルし、盛った順番も消えます。'
          : '後から盛ったカードが一番上になります。') + '解決時の控え室にある分だけ移します。';
      const { options } = read();
      const same = edit !== -1 && options[edit].after === op.after;
      $('op-prev').disabled = !same || options[edit - 1]?.after !== op.after;
      $('op-next').disabled = !same || options[edit + 1]?.after !== op.after;
      $('op-copy').disabled = options.length >= WsEngine.WS_MAX_OPTIONS;
    }
    function show(after, index = -1, initial) {
      const { count, hits, options } = read();
      if (index < 0 && options.length >= WsEngine.WS_MAX_OPTIONS) return;
      edit = index;
      const op = initial || options[edit] || {};
      type = op.type || 'mill';
      $('option-title').textContent = edit < 0 ? 'オプションを追加' : 'オプションを編集';
      $('op-save').textContent = edit < 0 ? '追加する' : '変更を保存';
      $('op-tools').hidden = edit < 0;
      setNumbers('op-after', 0, count, after, n => n ? n + '回目（' + hits[n-1] + '点）の後' : position(0));
      setNumbers('op-damage', 1, 10, op.damage ?? 1, n => n + '点');
      setNumbers('op-count', 0, 50, op.count ?? 3, n => n + '枚');
      $('op-target').value = op.target || 'cx';
      $('op-from').value = op.from || 'bottom';
      $('op-mode').value = type === 'mill' && op.mode ? op.mode : 'check';
      $('op-return').value = type === 'return' ? op.mode : 'fixed';
      sync();
      if (!dialog.open) dialog.showModal();
      dialog.scrollTop = 0;
    }
    function commit(action) {
      const ops = read().options.slice();
      const op = draft();
      if (action === 'delete') ops.splice(edit, 1);
      else if (edit < 0) ops.push(op);
      else {
        const moved = ops[edit].after !== op.after;
        ops.splice(edit, 1);
        ops.splice(moved ? ops.length : edit + action, 0, op);
      }
      ops.sort((a, b) => a.after - b.after);
      WsEngine.validateOptions(ops, WsEngine.WS_MAX_HITS);
      dialog.close();
      save(ops, ops.indexOf(op));
    }
    for (const tab of tabs) tab.onclick = () => {
      if (type === tab.dataset.type) return;
      type = tab.dataset.type;
      $('op-target').value = type === 'stack' ? 'nonCX' : 'cx';
      $('op-count').value = type === 'stack' ? '1' : '3';
      sync();
    };
    $('option-form').onchange = sync;
    $('option-form').onsubmit = event => { event.preventDefault(); commit(0); };
    $('op-delete').onclick = () => commit('delete');
    $('op-prev').onclick = () => commit(-1);
    $('op-next').onclick = () => commit(1);
    $('op-copy').onclick = () => show(draft().after, -1, draft());
    $('option-cancel').onclick = () => dialog.close();
    $('option-add').onclick = () => show(1);

    // Local two-finger spread. Keep one-finger horizontal scrolling and
    // browser zoom outside the strip. The button also works with a keyboard.
    strip.addEventListener('touchstart', e => {
      pinch = null;
      if (e.touches.length !== 2 || dialog.open || $('option-add').disabled) return;
      const [a, b] = e.touches;
      const middle = (a.clientX + b.clientX) / 2;
      const after = [...strip.querySelectorAll('.hit')].filter(el => {
        const rect = el.getBoundingClientRect();
        return rect.left + rect.width / 2 < middle;
      }).length;
      pinch = { after, distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) };
      if (e.cancelable) e.preventDefault();
    }, { passive: false });
    strip.addEventListener('touchmove', e => {
      if (!pinch || e.touches.length !== 2) return;
      if (e.cancelable) e.preventDefault();
      const [a, b] = e.touches;
      if (Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) >= pinch.distance + 25) {
        show(pinch.after);
        pinch = null;
      }
    }, { passive: false });
    for (const event of ['touchend', 'touchcancel']) strip.addEventListener(event, () => { pinch = null; });

    return function chip(op, i) {
      const button = document.createElement('button');
      const [title, detail] = labels(op);
      const small = document.createElement('small');
      small.textContent = detail;
      button.className = 'effect-chip';
      button.dataset.type = op.type;
      button.type = 'button';
      button.setAttribute('aria-label', position(op.after) + ' ' + describe(op) + 'を編集');
      button.setAttribute('aria-haspopup', 'dialog');
      button.append(title, small);
      button.onclick = () => show(op.after, i);
      return button;
    };
  }
  return { setup, sequence, breakdown };
})();
