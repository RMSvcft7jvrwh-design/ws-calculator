"""Render the local PWA for ws-cli --images. Requires Python Playwright."""
import json
import os
from pathlib import Path
import sys

from playwright.sync_api import sync_playwright

TOOLS = Path(__file__).resolve().parent
INDEX = (TOOLS.parent / 'index.html').as_uri()


def render(jobs):
    layout = (TOOLS / 'print.js').read_text(encoding='utf-8')
    with sync_playwright() as pw:
        browser = getattr(pw, os.getenv('BROWSER', 'chromium')).launch(
            executable_path=os.getenv('BROWSER_EXECUTABLE'))
        context = browser.new_context(viewport={'width': 640, 'height': 1100},
                                      device_scale_factor=2, locale='ja-JP',
                                      reduced_motion='reduce', service_workers='block')
        # The share URL's host is never visited. WebKit needs file:// navigation
        # even when disconnected, so block network requests at the route level.
        context.route('http*://**/*', lambda route: route.abort())
        for job in jobs:
            page = context.new_page()
            try:
                page.goto(INDEX + job['hash'])
                page.add_style_tag(path=TOOLS / 'print.css')
                page.evaluate(layout, job['id'])
                page.evaluate('document.fonts.ready')
                target = Path(job['path'])
                target.parent.mkdir(parents=True, exist_ok=True)
                page.locator('body').screenshot(path=target, animations='disabled')
            finally:
                page.close()
        browser.close()


if __name__ == '__main__':
    try:
        render(json.load(sys.stdin))
    except Exception as exc:
        sys.exit(str(exc))
