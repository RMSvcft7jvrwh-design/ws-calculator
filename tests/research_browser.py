"""Cross-check the CLI against restored PWA controls, raw probabilities and rendered text."""
import json
import os
from pathlib import Path
import struct
import subprocess
import sys
import tempfile

from playwright.sync_api import expect


ROOT = Path(__file__).resolve().parents[1]


def change_hash(page, value):
    page.evaluate("""hash => new Promise(resolve => {
        addEventListener('hashchange', () => resolve(true), {once: true});
        location.hash = hash;
    })""", value)


def check_research(context, url):
    inputs = json.loads((ROOT / 'examples/research.json').read_text(encoding='utf-8'))
    inputs.extend(json.loads((ROOT / 'examples/options.json').read_text(encoding='utf-8')))
    base = dict(deck=4, deckCX=1, clock=6, level=3, hits=[1])
    inputs.extend([
        dict(base, magic=dict(stock=2, stockCX=1)),
        dict(base, level=0, clock=0, hits=[2, 3], magic=dict(stock=2, stockCX=0)),
        dict(base, deck=1, deckCX=0, withRefresh=True, waiting=0, waitingCX=0, clockCX=0),
        dict(base, deck=26, deckCX=0, level=1, clock=1, hits=[0, 10, 10] + [1] * 17),
    ])
    result = subprocess.run(['node', str(ROOT / 'ws-cli.cjs'), '--base-url', url + 'index.html?offline=1'],
                            input=json.dumps(inputs), capture_output=True, text=True, check=True)
    report = json.loads(result.stdout)
    saved = context.pages[0].evaluate('({...localStorage})')
    page = context.new_page()
    errors = []
    page.on('pageerror', lambda exc: errors.append(str(exc)))
    def fmt(probability):
        return f'{100 * probability:.2f}%'

    assert len(report['cases']) == len(inputs)
    for index, row in enumerate(report['cases']):
        if index == 0:
            page.goto(row['shareUrl'])
        else:
            change_hash(page, '#' + row['shareUrl'].split('#')[1])
        expect(page.locator('#share-status')).to_contain_text('共有条件を表示中')
        # Read the actual form controls instead of decoding the URL in the test.
        actual = page.evaluate("""() => {
          const {board,stock,cx} = magicInputs();
          const input = {...board};
          const output = {input, version: WsEngine.ENGINE_VERSION};
          if ($('magic-analysis').open) {
            input.magic = {stock, stockCX:cx};
            output.magic = analyzeMagic(board, stock, cx);
            output.result = output.magic.after;
          } else {
            output.result = renderRefresh(board.hits);
          }
          return JSON.stringify(output);
        }""")
        actual = json.loads(actual)
        assert actual['version'] == report['engineVersion']
        assert actual['input'] == row['input']
        assert actual['result'] == row['result'], (index, actual['result'], row['result'])
        assert actual.get('magic') == row.get('magic'), index
        before = row['magic']['before'] if 'magic' in row else row['result']
        level = row['input']['level']
        expect(page.locator('#dist .pct')).to_have_text([fmt(p) for p in before['dist'][level:]])
        expect(page.locator('#unknown')).to_contain_text(fmt(before['unknown']))
        if row['input']['withRefresh']:
            expect(page.locator('#kill')).to_have_text(fmt(before['kill']))
        if 'magic' in row:
            expect(page.locator('#analysis-before')).to_have_text(fmt(before['kill']))
            expect(page.locator('#analysis-after')).to_have_text(fmt(row['result']['kill']))
            expect(page.locator('#analysis-unknown')).to_contain_text('あり ' + fmt(row['result']['unknown']))
            expect(page.locator('#analysis-branches tr')).to_have_count(len(row['magic']['branches']))
            expect(page.locator('#analysis-stock')).to_have_value(str(row['input']['magic']['stock']))
            expect(page.locator('#analysis-cx')).to_have_value(str(row['input']['magic']['stockCX']))
        assert page.evaluate('({...localStorage})') == saved
    page.locator('#ck-plus').tap()
    assert page.evaluate('({...localStorage})') == saved
    change_hash(page, '#ws-v1=3-6/4-1/1/m1-8')
    expect(page.locator('#share-status')).to_contain_text('復元できません')
    assert page.evaluate('({...localStorage})') == saved
    page.locator('#share-exit').tap()
    expect(page.locator('#shared')).to_be_hidden()
    assert page.evaluate('({...localStorage})') == saved
    # Million imports must still use the original board and require explicit burns.
    change_hash(page, '#million-v1=mb')
    expect(page.locator('#million-apply')).to_be_disabled()
    page.locator('#million-burns select').select_option('3')
    page.locator('#million-apply').tap()
    expect(page.locator('#hits-summary')).to_have_text('打点：3・2・2・2・1・3・1・3・1・3')
    expect(page.locator('#magic')).to_have_attribute('open', '')
    assert not errors, errors
    page.close()
    print(f'CLI ↔ offline UI: {len(inputs)} matching cases, including full magic sweeps, saved state and Million: PASS')


def check_images():
    with tempfile.TemporaryDirectory() as dest:
        commands = ['node', str(ROOT / 'ws-cli.cjs'), str(ROOT / 'examples/research.json'),
                    '--base-url', 'https://example.invalid/', '--images', dest]
        result = subprocess.run(commands, capture_output=True, text=True, check=True,
                                env={**os.environ, 'PYTHON': sys.executable})
        cases = json.loads(result.stdout)['cases']
        assert len(cases) == 3
        for n, row in enumerate(cases, 1):
            target = Path(row['image'])
            assert target == Path(dest) / f'{n:03}.png'
            data = target.read_bytes()
            assert data.startswith(b'\x89PNG\r\n\x1a\n')
            width, height = struct.unpack('>II', data[16:24])
            assert width == 1280 and height > 800
        commands[2] = str(ROOT / 'examples/options.json')
        result = subprocess.run(commands, capture_output=True, text=True, check=True,
                                env={**os.environ, 'PYTHON': sys.executable})
        for case in json.loads(result.stdout)['cases']:
            assert Path(case['image']).is_file()
        print('Offline local PWA PNGs (v1 and v2): PASS')
