// Single-use layout for the screenshot page. All probabilities, tables and
// bars are the original PWA's rendered DOM, including its rounding and notes.
(id) => {
  const input = WsRequest.decode(location.hash);
  const dialog = $('magic-analysis');
  if (dialog.open !== Boolean(input.magic) || !$('refresh-error').hidden ||
      (dialog.open && !$('analysis-error').hidden) || !$('dist').childElementCount)
    throw new Error('共有条件を描画できませんでした。');

  function line(className, text) {
    const p = document.createElement('p');
    p.className = className;
    p.textContent = text;
    return p;
  }

  const main = document.querySelector('main');
  const header = main.querySelector('header');
  header.append(line('case-id', id));
  const deck = $('deck').closest('.line');
  const hits = $('hits-summary');
  hits.hidden = false;
  const conditions = ['リフレッシュ ' + $('refresh-state').textContent];
  if (WsEngine.usesWaiting(input)) {
    conditions.push('控え室 CX ' + $('waitingCX').value + ' / ' + $('waiting').value + '枚',
      'クロック内CX ' + $('clockCX').value + '枚');
  }
  if (input.magic) {
    conditions.push('ストック ' + $('analysis-stock').value + '枚（元CX ' + $('analysis-cx').value + '枚）');
  }
  const summary = line('conditions', '');
  for (const condition of conditions) {
    const field = document.createElement('span');
    field.textContent = condition;
    summary.append(field);
  }
  const panels = [];
  if (input.magic) {
    dialog.close();
    header.querySelector('h1').textContent += '　魔石分析';
    // Keep the two long sensitivity sweeps in the interactive view and JSON.
    for (const key of ['result', 'dist', 'branch']) {
      const panel = $('analysis-' + key + '-title').closest('details');
      panel.open = true;
      panels.push(panel);
    }
  } else {
    if (!input.withRefresh) {
      $('kill').textContent = $('dist').lastElementChild.querySelector('.pct').textContent;
      $('refresh-result').hidden = false;
    }
    $('unknown').hidden = false;
    panels.push($('refresh-result'), $('start').parentElement, $('dist'), $('unknown'));
  }
  main.replaceChildren(header, main.querySelector('.board-steppers'), $('clock'), deck,
    hits, summary, ...panels,
    line('version', 'WS 山札計算機　·　Engine ' + WsEngine.ENGINE_VERSION));
};
