"""Mobile viewport, input and real Service Worker offline regression.

Requires Playwright and its Chromium browser (or BROWSER=webkit).
Run from the repository with: python3 tests/browser.py
"""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
import re
from pathlib import Path
import ssl
import socket
import statistics
import subprocess
import tempfile
from threading import Event, Thread

from playwright.sync_api import sync_playwright, expect

from research_browser import check_images, check_research
from options_browser import check_options


network_down = Event()


class Quiet(SimpleHTTPRequestHandler):
    def do_GET(self):
        if network_down.is_set():
            # Drop transport instead of returning an HTTP error. This also
            # works in WebKit builds whose offline emulation blocks navigations
            # before their Service Worker sees them.
            try:
                self.connection.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass
            self.close_connection = True
            return
        super().do_GET()

    def log_message(self, *args):
        pass


def run(url):
    with sync_playwright() as playwright:
        browser_type = os.getenv('BROWSER', 'chromium')
        flags = ['--ignore-certificate-errors', '--no-sandbox'] if browser_type == 'chromium' else []
        browser = getattr(playwright, browser_type).launch(args=flags, executable_path=os.getenv('BROWSER_EXECUTABLE'))
        context = browser.new_context(**playwright.devices['iPhone 14'],
                                      ignore_https_errors=True, service_workers='allow')
        page = context.new_page()
        errors = []
        page.on('pageerror', lambda exc: errors.append(str(exc)))
        page.goto(url)
        expect(page.locator('#start')).to_have_text('開始：1-4')
        expect(page.locator('#count')).to_have_value('3')
        expect(page.locator('#hits select')).to_have_count(3)
        expect(page.locator('#dist .pct')).to_have_text(['54.72%', '45.28%', '0.00%', '0.00%'])
        expect(page.locator('#refresh-fields')).to_be_hidden()
        expect(page.locator('#refresh-collapse')).to_be_hidden()
        expect(page.get_by_role('switch',name='リフレッシュ考慮')).not_to_be_checked()
        expect(page.locator('#refresh-state')).to_have_text('OFF')
        expect(page.locator('#refresh-result')).to_be_hidden()

        dec, inc = page.locator('#cx-minus'), page.locator('#cx-plus')
        expect(inc).to_be_disabled()
        for _ in range(8):
            dec.tap()
        expect(dec).to_be_disabled()
        expect(page.locator('#co')).to_have_text('0')
        inc.tap()
        expect(page.locator('#deck')).to_have_text('1/26')
        page.locator('#reset').tap()

        # Real tap uses the portrait card controls, not just select values.
        lv_minus, lv_plus = page.locator('#lv-minus'), page.locator('#lv-plus')
        ck_minus, ck_plus = page.locator('#ck-minus'), page.locator('#ck-plus')
        lv_minus.tap()
        expect(lv_minus).to_be_disabled()
        for _ in range(3):
            lv_plus.tap()
        expect(lv_plus).to_be_disabled()
        expect(page.locator('#lv')).to_have_text('Lv.3')
        expect(page.locator('#ck')).to_have_text('4')
        for _ in range(4):
            ck_minus.tap()
        expect(ck_minus).to_be_disabled()
        expect(page.locator('#clock button.on')).to_have_count(0)
        for _ in range(5):
            ck_plus.tap()
        expect(page.locator('#clock button.on')).to_have_count(5)
        page.locator('#clock button').nth(5).tap()
        expect(page.locator('#start')).to_have_text('開始：3-6')
        expect(ck_plus).to_be_disabled()
        expect(page.locator('#ck')).to_have_text('6')
        for width in [390,320]:
            page.set_viewport_size({'width':width,'height':844})
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        page.select_option('#count', '1')
        page.get_by_label('1回目の打点', exact=True).select_option('1')
        expect(page.locator('#dist .pct').last).to_have_text('69.23%')
        off = page.locator('#dist').inner_text()
        page.check('#refresh')
        expect(page.locator('#refresh-fields')).to_be_visible()
        page.fill('#waitingCX', '1')
        expect(page.locator('#refresh-error')).to_be_visible()
        expect(page.locator('#refresh-result')).to_be_hidden()
        page.fill('#waiting', '8')
        page.fill('#waitingCX', '0')
        page.locator('#n').evaluate("(el) => { el.value = '1'; el.dispatchEvent(new Event('input')); }")
        expect(page.locator('#co')).to_have_text('1')
        expect(page.locator('#cx-plus')).to_be_disabled()
        expect(page.locator('#kill')).to_have_text('100.00%')
        expect(page.locator('#unknown')).to_have_text('未計算率：0.00%')
        page.uncheck('#refresh')
        expect(page.locator('#unknown')).to_have_text('リフ未計算：100.00%（各確率は下限）')
        assert off.endswith('69.23%')
        page.check('#refresh')
        expect(page.locator('#kill')).to_have_text('100.00%')

        fold = page.locator('#refresh-collapse')
        expect(fold).to_have_attribute('aria-expanded','true')
        page.locator('#waiting').focus()
        fold.tap()
        expect(fold).to_have_attribute('aria-expanded','false')
        expect(page.locator('#refresh-fields')).to_be_hidden()
        expect(page.locator('#refresh')).to_be_checked()
        expect(page.locator('#refresh-state')).to_have_text('ON')
        expect(page.locator('#kill')).to_have_text('100.00%')
        fold.tap()
        expect(page.locator('#waiting')).to_have_value('8')
        expect(page.locator('#refresh-fields')).to_be_visible()
        fold.tap()
        page.set_viewport_size({'width':320,'height':844})

        # Verify the phone-width page does not scroll horizontally.
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        page.wait_for_function("navigator.serviceWorker.controller !== null", timeout=10000)
        if browser_type == 'chromium':
            context.set_offline(True)
        else:
            network_down.set()
        # The installed manifest starts at index.html; exercise that path,
        # then reload the shared root URL in the separate window.
        page = context.new_page()
        page.on('pageerror', lambda exc: errors.append(str(exc)))
        page.goto(url + 'index.html')
        page.goto(url + '?offline=1')
        expect(page.locator('#refresh')).to_be_checked()
        expect(page.locator('#refresh-fields')).to_be_hidden()
        expect(page.locator('#refresh-collapse')).to_have_attribute('aria-expanded','false')
        expect(page.locator('#kill')).to_have_text('100.00%')
        page.get_by_text('魔石ガチャ',exact=True).tap()
        page.locator('#magic-compare').tap()
        expect(page.locator('#magic-analysis')).to_be_visible()
        expect(page.locator('#analysis-before')).to_have_text('100.00%')
        expect(page.locator('#analysis-after')).to_have_text('100.00%')
        expect(page.locator('#analysis-refresh')).to_be_checked()
        page.fill('#analysis-stock','1')
        expect(page.locator('#analysis-after')).to_have_text('100.00%')
        page.locator('#analysis-close').tap()
        expect(page.locator('#magic-stock')).to_have_text('0枚')
        page.locator('#magic-roll').tap()
        expect(page.locator('#magic-draw-kill')).to_have_text('キル率：100.00%')
        page.get_by_text('魔石ガチャ',exact=True).tap()
        page.locator('#ck-minus').tap()
        expect(page.locator('#ck')).to_have_text('5')
        expect(page.locator('#clock button.on')).to_have_count(5)
        expect(page.locator('#kill')).to_have_text('0.00%')
        page.locator('#cx-minus').tap()
        expect(page.locator('#co')).to_have_text('0')
        expect(page.locator('#kill')).to_have_text('100.00%')
        page.locator('#cx-plus').tap()
        expect(page.locator('#kill')).to_have_text('0.00%')
        page.uncheck('#refresh')
        expect(page.locator('#refresh-fields')).to_be_hidden()
        expect(page.locator('#kill')).to_be_hidden()
        context.set_offline(False)
        network_down.clear()
        page.locator('#reset').tap()
        expect(page.locator('#start')).to_have_text('開始：1-4')
        expect(page.locator('#count')).to_have_value('3')
        expect(page.locator('#hits select')).to_have_count(3)
        expect(page.locator('#dist .pct')).to_have_text(['54.72%', '45.28%', '0.00%', '0.00%'])
        # Verify nine slots form one locally scrolling row on iPhone, then compare a known fixture.
        page.select_option('#count','9')
        expect(page.locator('#hits select')).to_have_count(9)
        assert page.locator('#hits select').evaluate_all('els => new Set(els.map(e => e.getBoundingClientRect().top)).size') == 1
        assert page.locator('#hits').evaluate('(e) => e.scrollWidth > e.clientWidth')
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        ninth = page.get_by_label('9回目の打点', exact=True)
        ninth.scroll_into_view_if_needed()
        assert page.locator('#hits').evaluate('(e) => e.scrollLeft > 0')
        ninth.select_option('4')
        expect(ninth).to_have_value('4')
        page.locator('#lv-plus').tap()
        page.locator('#lv-plus').tap()
        page.locator('#ck-plus').tap()
        page.locator('#ck-plus').tap()
        page.select_option('#count','1')
        page.get_by_label('1回目の打点',exact=True).select_option('1')
        page.locator('#n').evaluate("(el) => { el.value = '4'; el.dispatchEvent(new Event('input')); }")
        for _ in range(3):
            page.locator('#cx-minus').tap()
        expect(page.locator('#deck')).to_have_text('1/4')
        page.get_by_text('魔石ガチャ',exact=True).tap()
        expect(page.locator('#magic-stock-cx-note')).to_have_text('0枚と仮定')
        page.locator('#magic-stock-plus').tap()
        page.locator('#magic-stock-plus').tap()
        page.locator('#magic-roll').tap()
        expect(page.locator('#magic-draw-absorb')).to_have_text(re.compile(r'^吸ったCX：[01]枚$'))
        expect(page.locator('#magic-draw-kill')).to_have_text(re.compile(r'^キル率：(75|100)\.00%$'))
        page.locator('.magic-params summary').tap()
        page.locator('#deck-collapse').tap()
        page.locator('#hits-collapse').tap()
        snapshot = """() => ({
          saved: Object.assign({}, localStorage), draw: document.querySelector('#magic-draw').innerText,
          open: [...document.querySelectorAll('main details')].map(e => e.open),
          panels: ['deck-settings','hits-settings','refresh-fields'].map(id => document.getElementById(id).hidden)
        })"""
        before = page.evaluate(snapshot)
        tab_count = len(context.pages)
        page.locator('#magic-compare').tap()
        expect(page.get_by_role('dialog',name='魔石分析')).to_be_visible()
        expect(page.locator('#analysis-close')).to_be_focused()
        assert len(context.pages) == tab_count
        assert page.locator('main #magic-comparison').count() == 0
        expect(page.locator('#analysis-before')).to_have_text('75.00%')
        expect(page.locator('#analysis-after')).to_have_text('83.33%')
        expect(page.locator('#analysis-delta')).to_have_text('+8.33')
        expect(page.locator('#analysis-unknown')).to_contain_text('リフレッシュ OFF')
        expect(page.locator('#analysis-branches')).to_be_hidden()
        page.locator('#analysis-branch-title').tap()
        expect(page.locator('#analysis-branches')).to_be_visible()
        expect(page.locator('#analysis-branches tr').nth(1).locator('td')).to_have_text(['33.33%', '100.00%', '0.00%'])
        page.locator('#analysis-stock-title').tap()
        expect(page.locator('#analysis-stock-rows tr[data-current] td').first).to_have_text('83.33%')
        page.locator('#analysis-cx-title').tap()
        expect(page.locator('#analysis-cx-rows tr').nth(1).locator('td').first).to_have_text('66.67%')
        for width in [390,320]:
            page.set_viewport_size({'width':width,'height':700})
            assert page.locator('#magic-analysis').evaluate('e => e.scrollWidth <= e.clientWidth')
        page.set_viewport_size({'width':390,'height':844})
        page.locator('#analysis-fold-all').tap()
        expect(page.locator('#analysis-fold-all')).to_have_text('すべて開く')
        expect(page.locator('#magic-analysis .analysis-fold[open]')).to_have_count(0)
        assert page.locator('#magic-analysis').evaluate('e => e.scrollHeight <= e.clientHeight')
        page.locator('#analysis-fold-all').tap()
        expect(page.locator('#magic-analysis .analysis-fold[open]')).to_have_count(6)
        page.locator('#analysis-conditions').tap()
        expect(page.locator('#analysis-stock')).to_be_hidden()
        expect(page.locator('#analysis-after')).to_have_text('83.33%')
        page.locator('#analysis-conditions').tap()
        page.fill('#analysis-cx','3')
        expect(page.locator('#analysis-error')).to_be_visible()
        expect(page.locator('#analysis-results')).to_be_hidden()
        page.fill('#analysis-cx','1')
        expect(page.locator('#analysis-after')).to_have_text('66.67%')
        page.fill('#analysis-stock','0')
        page.fill('#analysis-cx','0')
        expect(page.locator('#analysis-after')).to_have_text('75.00%')
        page.check('#analysis-refresh')
        page.fill('#analysis-waiting','10')
        expect(page.locator('#analysis-unknown')).to_contain_text('リフレッシュ ON')
        expect(page.locator('#analysis-after')).to_have_text('75.00%')
        page.locator('#analysis-stock-title').tap()
        expect(page.locator('#analysis-stock-rows')).to_be_hidden()
        page.locator('#analysis-close').tap()
        expect(page.locator('#magic-analysis')).to_be_hidden()
        expect(page.locator('#magic-compare')).to_be_focused()
        assert page.evaluate(snapshot) == before
        expect(page.locator('#magic-draw')).to_be_visible()
        page.locator('#magic-compare').tap()
        expect(page.locator('#analysis-stock-rows')).to_be_hidden()
        expect(page.locator('#analysis-stock')).to_have_value('2')
        expect(page.locator('#analysis-cx')).to_have_value('0')
        expect(page.locator('#analysis-refresh')).not_to_be_checked()
        page.keyboard.press('Escape')
        expect(page.locator('#magic-analysis')).to_be_hidden()
        assert page.evaluate(snapshot) == before

        # Close all settings, preserving a full nine-hit sequence, deck, and active refresh result.
        page.locator('#reset').tap()
        page.select_option('#count','9')
        page.locator('#presets').get_by_role('button', name='2', exact=True).tap()
        page.locator('#lv-minus').tap()
        page.check('#refresh')
        page.fill('#waiting','10')
        before = page.locator('#kill').inner_text()
        page.locator('#refresh-collapse').tap()
        page.locator('#hits-collapse').tap()
        page.locator('#deck-collapse').tap()
        expect(page.locator('#deck-settings')).to_be_hidden()
        expect(page.locator('#deck')).to_have_text('8/26')
        expect(page.locator('#hits-settings')).to_be_hidden()
        expect(page.locator('#hits-summary')).to_have_text('打点：2・2・2・2・2・2・2・2・2')
        expect(page.locator('#kill')).to_have_text(before)
        expect(page.locator('#dist .result')).to_have_count(5)
        for height in [844, 700]:
            page.set_viewport_size({'width':390,'height':height})
            sizes = page.evaluate("() => [innerWidth,innerHeight,document.documentElement.scrollWidth,document.documentElement.scrollHeight,Math.ceil(document.querySelector('main').getBoundingClientRect().bottom)]")
            print('Closed phone layout:', sizes)
            assert sizes[2] <= sizes[0] and sizes[3] <= sizes[1] and sizes[4] <= sizes[1], sizes
        page.reload()
        expect(page.locator('#deck-settings')).to_be_hidden()
        expect(page.locator('#hits-settings')).to_be_hidden()
        expect(page.locator('#refresh-fields')).to_be_hidden()
        expect(page.locator('#kill')).to_have_text(before)
        page.locator('#hits-collapse').tap()
        expect(page.locator('#hits select')).to_have_count(9)
        expect(page.get_by_label('9回目の打点',exact=True)).to_have_value('2')
        page.uncheck('#refresh')

        # Migrate an old ten-slot save without discarding its values.
        page.evaluate("""localStorage.setItem('ws-calc-v1', JSON.stringify(
          {n:26,c:0,lv:1,ck:1,count:10,hits:[1,2,3,4,5,1,2,3,4,5]}))""")
        page.reload()
        expect(page.locator('#count')).to_have_value('10')
        expect(page.get_by_label('10回目の打点', exact=True)).to_have_value('5')
        page.select_option('#count', '20')
        last = page.get_by_label('20回目の打点', exact=True)
        expect(last).to_have_value('0')
        page.locator('#presets').get_by_role('button',name='1',exact=True).tap()
        last.scroll_into_view_if_needed()
        expect(last).to_have_value('1')
        expect(page.locator('#dist .pct').last).to_have_text('100.00%')
        last.select_option('0')
        expect(page.locator('#dist .pct').last).to_have_text('0.00%')
        page.check('#refresh')
        expect(page.locator('#kill')).to_have_text('0.00%')
        last.select_option('1')
        expect(page.locator('#kill')).to_have_text('100.00%')
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        page.reload()
        expect(page.locator('#count')).to_have_value('20')
        expect(last).to_have_value('1')
        expect(page.locator('#kill')).to_have_text('100.00%')
        assert not errors, errors

        elapsed = page.evaluate("""() => {
          const run = (hits, deck=8, deckCX=2, waiting=24, waitingCX=5, level=2, clock=6, clockCX=1) => {
            const start = performance.now();
            const result = WsRefresh.calculate({level, clock, deck, deckCX, waiting, waitingCX, clockCX, hits});
            if (Math.abs(result.total - 1) > 1e-12) throw Error('mass');
            return performance.now() - start;
          };
          return {
            example: Array.from({length: 30}, () => run([2,2,2,1,3,1,3,1,3])),
            stress: Array.from({length: 15}, () => run([10,10,10,10,10,10,10,10,10,10],
                 11,4,12,3,0,3,1))
          };
        }""")
        print(f'{browser_type} mobile viewport; OFF/ON, input, offline reload and recalculation: PASS')
        for name, samples in elapsed.items():
            print(f'{name}: median {statistics.median(samples):.2f} ms; max {max(samples):.2f} ms')
        if browser_type == 'chromium':
            context.set_offline(True)
        else:
            network_down.set()
        try:
            check_research(context, url)
            check_options(context, url)
        finally:
            network_down.clear()
            browser.close()
    check_images()


if __name__ == '__main__':
    with tempfile.TemporaryDirectory() as tmp:
        cert, key = Path(tmp) / 'cert.pem', Path(tmp) / 'key.pem'
        subprocess.run(['openssl','req','-x509','-newkey','rsa:2048','-nodes','-keyout',str(key),
                        '-out',str(cert),'-days','1','-subj','/CN=localhost'],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True)
        root = Path(__file__).resolve().parents[1]
        server = ThreadingHTTPServer(('127.0.0.1', 0), partial(Quiet, directory=root))
        tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        tls.load_cert_chain(cert, key)
        server.socket = tls.wrap_socket(server.socket, server_side=True)
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            run(f'https://localhost:{server.server_port}/')
        finally:
            server.shutdown()
            server.server_close()
