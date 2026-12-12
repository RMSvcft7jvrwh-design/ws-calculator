#!/usr/bin/env node
'use strict';

const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { spawnSync } = require('node:child_process');
const { parseArgs } = require('node:util');
const { ENGINE_VERSION, evaluateDamage, analyzeMagic } = require('./ws-engine.js');
const { normalize, encode } = require('./ws-request.js');

const PAGES = 'https://rmsvcft7jvrwh-design.github.io/ws-calculator/';

function run(request, baseUrl = PAGES) {
  const base = new URL(baseUrl);
  if (!['https:', 'http:', 'file:'].includes(base.protocol) || base.username || base.password)
    throw new TypeError('--base-url には認証情報を含まない HTTP(S) または file URL を指定してください。');

  const inputs = Array.isArray(request) ? request : [request];
  if (!inputs.length) throw new TypeError('少なくとも1件の条件が必要です。');
  const ids = new Set();
  // Validate the entire batch before doing any costly calculations or writing files.
  const cases = inputs.map((item, i) => {
    try {
      if (!item || typeof item !== 'object' || Array.isArray(item)) throw new TypeError('条件はオブジェクトです。');
      const { id = String(i + 1), ...raw } = item;
      if (typeof id !== 'string' || !id.trim() || id.length > 80 || /[\u0000-\u001f]/.test(id) || ids.has(id))
        throw new TypeError('id は重複のない1〜80文字の文字列にしてください。');
      ids.add(id);
      const input = normalize(raw);
      base.hash = encode(input);
      return { id, input, shareUrl: base.href };
    } catch (error) {
      throw new TypeError(`cases[${i}]: ${error.message}`);
    }
  });

  for (const entry of cases) {
    const { magic, ...board } = entry.input;
    if (magic) {
      entry.magic = analyzeMagic(board, magic.stock, magic.stockCX);
      entry.result = entry.magic.after;
    } else {
      entry.result = evaluateDamage(board);
    }
  }

  const report = { schemaVersion: 1, engineVersion: ENGINE_VERSION, cases };
  if (cases.length > 1) {
    const baseline = cases[0].result;
    report.comparison = {
      baselineId: cases[0].id,
      rows: cases.map(({ id, result }) => ({
        id, kill: result.kill, unknown: result.unknown,
        killDeltaPoints: 100 * (result.kill - baseline.kill),
        unknownDeltaPoints: 100 * (result.unknown - baseline.unknown),
        partial: baseline.unknown > 0 || result.unknown > 0
      }))
    };
  }
  return report;
}

function capture(report, directory) {
  const jobs = report.cases.map((entry, i) => {
    entry.image = join(directory, String(i + 1).padStart(3, '0') + '.png');
    return { id: entry.id, hash: new URL(entry.shareUrl).hash, path: entry.image };
  });
  const python = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  const rendered = spawnSync(python, [join(__dirname, 'tools/render.py')], {
    input: JSON.stringify(jobs), encoding: 'utf8'
  });
  if (rendered.error) throw rendered.error;
  if (rendered.status !== 0) throw new Error(rendered.stderr.trim() || 'PNG出力に失敗しました。');
}

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      'base-url': { type: 'string' },
      images: { type: 'string' },
      help: { type: 'boolean', short: 'h' }
    }
  });
  if (values.help) {
    console.log('node ws-cli.cjs [条件.json|-] [--images 出力先] [--base-url URL]\n' +
      '単一条件または条件の配列をファイルか標準入力から読み、結果をJSONで標準出力に返します。');
    return;
  }
  if (positionals.length > 1 || values.images === '') throw new TypeError('引数を確認してください。--help で使い方を表示できます。');
  const [source = '-'] = positionals;
  const request = JSON.parse(readFileSync(source === '-' ? 0 : source, 'utf8').replace(/^\uFEFF/, ''));
  const report = run(request, values['base-url']);
  if (values.images) capture(report, values.images);
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    process.stderr.write(JSON.stringify({ error: error.message }) + '\n');
    process.exitCode = 1;
  }
}
module.exports = { run };
