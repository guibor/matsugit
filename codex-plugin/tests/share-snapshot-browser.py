"""A new author's first and second Share, with a local research note."""
import json
import os
from pathlib import Path
import runpy
import subprocess
import tempfile

from playwright.sync_api import expect, sync_playwright

tests = Path(__file__).resolve().parent
with tempfile.TemporaryDirectory() as tmp:
    info = runpy.run_path(str(tests / 'publish-target.py'))['create'](Path(tmp) / 'target')
    source = Path(info['source'])
    source.with_name('research.md').write_text('Private research body.\n')
    original = source.read_text() + '\nSee [supporting research](research.md).\n'
    source.write_text(original)
    remote = Path(info['repo']).parent / 'remotes/team/docs.git'
    def revision():
        return subprocess.check_output(['git', '-C', remote, 'rev-parse', 'main'], text=True).strip()
    env = dict(os.environ, MATSUGIT_TEST_SOURCE=str(source), MATSUGIT_TEST_CONFIG=info['config'])
    host = subprocess.Popen(['node', tests / 'browser-host.mjs'], env=env, stdout=subprocess.PIPE, text=True)
    try:
        port = json.loads(host.stdout.readline())['port']
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=os.environ.get('PLAYWRIGHT_CHROMIUM_EXECUTABLE'))
            page = browser.new_page()
            page.goto(f'http://127.0.0.1:{port}')
            frame = page.frames[1]
            for attempt in range(2):
                before = revision()
                frame.locator('#share').click()
                go = frame.locator('#share-go')
                expect(go).to_have_text('See what will be shared', timeout=45000)
                go.click()
                expect(go).to_have_text('Share now', timeout=45000)
                expect(frame.locator('#share-detail')).to_contain_text('Update the existing page' if attempt else 'Publish a copy')
                expect(frame.locator('#share-detail')).to_contain_text('linked documents are not sent')
                assert revision() == before
                go.click()
                expect(frame.locator('#share-title')).to_contain_text('Sent', timeout=60000)
                published = Path(info['destination'])
                assert published.is_file() and 'supporting research' in published.read_text()
                assert 'research.md' not in published.read_text() and 'Private research body' not in published.read_text()
                assert not source.is_symlink() and '[supporting research](research.md)' in source.read_text()
                assert list(published.parent.rglob('*.md')) == [published]
                frame.locator('#share-close').click()
                if not attempt:
                    frame.evaluate("const e=matsugitWorkspace.editor;e.dispatch({changes:{from:e.state.doc.length,insert:'\\nSecond revision.\\n'}})")
            assert 'Second revision.' in published.read_text()
            browser.close()
    finally:
        host.terminate()
        host.wait(timeout=20)
print('PASS: two confirmed shares, one page, local document link retained only in the original.')
