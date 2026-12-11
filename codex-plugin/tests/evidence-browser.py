"""One synthetic brief, two interactive views, no remote resources."""
from pathlib import Path
import os
import subprocess
import tempfile
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[2]
with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
    out = Path(os.getenv('MATSUGIT_EVIDENCE_RENDER',tmp))
    if out == Path(tmp):
        subprocess.run([root/'bin/matsugit','render',root/'skills/matsugit/assets/evidence.md',
                        '--theme','default','--output',out],check=True)
    browser = pw.chromium.launch(executable_path=os.getenv('PLAYWRIGHT_CHROMIUM_EXECUTABLE'))
    for width in (1280,390):
        for slides in (False,True):
            print('Checking',width,slides,flush=True)
            page = browser.new_page(viewport={'width':width,'height':760},has_touch=True)
            page.set_default_timeout(6000)
            errors=[]
            page.on('pageerror',lambda err: errors.append(str(err)))
            page.goto((out/('slides.html' if slides else 'index.html')).as_uri())
            if slides:
                page.wait_for_function('Reveal.isReady()')
                page.evaluate("Reveal.configure({transition:'none',scrollActivationWidth:null});Reveal.toggleScrollView?.(false)")
            link=page.locator('a.evidence').first
            link.hover()
            assert 'Seven minutes' in page.get_by_role('tooltip').inner_text()
            link.tap()
            dlg=page.locator('.ff-reader')
            assert '18 minutes' in dlg.inner_text()
            assert dlg.locator('[id]').count()==0
            assert dlg.evaluate('d=>d.scrollWidth<=d.clientWidth+1')
            if os.getenv('MATSUGIT_EVIDENCE_SHOTS'):
                page.screenshot(path=f'{os.environ["MATSUGIT_EVIDENCE_SHOTS"]}/panel-{width}-{slides}.png')
            page.keyboard.press('Escape')
            dlg.wait_for(state='hidden')
            link.click()
            dlg.get_by_text('Go to source').click()
            if slides:
                page.wait_for_function("Reveal.getCurrentSlide().id==='method'")
                assert page.locator('#method .ff-diff-row').count()==2, page.locator('#method').evaluate_all("els=>els.map(el=>el.outerHTML.slice(0,1400))")
            else:
                assert not page.locator('.ff-condensed,.ff-diff-row').count()
            page.locator('.ff-reader-tools button').first.click()
            if slides:
                page.wait_for_function("Reveal.getCurrentSlide().id==='results'")
            page.locator('.ff-reader-tools button').last.click()
            dlg.get_by_text('Glossary').click()
            assert 'matched trial' in dlg.inner_text()
            dlg.locator('input').fill('mix of samples')
            dlg.locator('input').press('Enter')
            dlg.wait_for(state='hidden')
            if slides:
                page.wait_for_function("Reveal.getCurrentSlide().id==='checks'")
                page.locator('#checks .ff-expand').first.click()
                assert 'joined yesterday' in dlg.inner_text()
                dlg.get_by_text('Close').click()
                page.emulate_media(media='print')
                assert page.locator('#checks .ff-expand').first.is_hidden()
                assert 'joined yesterday' in page.locator('#checks table').inner_text()
            assert not errors,errors
            page.close()
    browser.close()
