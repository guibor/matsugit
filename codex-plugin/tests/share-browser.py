"""Real plugin UI: one Share button from first share to two-way changes.

Uses a local bare remote behind a fake ssh (see publish-target.py); nothing
leaves the machine and no real account, project or site is touched.
"""
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time
from playwright.sync_api import sync_playwright
from share_link_checks import check_share_links

ROOT = Path(__file__).resolve().parents[2]
shots = Path(os.environ.get('MATSUGIT_SCREENSHOTS', tempfile.mkdtemp(prefix='matsugit-share-')))
shots.mkdir(parents=True, exist_ok=True)
spec = importlib.util.spec_from_file_location('publish_target', Path(__file__).with_name('publish-target.py'))
publish_target = importlib.util.module_from_spec(spec)
spec.loader.exec_module(publish_target)
info = publish_target.create(Path(tempfile.mkdtemp(prefix='matsugit-share-target-')).resolve() / 'target')
SITE = os.environ.get('MATSUGIT_TEST_SITE_URL', 'https://team.example.invalid/docs')
configuration = json.loads(Path(info['config']).read_text())
configuration['publish_targets']['docs']['site_url'] = SITE
Path(info['config']).write_text(json.dumps(configuration))
root = Path(info['repo']).parent
env = dict(os.environ, MATSUGIT_TEST_SOURCE=info['source'], MATSUGIT_TEST_CONFIG=info['config'],
           GIT_SSH_COMMAND=info['ssh'], MATSUGIT_STANDARD_MCP='1')


def git(cwd, *args):
    return subprocess.run(['git', *args], cwd=cwd, check=True, capture_output=True, text=True, env=env).stdout


def wait(frame, expression, timeout=90):
    until = time.monotonic() + timeout
    while time.monotonic() < until:
        if frame.evaluate(expression):
            return
        time.sleep(.15)
    raise AssertionError(expression + '\n' + frame.locator('#share-dialog').inner_text() + '\n' + frame.locator('#notice-text').inner_text())


