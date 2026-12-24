"""Exercise the built app through a local MCP host, with the real renderer.

QUARTO=/path/to/quarto /path/to/playwright-python tests/browser.py
Optional MATSUGIT_SCREENSHOTS writes synthetic UI review screenshots.
"""
import json
import os
import re
from pathlib import Path
import subprocess
import tempfile
import time
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
def wait_until(frame, expression, timeout=180):
    # Poll through DevTools; Playwright's in-page wait_for_function uses eval,
    # which the intentionally restrictive app CSP must refuse.
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if frame.evaluate(expression):
            return
        time.sleep(.25)
    diagnostic = frame.evaluate('({status:document.getElementById("status")?.textContent,notice:document.getElementById("notice-text")?.textContent})')
    raise AssertionError(f'{expression}: {diagnostic}')

shots = Path(os.environ.get('MATSUGIT_SCREENSHOTS', tempfile.mkdtemp(prefix='matsugit-ui-shots-')))
shots.mkdir(parents=True, exist_ok=True)
server = subprocess.Popen(['node', str(ROOT / 'codex-plugin/tests/browser-host.mjs')], stdout=subprocess.PIPE, text=True)
try:
    ready = json.loads(server.stdout.readline())
    source = Path(ready['source'])
    original = source.read_text()
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, executable_path=os.environ.get('PLAYWRIGHT_CHROMIUM_EXECUTABLE'))
        page = browser.new_page(viewport={'width': 1440, 'height': 1000})
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto(f"http://127.0.0.1:{ready['port']}")
        print('Connected to test host', flush=True)
        ui = page.frame_locator('#app')
        frame = page.frames[1]
        wait_until(frame, '!!window.matsugitWorkspace?.state.rendered')
        assert source.read_text() == original
        print('Initial preview rendered', flush=True)
        assert frame.evaluate('Object.keys(matsugitWorkspace.state.rendered)') == ['document']
        ui.frame_locator('#preview').locator('h1').first.wait_for()
        assert ui.frame_locator('#preview').locator('table').count() >= 1
        assert 'createHTML' not in ui.frame_locator('#preview').locator('body').inner_text()
        page.screenshot(path=str(shots / 'split-document.png'))
        rendered = frame.evaluate('matsugitWorkspace.state.rendered')
        for format, html in rendered.items():
            (shots / ('index.html' if format == 'document' else 'slides.html')).write_text(html)
        print('Browser errors: ' + str(errors)[:1000], flush=True)
        ui.frame_locator('#preview').locator('svg.mermaid-js').first.wait_for(timeout=30000)
        ui.locator('[data-format="slides"]').click()
        ui.frame_locator('#preview').locator('.reveal.ready').wait_for(timeout=120000)
        assert 'createHTML' not in ui.frame_locator('#preview').locator('body').inner_text()
        preview = ui.locator('#preview').element_handle().content_frame()
        frame.evaluate('''() => {
          const w = matsugitWorkspace;
          w.editor.focus();
          w.editor.dispatch({selection:{anchor:w.editor.state.doc.toString().indexOf('## Make the decision')}});
        }''')
        wait_until(preview, 'Reveal.getIndices().h === 2', 15)
        # A real keyboard navigation is followed back to source without a loop.
        page.wait_for_timeout(1200)
        preview.locator('body').click(position={'x': 15, 'y': 15})
        page.keyboard.press('ArrowLeft')
        wait_until(frame, 'matsugitWorkspace.state.positions.slides.h === 1', 15)
        wait_until(frame, 'matsugitWorkspace.editor.state.doc.lineAt(matsugitWorkspace.editor.state.selection.main.head).text.startsWith("## Prove")', 15)
        ui.locator('#sync').uncheck()
        frame.evaluate('matsugitWorkspace.editor.dispatch({selection:{anchor:matsugitWorkspace.editor.state.doc.toString().indexOf("## Make")}})')
        page.wait_for_timeout(500)
        assert preview.evaluate('Reveal.getIndices().h') == 1
        ui.locator('#sync').check()
        wait_until(preview, 'Reveal.getIndices().h === 2', 15)
        frame.evaluate('matsugitWorkspace.editor.dispatch({selection:{anchor:matsugitWorkspace.editor.state.doc.toString().indexOf("## Prove")}})')
        wait_until(preview, 'Reveal.getIndices().h === 1', 15)
        page.screenshot(path=str(shots / 'split-slides.png'))
        print('Document, slides and two-way position sync verified', flush=True)
        # Text refresh preserves the iframe, slide selection and existing Mermaid.
        ui.locator('#auto').uncheck()
        ui.locator('#sync').uncheck()
        before_url = ui.locator('#preview').get_attribute('src')
        preview.evaluate('window.keptDiagram = document.querySelector("svg.mermaid-js")')
        # Measure the manual edit through the iframe acknowledgement, not
        # the next 250 ms iteration of the test driver's polling loop.
        warm_ms = frame.evaluate('''async () => {
          const w = matsugitWorkspace, at = w.editor.state.doc.toString().indexOf('12 days');
          const started = performance.now();
          w.editor.dispatch({changes:{from:at,to:at+7,insert:'10 days'}});
          await w.render();
          if (w.state.rendering || w.state.renderedRevision !== w.state.revision)
            throw Error('Table edit did not finish rendering the current draft');
          return performance.now() - started;
        }''')
        assert frame.evaluate('matsugitWorkspace.state.lastRefresh.kind') == 'patch'
        assert frame.evaluate('matsugitWorkspace.state.lastRefresh.changed') == 1
        assert ui.locator('#preview').get_attribute('src') == before_url
        assert preview.evaluate('window.keptDiagram === document.querySelector("svg.mermaid-js")')
        assert preview.locator('[data-ff-preview]').count() == 0, 'Preview markers must not alter theme selectors'
        assert preview.evaluate('Reveal.getIndices().h') == 1
        assert '10 days' in preview.locator('section.present table').inner_text()
        assert source.read_text() == original
        print(f'Warm table-cell refresh: {warm_ms / 1000:.3f}s; iframe, current slide and Mermaid preserved', flush=True)
        # The hidden document is stale until selected, then gets its own patch.
        ui.locator('[data-format="document"]').click()
        wait_until(frame, '!matsugitWorkspace.state.rendering && matsugitWorkspace.state.renderedRevision === matsugitWorkspace.state.revision')
        assert frame.evaluate('matsugitWorkspace.state.lastRefresh.kind') == 'patch'
        assert '10 days' in ui.frame_locator('#preview').locator('table').inner_text()
        ui.locator('[data-format="slides"]').click()
        ui.frame_locator('#preview').locator('.reveal.ready').wait_for(timeout=30000)
        # Explicit full rebuild remains available, even for unchanged source.
        before_rebuild = ui.locator('#preview').get_attribute('src')
        ui.locator('#refresh').click(modifiers=['Shift'])
        wait_until(frame, '!matsugitWorkspace.state.rendering && matsugitWorkspace.state.lastRefresh.kind === "full"')
        assert ui.locator('#preview').get_attribute('src') != before_rebuild
        ui.locator('#auto').check()
        ui.locator('[data-layout="render"]').click()
        assert not ui.locator('#source-pane').is_visible()
        ui.locator('[data-layout="source"]').click()
        assert not ui.locator('#preview-pane').is_visible()
        ui.locator('[data-layout="split"]').click()
        # Edit and preview without changing the selected file.
        frame.evaluate("matsugitWorkspace.editor.dispatch({changes:{from:0,to:0,insert:'<!-- unsaved edit -->\\n'}})")
        print('Draft changed; waiting for preview', flush=True)
        for attempt in range(90):
            current = frame.evaluate('({revision:matsugitWorkspace.state.revision, rendered:matsugitWorkspace.state.renderedRevision, rendering:matsugitWorkspace.state.rendering, notice:document.getElementById("notice-text").textContent})')
            if current['rendered'] == current['revision']:
                break
            if attempt % 10 == 0:
                print(current, flush=True)
            page.wait_for_timeout(1000)
        else:
            raise AssertionError(current)
        print('Unsaved draft rendered', flush=True)
        ui.frame_locator('#preview').locator('section.present h2').filter(has_text='Prove the process').wait_for()
        assert source.read_text() == original
        ui.locator('#save').click()
        wait_until(frame, '!matsugitWorkspace.state.saving && matsugitWorkspace.state.base.startsWith("<!-- unsaved edit -->")', 15)
        assert source.read_text().startswith('<!-- unsaved edit -->')
        print('Explicit save verified', flush=True)
        ui.locator('#auto').uncheck()
        # A busy manual refresh queues the latest text even with Auto off.
        frame.evaluate('void matsugitWorkspace.render()')
        wait_until(frame, 'matsugitWorkspace.state.rendering', 10)
        frame.evaluate("matsugitWorkspace.editor.dispatch({changes:{from:0,to:0,insert:'<!-- latest revision -->\\n'}})")
        ui.locator('#refresh').click()
        wait_until(frame, '!matsugitWorkspace.state.rendering && matsugitWorkspace.state.renderedRevision === matsugitWorkspace.state.revision')
        assert source.read_text().startswith('<!-- unsaved edit -->')
        print('Superseded render canceled; queued manual refresh verified', flush=True)
        frame.evaluate("""() => {
          const e = matsugitWorkspace.editor;
          e.dispatch({changes:{from:0, to:e.state.doc.line(1).to, insert:'Local draft'}});
        }""")
        source.write_text('# External agent edit\n')
        frame.evaluate('matsugitWorkspace.reload()')
        # An unknown writer needs acceptance before a same-line conflict can be resolved.
        ui.locator('#accept-update').wait_for()
        assert ui.locator('#save').is_disabled()
        ui.locator('#accept-update').click()
        ui.locator('#merge-dialog').wait_for(state='visible')
        ui.locator('#merge-cancel').click()
        assert frame.evaluate('matsugitWorkspace.editor.state.doc.toString().startsWith("Local draft")')
        assert source.read_text() == '# External agent edit\n'
        print('External edit conflict retained', flush=True)
        # Semantic hints and slash insertions use the same authoring catalogue.
        assert ui.locator('.ff-gutter-marker[title="Slide"]').count() >= 2
        frame.evaluate('matsugitWorkspace.editor.dispatch({selection:{anchor:matsugitWorkspace.editor.state.doc.length},changes:{from:matsugitWorkspace.editor.state.doc.length,insert:"\\n\\n"}})')
        ui.locator('.cm-content').focus()
        page.keyboard.press('Control+End')
        page.keyboard.type('/takeaway')
        option = ui.locator('.cm-completionLabel').filter(has_text=re.compile(r'^/takeaway$'))
        option.wait_for()
        page.screenshot(path=str(shots / 'insert-menu.png'))
        option.click()
        wait_until(frame, 'matsugitWorkspace.editor.state.doc.toString().endsWith("> [!TAKEAWAY]\\n> Key takeaway.\\n")', 10)
        before_undo = frame.evaluate('matsugitWorkspace.editor.state.doc.toString()')
        ui.locator('#undo').click()
        assert frame.evaluate('matsugitWorkspace.editor.state.doc.toString()') != before_undo
        print('Semantic handles, slash insertion and undo verified', flush=True)
        for width, height in [(390, 844), (768, 1024)]:
            page.set_viewport_size({'width': width, 'height': height})
            page.screenshot(path=str(shots / f'workspace-{width}.png'))
            assert frame.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'Horizontal overflow'
            overlaps = frame.evaluate('''() => {
              const boxes = [...document.querySelectorAll('nav button, #theme, nav label[for=theme], .auto')].map(e => ({name:e.textContent || e.id, r:e.getBoundingClientRect()}));
              return boxes.flatMap((a,i) => boxes.slice(i+1).filter(b => Math.min(a.r.right,b.r.right)-Math.max(a.r.left,b.r.left)>1 && Math.min(a.r.bottom,b.r.bottom)-Math.max(a.r.top,b.r.top)>1).map(b => [a.name,b.name]));
            }''')
            assert not overlaps, overlaps
            for selector in ['#source-pane', '#preview-pane']:
                box = ui.locator(selector).bounding_box()
                assert box['width'] > 50 and box['height'] > 50, box
        # File handler uses host-managed resources and etags, not arbitrary paths.
        page.on('dialog', lambda dialog: dialog.accept())
        page.goto(f"http://127.0.0.1:{ready['port']}/?file")
        print('Testing host file handler', flush=True)
        frame = page.frames[1]
        wait_until(frame, '!!window.matsugitWorkspace?.state.etag', 30)
        ui = page.frame_locator('#app')
        ui.locator('#preview-options').click()
        ui.locator('#auto').uncheck()
        page.keyboard.press('Escape')
        assert frame.evaluate('matsugitWorkspace.state.uri') == 'host://selected/pilot'
        source.write_text('# Clean external edit without a notification\n')
        ui.locator('#accept-update').wait_for()
        assert not frame.evaluate('matsugitWorkspace.state.base.startsWith("# Clean external edit")')
        ui.locator('#accept-update').click()
        wait_until(frame, 'matsugitWorkspace.state.base.startsWith("# Clean external edit")', 15)
        frame.evaluate("matsugitWorkspace.editor.dispatch({changes:{from:0,to:0,insert:'Host draft\\n'}})")
        frame.evaluate('matsugitWorkspace.save()')
        assert source.read_text().startswith('Host draft\n')
        assert not errors, errors
        page.close(run_before_unload=False)
        browser.close()
    print(json.dumps({'passed': True, 'screenshots': str(shots)}))
finally:
    server.terminate()
    try:
        server.wait(timeout=15)
    except subprocess.TimeoutExpired:
        server.kill(); server.wait()
