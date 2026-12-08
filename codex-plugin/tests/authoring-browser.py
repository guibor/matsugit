"""Real plugin UI: compact labels, ratio edits, wrapping, snippets and safety."""
import json
import os
import re
from pathlib import Path
import subprocess
import tempfile
import time
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
shots = Path(os.environ.get('MATSUGIT_SCREENSHOTS', tempfile.mkdtemp(prefix='ff-authoring-')))
shots.mkdir(parents=True, exist_ok=True)


def wait(frame, expression, timeout=180):
    until = time.monotonic() + timeout
    while time.monotonic() < until:
        if frame.evaluate(expression):
            return
        time.sleep(.15)
    raise AssertionError(frame.locator('body').inner_text()[-1500:])


host = subprocess.Popen(['node', str(ROOT / 'codex-plugin/tests/browser-host.mjs')],
                        env=dict(os.environ, MATSUGIT_SHOWCASE_SOURCE=str(Path(__file__).with_name('authoring-sugar.md')),
                                 MATSUGIT_TEST_OPEN_OPTIONS='{"editor":"raw"}'),
                        stdout=subprocess.PIPE, text=True)
try:
    ready = json.loads(host.stdout.readline())
    source = Path(ready['source'])
    original = source.read_text()
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get('PLAYWRIGHT_CHROMIUM_EXECUTABLE'))
        page = browser.new_page(viewport={'width': 1600, 'height': 980}, device_scale_factor=1)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto(f'http://127.0.0.1:{ready["port"]}')
        frame = page.frames[1]
        wait(frame, '!!window.matsugitWorkspace?.state.rendered')
        frame.locator('[data-format="slides"]').click()
        wait(frame, '!!matsugitWorkspace.state.rendered?.slides && !matsugitWorkspace.state.rendering')
        frame.locator('#auto').uncheck()
        def draft():
            return frame.evaluate('matsugitWorkspace.editor.state.doc.toString()')

        def set_draft(value):
            frame.evaluate('''s=>{const e=matsugitWorkspace.editor;e.dispatch({
                changes:{from:0,to:e.state.doc.length,insert:s},selection:{anchor:0}});}''',value)

        sample = '## Review {#review .ruled}\n### Claim\n\nKeep this body.\n\n## Next\n\nNext body.\n'
        for mode in ('raw','visual'):
            frame.locator('[data-editor="raw"]').click()
            set_draft(sample)
            frame.locator(f'[data-editor="{mode}"]').click()
            def on_title(command, needle='Review'):
                frame.evaluate('''needle=>{const e=matsugitWorkspace.editor;
                    e.dispatch({selection:{anchor:e.state.doc.toString().indexOf(needle)+needle.length}});
                    e.focus();}''',needle)
                page.keyboard.type(command)
                match=frame.locator('.cm-completionLabel').filter(has_text=re.compile('^'+re.escape(command.strip())+'$'))
                if command.strip()=='/show-slide':
                    match.wait_for()
                    frame.wait_for_selector('.cm-tooltip-autocomplete [aria-selected="true"]',state='visible')
                    # Completion ignores keys in the brief interval while the list appears.
                    page.wait_for_timeout(100)
                    page.keyboard.press('Enter')
                else:
                    match.click()
            on_title('/hide-slide')
            assert draft() == sample.replace('.ruled','.ruled .skip-slide'), (mode,draft())
            on_title(' /show-slide')
            assert draft() == sample, (mode,draft())
            on_title('/fold-section','Claim')
            assert '### Claim {.collapsible}' in draft()
            on_title('/takeaway')
            assert draft().startswith('## Review {#review .ruled}\n### Claim {.collapsible}'), (mode,draft(),frame.locator('#notice').inner_text())
            assert draft().index('Keep this body.') < draft().index('> [!TAKEAWAY]') < draft().index('## Next')
            assert '/takeaway' not in draft() and source.read_text()==original
            assert frame.evaluate('''() => {const e=matsugitWorkspace.editor, s=e.state.selection.main;
                return e.state.sliceDoc(s.from,s.to);}''')=='Key takeaway.'
        frame.locator('[data-editor="raw"]').click()
        set_draft(original)
        frame.locator('#compact-markup').dispatch_event('click')
        assert frame.locator('.ff-block-label').count() >= 3
        assert frame.evaluate('matsugitWorkspace.editor.state.doc.toString()') == original
        # A newcomer can edit the actual slide properties without opening Raw.
        frame.locator('[data-editor="visual"]').click()
        frame.evaluate("""() => { const e=matsugitWorkspace.editor;
          e.dispatch({selection:{anchor:e.state.doc.toString().indexOf('Keep the thinking')+2}});e.focus(); }""")
        frame.get_by_role('button',name='Slide and section actions',exact=True).click()
        frame.locator('[data-action="hide-slide"]').click()
        assert '{.skip-slide}' in frame.evaluate('matsugitWorkspace.editor.state.doc.toString()')
        frame.locator('#insert').click()
        frame.locator('[data-action="show-slide"]').click()
        assert frame.evaluate('matsugitWorkspace.editor.state.doc.toString()') == original
        frame.locator('#insert').click()
        frame.locator('[data-action="fold-section"]').click()
        assert '{.collapsible}' in frame.evaluate('matsugitWorkspace.editor.state.doc.toString()')
        frame.locator('#insert').click()
        frame.locator('[data-action="unfold-section"]').click()
        assert frame.evaluate('matsugitWorkspace.editor.state.doc.toString()') == original
        assert source.read_text() == original
        # Slash and picker are two inputs to the same contextual action.
        frame.evaluate("""() => { const e=matsugitWorkspace.editor, at=e.state.doc.length;
          e.dispatch({changes:{from:at,insert:'\\n'},selection:{anchor:at+1}});e.focus(); }""")
        page.keyboard.type('/hide-slide')
        frame.locator('.cm-completionLabel').filter(has_text='/hide-slide').click()
        draft = frame.evaluate('matsugitWorkspace.editor.state.doc.toString()')
        assert '{.skip-slide}' in draft and '/hide-slide' not in draft
        frame.locator('button[data-layout="story"]').click()
        frame.get_by_role('button',name='Show in presentation',exact=True).click()
        assert frame.evaluate('matsugitWorkspace.editor.state.doc.toString()') == original+'\n'
        frame.locator('button[data-layout="split"]').click()
        frame.evaluate("""() => {const e=matsugitWorkspace.editor, end=e.state.doc.length;
          e.dispatch({changes:{from:end-1,to:end,insert:''}});}""")
        frame.locator('select[aria-label="Column proportions"]').select_option('1:2')
        assert ':::: columns 1:2' in frame.evaluate('matsugitWorkspace.editor.state.doc.toString()')
        frame.locator('#undo').click()
        assert frame.evaluate('matsugitWorkspace.editor.state.doc.toString()') == original
        page.screenshot(path=str(shots / 'compact-labels.png'))
        frame.locator('#compact-markup').dispatch_event('click')
        assert frame.locator('.ff-block-label').count() == 0
        frame.evaluate(r'''() => {
          const e=matsugitWorkspace.editor, at=e.state.doc.length;
          e.dispatch({changes:{from:at,insert:'\n\n'},selection:{anchor:at+2}});e.focus();
        }''')
        page.keyboard.type('/columns-evidence')
        frame.locator('.cm-completionLabel').filter(has_text='/columns-evidence').click()
        selected = frame.evaluate('matsugitWorkspace.editor.state.sliceDoc(matsugitWorkspace.editor.state.selection.main.from,matsugitWorkspace.editor.state.selection.main.to)')
        assert selected == 'Supporting evidence.', selected
        page.keyboard.press('Tab')
        selected = frame.evaluate('matsugitWorkspace.editor.state.sliceDoc(matsugitWorkspace.editor.state.selection.main.from,matsugitWorkspace.editor.state.selection.main.to)')
        assert selected == 'What the evidence means.', selected
        frame.evaluate(r'''() => {
          const e=matsugitWorkspace.editor, text=e.state.doc.toString();
          const from=text.indexOf('| Experience'), to=text.indexOf('\n\n#### Implication');
          e.dispatch({selection:{anchor:from,head:to}});e.focus();
        }''')
        frame.locator('#insert').click()
        card = frame.locator('.gallery-card[data-recipe="chart-block"]')
        assert card.locator('strong').inner_text() == 'Chart from the selected table'
        card.click()
        text = frame.evaluate('matsugitWorkspace.editor.state.doc.toString()')
        assert text.count('| Baseline | 12 |') == 1
        assert 'type="barh" unit="units"' in text
        assert source.read_text() == original
        # Org completion must not escape an example through an unrelated end.
        frame.evaluate(r'''() => {
          const w=matsugitWorkspace;w.state.name='example.org';
          const text='#+begin_src text\n#+end_columns\n\n/take';
          w.editor.dispatch({changes:{from:0,to:w.editor.state.doc.length,insert:text},selection:{anchor:text.length}});
        }''')
        frame.evaluate('matsugitWorkspace.editor.focus()')
        page.keyboard.press('Control+Space')
        page.wait_for_timeout(500)
        assert frame.locator('.cm-completionLabel').count() == 0
        # The picker refuses to add into an unfinished block instead of guessing.
        frame.locator('#insert').click()
        frame.locator('.gallery-card[data-recipe="takeaway"]').click()
        assert 'not closed' in frame.locator('#gallery-status').inner_text()
        assert frame.evaluate('matsugitWorkspace.editor.state.doc.toString()').endswith('/take')
        frame.locator('#gallery-close').click()
        for width,height in [(390,844),(768,1024)]:
            page.set_viewport_size({'width':width,'height':height})
            page.screenshot(path=str(shots / f'authoring-{width}.png'))
            assert frame.evaluate('document.documentElement.scrollWidth <= innerWidth')
        assert not errors, errors
        assert source.read_text() == original
        print('PASS: labels, ratio + undo, Tab fields, selected-table chart, Org guard, responsive layout; no source save', flush=True)
        page.close(run_before_unload=False)
        browser.close()
finally:
    host.terminate()
    host.wait(timeout=20)
