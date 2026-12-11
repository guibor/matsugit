"""Apply, undo, and cancel contextual edits against an isolated unsaved draft."""
import json
import os
from pathlib import Path
import subprocess
import time
from playwright.sync_api import sync_playwright

root=Path(__file__).resolve().parents[2]
host=subprocess.Popen(['node',str(root/'codex-plugin/tests/browser-host.mjs')],stdout=subprocess.PIPE,text=True,
    env=dict(os.environ,MATSUGIT_SHOWCASE_SOURCE=str(root/'skills/matsugit/assets/evidence.md'),MATSUGIT_TEST_CHAT='standard'))
try:
    ready=json.loads(host.stdout.readline())
    file=Path(ready['source'])
    original=file.read_text()
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.getenv('PLAYWRIGHT_CHROMIUM_EXECUTABLE'))
        page=browser.new_page(viewport={'width':1400,'height':840})
        errors=[]
        page.on('pageerror',lambda err: errors.append(str(err)))
        page.goto(f'http://127.0.0.1:{ready["port"]}')
        frame=page.frames[1]
        def wait(expr):
            for _ in range(600):
                if frame.evaluate(expr): return
                time.sleep(.2)
            raise AssertionError((expr,errors,frame.locator('body').inner_text()[-500:]))
        wait('!!window.matsugitWorkspace?.state.rendered')
        frame.locator('[data-format="slides"]').click()
        wait('!!matsugitWorkspace.state.rendered.slides && !matsugitWorkspace.state.rendering')
        def select(text):
            frame.evaluate('''s=>{const e=matsugitWorkspace.editor,p=e.state.doc.toString().indexOf(s);
              e.dispatch({selection:{anchor:p,head:p+s.length},scrollIntoView:true}); e.focus()}''',text)
        def draft():
            return frame.evaluate('matsugitWorkspace.editor.state.doc.toString()')
        select('The second station')
        frame.locator('.selection-tools [aria-label="Explain"]').click(timeout=6000)
        dlg=frame.locator('.reading-tools')
        dlg.locator('input').fill('This is the second line.')
        dlg.locator('select').select_option(label='How the trial was measured')
        dlg.get_by_text('Add explanation').click()
        assert '[The second station](#method "This is the second line."){.evidence}' in draft(),draft()[:350]
        frame.locator('#undo').click()
        assert draft()==original
        select('The second station')
        frame.locator('.selection-tools [aria-label="Comment"]').click()
        dlg.locator('textarea').fill('Verify the temperature.')
        dlg.get_by_text('Add comment').click()
        assert 'Verify the temperature.' in draft()
        frame.locator('#undo').click()
        assert draft()==original
        wait('matsugitWorkspace.state.revisions.slides===matsugitWorkspace.state.revision')
        frame.locator('#check-status').click()
        frame.locator('#compare-layouts').click()
        item=dlg.get_by_role('button',name='Apply Two columns')
        wait("Array.from(document.querySelectorAll('.layout-options small')).every(el=>el.textContent!=='Rendering')")
        if os.getenv('MATSUGIT_EVIDENCE_SHOTS'):
            page.wait_for_timeout(2200)
            page.screenshot(path=os.environ['MATSUGIT_EVIDENCE_SHOTS']+'/compare.png')
        item.click(timeout=10000)
        assert '## Trial results need a second look {#results .ff-recompose}' in draft()
        frame.locator('#undo').click()
        assert draft()==original
        assert file.read_text()==original
        assert not errors,errors
        browser.close()
finally:
    host.terminate()
    host.wait(timeout=20)
