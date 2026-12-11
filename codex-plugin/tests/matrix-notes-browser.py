"""Verify split continuity, readability and hover/focus/tap on actual HTML."""
import os
from pathlib import Path
import subprocess
import tempfile
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[2]
source = root / 'skills/matsugit/assets/matrix-clinic.md'
with tempfile.TemporaryDirectory() as temp, sync_playwright() as pw:
    out = Path(os.environ.get('MATSUGIT_CLINIC_OUTPUT', temp))
    if 'MATSUGIT_CLINIC_OUTPUT' not in os.environ:
        subprocess.run([root/'bin/matsugit','render',source,'--output',out,'--theme','default'], check=True)
    browser = pw.chromium.launch(executable_path=os.getenv('PLAYWRIGHT_CHROMIUM_EXECUTABLE'))
    for width in (1280, 800):
        page = browser.new_page(viewport={'width':width,'height':720}, has_touch=True)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        for slides in (False, True):
            page.goto((out / ('slides.html' if slides else 'index.html')).as_uri())
            if slides:
                page.wait_for_function('window.Reveal?.isReady()')
                if width == 1280 and os.getenv('MATSUGIT_CLINIC_SHOTS'):
                    for i in (0,1):
                        page.evaluate('i=>Reveal.slide(i)',i)
                        page.evaluate('document.fonts.ready')
                        page.wait_for_function('!document.getAnimations().some(a=>a.playState==="running")',timeout=8000)
                        page.locator('.reveal').screenshot(path=str(Path(os.environ['MATSUGIT_CLINIC_SHOTS'])/f'clinic-{i}.png'))
                assert page.locator('section .ff-prose-matrix').count() == 2
                for i in (2,3):
                    page.evaluate('i => Reveal.slide(i)',i)
                    table = page.locator('section.present table')
                    assert table.locator('tbody tr').count() == 2
                    assert table.locator('thead th').all_text_contents() == ['Capability','First station','Second station']
                    widths = table.evaluate('t=>Array.from(t.tHead.rows[0].cells,c=>c.offsetWidth/t.offsetWidth)')
                    assert .18 <= widths[0] < .35 and widths[2] >= widths[1], widths
                    assert table.evaluate('t=>[...t.querySelectorAll("td,th")].every(c=>c.scrollWidth<=c.clientWidth+1)')
                page.evaluate('Reveal.slide(4)')
            else:
                assert page.locator('main table tbody tr').count() == 4
                assert not page.locator('.ff-prose-matrix').count()
            term = page.locator('span.hover-note').last
            term.scroll_into_view_if_needed()
            page.wait_for_function("document.querySelector('span.hover-note[data-ff-note]')")
            print(width, 'slides' if slides else 'document',term.evaluate('e=>e.outerHTML'), flush=True)
            term.hover()
            tip = page.get_by_role('tooltip')
            assert 'same mix' in tip.inner_text(timeout=4000), errors
            assert term.get_attribute('aria-describedby') == tip.get_attribute('id')
            geometry = tip.bounding_box()
            assert 0 <= geometry['x'] and geometry['x'] + geometry['width'] <= width
            page.keyboard.press('Escape')
            assert tip.count() == 0
            term.focus()
            assert tip.is_visible()
            page.keyboard.press('Escape')
            term.tap()
            assert tip.is_visible()
            if slides:
                assert page.evaluate('Reveal.getIndices().h') == 4
            page.keyboard.press('Escape')
        assert not errors, errors
        page.close()
    browser.close()