TEXT = 'matsugitWorkspace.editor.state.doc.toString()'
IDLE = '!matsugitWorkspace.state.delivering'
host = subprocess.Popen(['node', str(ROOT / 'codex-plugin/tests/browser-host.mjs')], env=env, stdout=subprocess.PIPE, text=True)
try:
    ready = json.loads(host.stdout.readline())
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get('PLAYWRIGHT_CHROMIUM_EXECUTABLE'))
        page = browser.new_page(viewport={'width': 1300, 'height': 850}, device_scale_factor=1)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto(f'http://127.0.0.1:{ready["port"]}')
        frame = page.frames[1]
        wait(frame, '!!window.matsugitWorkspace?.state.rendered')
        frame.locator('#auto').uncheck()
        title = lambda: frame.locator('#share-title').inner_text()
        detail = lambda: frame.locator('#share-detail').inner_text()

        def edit(old, new):
            frame.evaluate('''([old, text]) => { const e = matsugitWorkspace.editor, at = e.state.doc.toString().indexOf(old);
              if (at < 0) throw Error('missing ' + old);
              e.dispatch({changes: {from: at, to: at + old.length, insert: text}}); }''', [old, new])

        def settled(expected):
            wait(frame, IDLE + f' && document.getElementById("share-title").textContent.startsWith({json.dumps(expected)})')

        # One button; the detailed Git controls are no longer in the header.
        assert frame.locator('#share').inner_text().strip() == 'Share'
        for hidden in ('#git-sync', '#publish', '#publication-state'):
            assert frame.locator(hidden).is_hidden()

        # First share, starting from an unsaved edit: save, publish a separate copy.
        unrelated = Path(info['repo']) / 'another-project.md'
        unrelated.write_text('Unrelated staged edit\n')
        git(info['repo'], 'add', '--', unrelated.name)
        unrelated.write_text('Later unstaged edit\n')
        edit('Evidence.', 'Evidence, first version.')
        frame.locator('#share').click()
        settled('Not shared yet')
        assert 'saved first' in detail() and frame.locator('#share-destination').input_value() == 'docs'
        assert frame.locator('#share-destination option').inner_text() == 'team/docs (git.example.invalid)'
        page.screenshot(path=str(shots / 'share-first.png'))
        assert frame.locator('#share-go').inner_text() == 'See what will be shared'
        assert frame.locator('#share-steps li[data-state="next"]').inner_text() == 'Save your changes'
        frame.locator('#share-go').click()
        settled('Ready to share')
        assert frame.locator('#share-steps li[data-state="next"]').inner_text() == 'Send to the project (team/docs)'
        assert frame.locator('#share-later').is_visible()
        assert 'Your original stays here' in detail() and 'Publish a copy' in detail()
        assert Path(info['source']).read_text().count('first version') == 1 and not Path(info['source']).is_symlink()
        assert not Path(info['destination']).exists()
        page.screenshot(path=str(shots / 'share-ready.png'))
        frame.locator('#share-go').click()
        settled('Sent')
        # This project builds its site only on request, and this machine has no glab:
        # the push still counts as sent, and the reason the site will not update is plain.
        assert title() == 'Sent, but the site was not asked to update', title()
        assert 'glab' in detail() and 'pipelines page' in detail() and 'Executable not found' not in detail()
        # Every place the deck can be opened: slides and document on the site, source in the project.
        # Addresses are usable before CI succeeds; they may show the previous version.
        links = {row.get_attribute('data-link'): row.get_attribute('title') for row in frame.locator('#share-links .share-open').all()}
        assert links == {'source': 'https://git.example.invalid/team/docs/-/blob/main/matsugit-site/deck/source.md',
                         'slides': SITE + '/deck/slides.html',
                         'document': SITE + '/deck/index.html'}, links
        assert 'previous version' in frame.locator('#share-links').inner_text()
        frame.locator('#share-links .share-open[data-link="source"]').click()
        page.wait_for_function('(window.openedLinks || []).length === 1', timeout=5000)
        assert page.evaluate('window.openedLinks') == ['https://git.example.invalid/team/docs/-/blob/main/matsugit-site/deck/source.md']
        check_share_links(page, frame, SITE, shots, wait)
        assert not Path(info['source']).is_symlink() and 'first version' in Path(info['destination']).read_text()
        assert 'first version' in git(root / 'remotes/team/docs.git', 'show', 'main:matsugit-site/deck/source.md')
        assert frame.evaluate('matsugitWorkspace.state.path') == info['source']
        page.screenshot(path=str(shots / 'share-sent.png'))
        frame.locator('#share-close').click()
        wait(frame, 'document.getElementById("share").textContent.trim() === "Sent"', 20)
        frame.locator('#share').click()
        settled('Review publication')
        assert frame.locator('#share-links .share-open[data-link="slides"]').is_visible()
        frame.locator('#share-close').click()
        # The same links stay one click away in the "..." menu.
        # All three are one click away in the "..." menu.
        frame.locator('#more').click()
        assert [b.get_attribute('data-link') for b in frame.locator('#more-published a').all()] == ['slides', 'document', 'source']
        assert frame.locator('#more-published a[data-link="slides"]').get_attribute('href') == SITE + '/deck/slides.html'
        assert frame.locator('#more-published a[data-link="document"]').get_attribute('href') == SITE + '/deck/index.html'
        frame.locator('#more-published a[data-link="source"]').click()
        page.wait_for_function('window.openedLinks.length === 2', timeout=5000)
        assert page.evaluate('window.openedLinks').pop() == 'https://git.example.invalid/team/docs/-/blob/main/matsugit-site/deck/source.md'

        # Accept an edit in the original note before opening the shared checkout.
        editor = root / 'web-editor'
        git(root, 'clone', 'git@git.example.invalid:team/docs.git', str(editor))
        published = editor / 'matsugit-site/deck/source.md'
        published.write_text(published.read_text() + '\nA shared paragraph.\n')
        git(editor, '-c', 'user.name=Web', '-c', 'user.email=web@example.invalid', 'commit', '-am', 'Edit page')
        git(editor, 'push')
        sent = git(editor, 'rev-parse', 'HEAD')
        frame.locator('#share').click()
        settled('The shared copy changed')
        assert 'shared paragraph' not in Path(info['source']).read_text()
        frame.get_by_role('button', name='Choose passages').click()
        frame.locator('#merge-file').click()
        frame.locator('#merge-apply').click()
        wait(frame, IDLE + ' && ' + TEXT + '.includes("shared paragraph")')
        assert 'shared paragraph' in Path(info['source']).read_text()
        assert git(root / 'remotes/team/docs.git', 'rev-parse', 'main') == sent
        assert git(info['repo'], 'show', ':'+unrelated.name) == 'Unrelated staged edit\n'
        assert unrelated.read_text() == 'Later unstaged edit\n'

        # Open the shared copy itself to exercise in-place two-way sync.
        host.terminate()
        host.wait(timeout=20)
        host = subprocess.Popen(['node', str(ROOT / 'codex-plugin/tests/browser-host.mjs')],
                                env=dict(env, MATSUGIT_TEST_SOURCE=info['destination']), stdout=subprocess.PIPE, text=True)
        ready = json.loads(host.stdout.readline())
        page.goto(f'http://127.0.0.1:{ready["port"]}')
        frame = page.frames[1]
        wait(frame, '!!window.matsugitWorkspace?.state.rendered')
        frame.locator('#auto').uncheck()
        # Later changes: one check, one confirmation.
        edit('first version', 'second version')
        frame.locator('#share').click()
        settled('You have unsaved changes')
        assert frame.locator('#share-links .share-open[data-link="document"]').is_visible()
        frame.locator('#share-go').click()
        settled('Ready to share')
        assert frame.locator('#share-links .share-open[data-link="slides"]').is_visible()
        assert 'team/docs' in detail()
        frame.locator('#share-go').click()
        settled('Sent')
        assert 'second version' in git(root / 'remotes/team/docs.git', 'show', 'main:matsugit-site/deck/source.md')
        assert git(root / 'remotes/team/docs.git', 'diff', '--name-only', 'main^', 'main').strip() == 'matsugit-site/deck/source.md'
        assert git(info['repo'], 'show', ':'+unrelated.name) == 'Unrelated staged edit\n'
        assert unrelated.read_text() == 'Later unstaged edit\n'
        assert title() == 'Sent, but the site was not asked to update'
        frame.locator('#share-close').click()

        # Nothing new: say so instead of offering to send.
        page.reload()
        frame = page.frames[1]
        wait(frame, '!!window.matsugitWorkspace?.state.rendered')
        frame.locator('#auto').uncheck()
        frame.locator('#share').click()
        wait(frame, IDLE + ' && /^(Up to date|Sent)/.test(document.getElementById("share-title").textContent)')
        assert frame.locator('#share-go').is_hidden()
        assert frame.locator('#share-links .share-open[data-link="slides"]').is_visible()
        frame.locator('#share-close').click()

        # A colleague edits the deck in the project (as the GitLab web editor would).
        other = root / 'colleague'
        git(root, 'clone', 'git@git.example.invalid:team/docs.git', str(other))
        git(other, 'config', 'user.name', 'Colleague'); git(other, 'config', 'user.email', 'colleague@example.invalid')
        shared = other / 'matsugit-site/deck/source.md'

        def colleague(old, new):
            git(other, 'pull', '--ff-only')
            assert old in shared.read_text()
            shared.write_text(shared.read_text().replace(old, new))
            git(other, 'commit', '-am', 'Colleague edit'); git(other, 'push')

        colleague('## One claim', '## One sharper claim')
        # Simulate returning after the one-minute foreground-check cooldown.
        frame.evaluate("""() => { const now = Date.now; Date.now = () => now() + 61000;
          try { window.dispatchEvent(new Event('focus')); } finally { Date.now = now; } }""")
        wait(frame, "document.getElementById('share').textContent.includes('Update available')")
        assert '## One sharper claim' not in frame.evaluate(TEXT)
        frame.locator('#share').click()
        settled('Someone else changed this deck')
        before_review=frame.evaluate(TEXT)
        frame.get_by_role('button',name='Compare versions',exact=True).click()
        wait(frame,'document.querySelectorAll(".version-compare iframe").length===2')
        frame.locator('.version-compare header button').click()
        assert frame.evaluate(TEXT)==before_review
        assert 'One sharper claim' not in Path(info['destination']).read_text()
        # A second remote revision must not inherit approval for the first.
        colleague('## One sharper claim', '## One sharper claim revised')
        frame.locator('#share-go').click()
        settled('The shared version changed again')
        assert frame.evaluate(TEXT) == before_review
        assert 'One sharper claim' not in Path(info['destination']).read_text()
        # Check again is not permission to save anything typed meanwhile.
        edit('second version', 'Temporary scratch')
        frame.locator('#share-go').click()
        settled('You have unsaved changes')
        assert 'Temporary scratch' in frame.evaluate(TEXT)
        assert 'Temporary scratch' not in Path(info['destination']).read_text()
        edit('Temporary scratch', 'second version')
        frame.locator('#share-close').click()
        frame.locator('#share').click()
        settled('Someone else changed this deck')
        frame.locator('#share-go').click()
        settled('Up to date')
        wait(frame, TEXT + '.includes("One sharper claim revised")', 20)
        assert not frame.evaluate('matsugitWorkspace.state.incomingReady')
        frame.locator('#share-close').click()

        # Both changed different parts: combined without questions.
        colleague('title: Pilot', 'title: Pilot review')
        edit('second version', 'third version')
        frame.locator('#share').click()
        settled('You have unsaved changes')
        frame.locator('#share-go').click()
        settled('Ready to share')
        assert 'combined with yours' in detail()
        assert frame.get_by_role('button',name='Compare versions',exact=True).is_visible()
        frame.locator('#share-go').click()
        settled('Sent')
        pushed = git(root / 'remotes/team/docs.git', 'show', 'main:matsugit-site/deck/source.md')
        assert 'title: Pilot review' in pushed and 'third version' in pushed
        wait(frame, TEXT + '.includes("title: Pilot review")', 20)
        frame.locator('#share-close').click()

        # Both changed the same sentence: the author chooses, then one confirmation.
        colleague('third version', 'their wording')
        edit('third version', 'my wording')
        frame.locator('#share').click()
        settled('You have unsaved changes')
        frame.locator('#share-go').click()
        settled('You and someone else changed the same part')
        assert frame.locator('#share-links .share-open[data-link="slides"]').is_visible()
        frame.locator('#share-go').click()
        frame.locator('#merge-mine').click()
        page.screenshot(path=str(shots / 'share-choose.png'))
        frame.locator('#merge-apply').click()
        settled('Ready to share')
        assert 'my wording' not in git(root / 'remotes/team/docs.git', 'show', 'main:matsugit-site/deck/source.md')
        frame.locator('#share-go').click()
        settled('Sent')
        pushed = git(root / 'remotes/team/docs.git', 'show', 'main:matsugit-site/deck/source.md')
        assert 'my wording' in pushed and 'their wording' not in pushed
        frame.locator('#share-close').click()

        # The detailed views remain one step away.
        frame.locator('#share').click()
        wait(frame, IDLE)
        frame.locator('#share-advanced summary').click()
        frame.locator('#share-advanced-sync').click()
        assert frame.locator('#git-sync-dialog').is_visible() and frame.locator('#share-dialog').is_hidden()
        wait(frame, IDLE)
        frame.locator('#close-git-sync').click()

        # A long CI build is passive: the author can close Share and keep editing.
        receipts = list(Path(ready['publication']).glob('*.json'))
        building = json.loads(receipts[0].read_text())
        building['links'] = links
        building.update(stage='building', pipeline_status='running', checkable_outputs=['document','slides'])
        building.pop('check_error', None)
        building.pop('deployment_error', None)

        def pending_ci(route):
            request = route.request.post_data_json
            params = request.get('params', {})
            args = params.get('arguments', {})
            if (request.get('method') == 'tools/call' and params.get('name') == 'matsugit_action'
                    and args.get('action') == 'publication-status' and args.get('check')):
                route.fulfill(json={'result': {'content': [], 'structuredContent': {
                    'job': 'synthetic-ci-check', 'state': 'ready', 'result': building}}})
            elif (request.get('method') == 'tools/call' and params.get('name') == 'matsugit_action'
                    and args.get('action') == 'check-live-files'):
                route.fulfill(json={'result': {'content': [], 'structuredContent': {
                    'job': 'synthetic-live', 'state': 'ready', 'result': {
                        'revision': building['revision'],
                        'live_outputs': {'document':'current', 'slides':'missing'}}}}})
            else:
                route.continue_()

        page.route('**/rpc', pending_ci)
        frame.locator('#share').click()
        settled('Sent. The site is rebuilding')
        assert frame.locator('#share-links .share-open[data-link="slides"]').is_visible()
        assert 'not verified' in frame.locator('#share-links').inner_text()
        assert frame.locator('#share-steps li[data-state="busy"]').inner_text() == 'The site is rebuilding...'
        assert frame.locator('#share-close').is_enabled()
        frame.locator('#share-close').click()
        # The watch outlives the dialog: the header button and a message report the result.
        wait(frame, 'document.getElementById("share").textContent.trim() === "Building site" && document.getElementById("share").getAttribute("aria-busy") === "true"', 20)
        building.update(stage='published', pipeline_status='success', site_url=SITE)
        wait(frame, 'document.getElementById("share").textContent.trim() === "Shared"', 30)
        assert 'Site deployed' in frame.locator('#notice-text').inner_text()
        frame.locator('#share').click()
        settled('Site deployed')
        assert [item.get_attribute('data-state') for item in frame.locator('#share-steps li').all()] == ['done', 'done', 'done']
        assert frame.locator('#share-links .share-open[data-link="slides"]').get_attribute('title') == links['slides']
        frame.locator('#share-links .share-open[data-link="slides"]').click()
        page.wait_for_function('(window.openedLinks || []).includes(' + json.dumps(links['slides']) + ')')
        assert 'file not checked' in frame.locator('#share-links').inner_text()
        frame.locator('#share-check-files').click(timeout=6000)
        wait(frame, 'document.getElementById("share-links").textContent.includes("not found on the site")', 10)
        assert 'live at the last sent revision' in frame.locator('#share-links .share-open[data-link="document"]').inner_text()
        assert 'not found on the site' in frame.locator('#share-links .share-open[data-link="slides"]').inner_text()
        frame.locator('#share-close').click()
        edit('my wording', 'wording while CI runs')
        frame.locator('#save').click()
        wait(frame, '!matsugitWorkspace.state.saving && ' + TEXT + ' === matsugitWorkspace.state.base')
        assert 'wording while CI runs' in Path(info['destination']).read_text()
        assert 'wording while CI runs' not in git(root / 'remotes/team/docs.git', 'show', 'main:matsugit-site/deck/source.md')
        page.unroute('**/rpc', pending_ci)
        def unavailable_git(route):
            request = route.request.post_data_json
            params = request.get('params', {})
            if (request.get('method') == 'tools/call' and params.get('name') == 'matsugit_action'
                    and params.get('arguments', {}).get('action') == 'exchange-plan'):
                route.fulfill(json={'result': {'content': [], 'structuredContent': {
                    'job': 'synthetic-offline-check', 'state': 'failed', 'error': 'Network unavailable'}}})
            else:
                route.continue_()
        page.route('**/rpc', unavailable_git)
        frame.locator('#share').click()
        settled('That did not work')
        assert frame.locator('#share-links .share-open[data-link="slides"]').is_visible()
        assert 'Network unavailable' in detail()
        frame.locator('#share-close').click()
        page.unroute('**/rpc', unavailable_git)
        for width, height in [(390, 844), (760, 800)]:
            page.set_viewport_size({'width': width, 'height': height})
            frame.locator('#share').click()
            wait(frame, IDLE)
            page.screenshot(path=str(shots / f'share-{width}.png'))
            assert frame.evaluate('document.documentElement.scrollWidth <= innerWidth')
            frame.locator('#share-close').click()
        assert not errors, errors
        print('PASS: first share preserves original, in-project changes, colleague edits, conflicts, editing during CI, advanced views', flush=True)
        page.close(run_before_unload=False)
        browser.close()
finally:
    host.terminate()
    host.wait(timeout=20)
