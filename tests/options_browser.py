"""Exercise the actual editor after the service worker has lost its network."""
import os
from pathlib import Path
from playwright.sync_api import expect

from research_browser import change_hash


def check_options(context, url):
    page = context.new_page()
    errors = []
    page.on('pageerror', lambda exc: errors.append(str(exc)))
    page.goto(url + 'index.html')
    get = page.locator
    page.set_default_timeout(6000)

    def snap(name):
        if os.getenv('WS_SCREENSHOTS'):
            folder = Path(os.environ['WS_SCREENSHOTS'])
            folder.mkdir(exist_ok=True, parents=True)
            page.screenshot(path=folder / (name + '.png'), full_page=not get('#option-editor').is_visible())

    def fits():
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        if get('#option-editor').is_visible():
            assert get('#option-editor').evaluate('e => e.scrollWidth <= e.clientWidth')

    get('#reset').tap()
    get('#count').select_option('2')
    get('#hits select').first.select_option('1')
    get('#hits select').last.select_option('3')
    for width in (320, 390):
        page.set_viewport_size({'width': width, 'height': 844})
        fits()
        get('#option-add').tap()
        fits()
        snap('add-' + str(width))
        get('#option-cancel').tap()

    # Synthetic two-finger events exercise routing on both browser engines.
    get('#hits').evaluate("""el => {
        const [a,b] = [...el.querySelectorAll('.hit')].map(node => node.getBoundingClientRect());
        const x = (a.right + b.left) / 2;
        for (const [type, delta] of [['touchstart', 16], ['touchmove', 38], ['touchend', 0]]) {
          const e = new Event(type, {bubbles:true, cancelable:true});
          Object.defineProperty(e, 'touches', {value: [-1,1].map(sign => ({clientX:x+sign*delta, clientY:a.top}))});
          el.dispatchEvent(e);
        }
    }""")
    expect(get('#option-editor')).to_be_visible()
    expect(get('#op-after')).to_have_value('1')
    get('#op-count').select_option('2')
    get('#op-save').tap()
    chips = get('.effect-chip')
    expect(chips).to_have_count(1)
    expect(get('#kill')).to_be_visible()
    expect(get('#refresh-fields')).to_be_hidden()
    get('#option-stats summary').tap()
    expect(get('#option-breakdown')).to_contain_text('追加発生')
    chips.first.tap()
    get('#op-mode').select_option('x')
    expect(get('#op-damage')).to_be_hidden()
    get('#op-save').tap()
    chips.first.tap()
    get('#op-mode').select_option('repeat')
    get('#op-damage').select_option('2')
    get('#op-save').tap()
    chips.first.tap()
    get('#op-copy').tap()
    get('#op-after').select_option('2')
    get('#op-save').tap()
    expect(chips).to_have_count(2)
    get('#count').select_option('1')
    expect(chips).to_have_count(1)
    get('#op-paused').tap()
    expect(chips).to_have_count(2)
    get('#option-add').tap()
    get('.op-tabs [data-type=stack]').tap()
    expect(get('#op-target')).to_have_value('nonCX')
    get('#op-save').tap()
    expect(get('#refresh')).not_to_be_checked()
    expect(get('#refresh-fields')).to_be_visible()
    get('#waiting').fill('8')
    chips.nth(1).tap()
    get('#op-prev').tap()
    expect(chips.first).to_contain_text('山札盛り')
    get('#option-add').tap()
    get('.op-tabs [data-type=return]').tap()
    get('#op-return').select_option('leaveCX')
    get('#op-count').select_option('0')
    get('#op-after').select_option('0')
    fits()
    get('#op-save').tap()
    expect(chips.first).to_contain_text('逆圧縮')
    expect(get('#op-shortage')).to_contain_text('足りない確率 100.00%')
    expect(chips).to_have_count(4)
    fits()
    snap('ordered')
    state = page.evaluate('({...localStorage})')
    page.reload()
    expect(chips).to_have_count(4)
    expect(get('#waiting')).to_have_value('8')
    get('#hits-collapse').tap()
    expect(get('#hits-summary')).to_contain_text('山札盛り')
    fits()
    get('#hits-collapse').tap()
    get('#magic summary').first.tap()
    get('#magic-compare').tap()
    expect(get('#analysis-context')).to_contain_text('逆圧縮')
    expect(get('#analysis-refresh-fields')).to_be_visible()
    expect(get('#analysis-results')).to_be_visible()
    get('#analysis-close').tap()
    change_hash(page, '#ws-v2=3-6/6-3/0/o0b2ck1')
    expect(get('#kill')).to_have_text('45.00%')
    expect(get('#op-shortage')).to_be_hidden()
    expect(chips).to_have_count(1)
    chips.first.tap()
    get('#op-delete').tap()
    expect(chips).to_have_count(0)
    assert page.evaluate('({...localStorage})') == state
    get('#share-exit').tap()
    expect(chips).to_have_count(4)
    change_hash(page, '#million-v1=no')
    expect(chips).to_have_count(0)
    expect(get('#option-stats')).to_be_hidden()
    expect(get('#count')).to_have_value('9')
    get('#reset').tap()
    get('#count').select_option('20')
    get('#hits-collapse').tap()
    for width in (320, 375, 390, 414):
        page.set_viewport_size({'width': width, 'height': 700})
        fits()
    assert not errors, errors
    page.close()
    print('Offline ordered options, simulated spread, undo count change, magic, isolation and Million: PASS')
