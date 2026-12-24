"""AI action against an isolated chat host; no real agent messages or documents."""
import json
import os
import re
import shutil
from pathlib import Path
import subprocess
import tempfile
import time
from urllib.request import Request, urlopen
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]


def wait(frame, expression):
    deadline = time.monotonic() + 30
    while not frame.evaluate(expression):
        assert time.monotonic() < deadline, expression
        time.sleep(.05)


with tempfile.TemporaryDirectory(prefix='matsugit-slide-agent-') as tmp:
    source = '---\ntitle: Narrative\n---\n# Decision\n\n## First\n### A clear claim\n\nEvidence one.\n\n::: takeaway\nA decision\n:::\n\n## Second\n### Another claim\n\nPrivate neighbor.\n'
    fixture = Path(tmp)/'narrative.md'
    fixture.write_text(source)
    with sync_playwright() as p:
        browser = p.chromium.launch()
        for mode in ('extended', 'standard', ''):
            renderer = shutil.which(os.environ.get('QUARTO') or 'quarto') if mode == 'extended' else None
            host = subprocess.Popen(['node', str(ROOT/'codex-plugin/tests/browser-host.mjs')],
                stdout=subprocess.PIPE, text=True, env=dict(os.environ,
                    MATSUGIT_SHOWCASE_SOURCE=str(fixture), MATSUGIT_TEST_CHAT=mode,
                    MATSUGIT_STANDARD_MCP='1' if mode == 'standard' else '0', QUARTO=renderer or '/missing-editor-test'))
            try:
                ready = json.loads(host.stdout.readline())
                base = f'http://127.0.0.1:{ready["port"]}'
                disk = Path(ready['source'])
                def messages():
                    with urlopen(base+'/test-messages') as response:
                        return json.load(response)
                page = browser.new_page(viewport={'width':1440,'height':900})
                errors = []
                page.on('pageerror', lambda error: errors.append(str(error)))
                page.goto(base)
                frame = page.frames[1]
                wait(frame, '!!window.matsugitWorkspace?.state.etag && !matsugitWorkspace.state.loading')
                frame.locator('#auto').uncheck()
                frame.locator('button[data-layout="story"]').click()
                button = frame.get_by_role('button', name='Edit slide with AI')
                prompt = frame.locator('#slide-agent-prompt')
                send = frame.locator('#slide-agent-send')
                status = frame.locator('#slide-agent-status')
                def open_prompt():
                    button.first.click()
                    frame.locator('#slide-agent-dialog').wait_for()
                def close(): frame.locator('#slide-agent-close').click()
                def edit(value):
                    frame.evaluate('(value)=>{const e=matsugitWorkspace.editor; e.dispatch({changes:{from:0,to:e.state.doc.length,insert:value}})}',value)
                def saved():
                    wait(frame, '!matsugitWorkspace.state.saving && matsugitWorkspace.editor.state.doc.toString() === matsugitWorkspace.state.base')

                button.first.wait_for()
                assert button.count() == 2
                # Whole-story review is separate from the scoped slide action.
                # Use the paste fallback here; protocol.test covers ticket delivery.
                story = frame.get_by_role('button', name='Edit story with AI')
                story.click()
                assert 'Private neighbor' not in frame.locator('#story-agent-outline').text_content()
                frame.locator('#story-agent-prompt').fill('Lead with the second claim')
                frame.locator('#story-agent-copy').click()
                frame.locator('#story-agent-return summary').click()
                frame.locator('#story-agent-json').fill(json.dumps({'reason':'Decision first',
                    'slides':[{'slide':2,'title':'Decision first'},{'slide':1}]}))
                frame.locator('#story-agent-preview').click()
                frame.locator('#story-agent-apply').wait_for()
                frame.locator('#story-agent-order').uncheck()
                frame.locator('#story-agent-list input[type=checkbox]').first.uncheck()
                assert frame.locator('#story-agent-apply').is_disabled()
                frame.locator('#story-agent-list input[type=checkbox]').first.check()
                frame.locator('#story-agent-order').check()
                if renderer:
                    frame.locator('#story-agent-compare').click()
                    comparison = frame.locator('dialog.version-compare')
                    comparison.locator('iframe').nth(1).wait_for(timeout=120000)
                    assert comparison.locator('select').evaluate_all('(els)=>els.map(x=>x.selectedIndex)') == [1, 0]
                    for n, expected in enumerate(('Second', 'Decision first')):
                        slide = comparison.locator('iframe').nth(n).element_handle().content_frame()
                        slide.locator('section.present h2', has_text=expected).wait_for(timeout=15000)
                        assert 'Private neighbor.' in slide.locator('section.present').last.inner_text()
                    comparison.get_by_role('button', name='Close comparison').click()
                assert frame.evaluate('matsugitWorkspace.editor.state.doc.toString()') == source
                frame.locator('#story-agent-apply').click()
                wait(frame, '!document.querySelector("#story-agent-dialog").open')
                revised = frame.evaluate('matsugitWorkspace.editor.state.doc.toString()')
                assert revised.index('## Decision first') < revised.index('## First')
                assert disk.read_text() == source and messages() == []
                frame.locator('#undo').evaluate('(el)=>el.click()')
                assert frame.evaluate('matsugitWorkspace.editor.state.doc.toString()') == source
                assert button.first.locator('svg').count() == 1
                for story_mode in ('overview','walkthrough'):
                    frame.locator(f'button[data-story-mode="{story_mode}"]').click()
                    for width in (390,800,1440):
                        page.set_viewport_size({'width':width,'height':900})
                        open_prompt()
                        prompt.fill('hjkl'); prompt.press('ArrowLeft')
                        assert prompt.input_value() == 'hjkl'
                        assert frame.locator('#slide-agent-context').inner_text() == 'Decision / Slide 1 / First'
                        assert frame.locator('#slide-agent-source').text_content().startswith('## First\n')
                        assert 'Private neighbor' not in frame.locator('#slide-agent-source').text_content()
                        assert not frame.locator('#slide-agent-dialog').evaluate('(el)=>el.scrollWidth > el.clientWidth+1')
                        close()
                assert disk.read_text() == source and messages() == []
                open_prompt(); assert prompt.input_value() == 'hjkl'
                prompt.fill('Tighten the claim')
                if mode == 'extended' and os.environ.get('MATSUGIT_TEST_ARTIFACTS'):
                    artifacts = Path(os.environ['MATSUGIT_TEST_ARTIFACTS'])
                    artifacts.mkdir(parents=True,exist_ok=True)
                    page.screenshot(path=str(artifacts/'slide-agent-desktop.png'))
                    page.set_viewport_size({'width':390,'height':844})
                    page.screenshot(path=str(artifacts/'slide-agent-mobile.png'))
                    page.set_viewport_size({'width':1440,'height':900})
                if not mode:
                    assert send.is_disabled()
                    assert 'cannot send' in status.inner_text()
                    frame.locator('#slide-agent-copy').click()
                    frame.locator('#slide-agent-request-panel').wait_for()
                    assert 'Tighten the claim' in frame.locator('#slide-agent-request').input_value()
                    assert messages() == [] and disk.read_text() == source
                    close(); page.close(); continue

                assert send.inner_text() == 'Send'
                send.click()
                wait(frame, 'document.querySelector("#slide-agent-status").textContent === "Sent to current chat."')
                assert send.is_disabled()
                assert len(messages()) == 1
                message = messages()[0]
                assert message['role'] == 'user'
                if mode == 'extended':
                    assert message['_meta']['openai/message'] == {'target':'active','send':True}
                else:
                    assert 'openai/message' not in message.get('_meta',{})
                text = message['content'][0]['text']
                assert 'Tighten the claim' in text and 'Evidence one.' in text
                assert 'Private neighbor' not in text
                assert str(disk) in text
                assert disk.read_text() == source
                close()
                if mode == 'standard':
                    story.click()
                    frame.locator('#story-agent-prompt').fill('Lead with evidence')
                    frame.locator('#story-agent-send').click()
                    wait(frame, 'document.querySelector("#story-agent-status").textContent.includes("Sent.")')
                    outline_request = messages()[-1]['content'][0]['text']
                    assert 'Private neighbor' not in outline_request and 'Another claim' in outline_request
                    ticket = re.search(r'with ticket ([0-9a-f-]{36})', outline_request).group(1)
                    reply = {'method':'tools/call','params':{'name':'matsugit_propose_story', 'arguments':{
                        'ticket':ticket,'plan':{'reason':'Decision first','slides':[{'slide':2},{'slide':1}]}}}}
                    with urlopen(Request(base+'/rpc',data=json.dumps(reply).encode())) as response:
                        assert not json.load(response)['result'].get('isError')
                    frame.locator('#story-agent-check').click()
                    frame.locator('#story-agent-apply').wait_for()
                    edit(source+'\nNew typing while the proposal was pending.\n')
                    frame.locator('#story-agent-apply').click()
                    wait(frame, 'document.querySelector("#story-agent-status").textContent.includes("Nothing applied")')
                    assert disk.read_text() == source and frame.evaluate('matsugitWorkspace.editor.state.doc.toString()').endswith('pending.\n')
                    assert not errors, errors
                    page.close(); continue

                # An explicit Save and send writes the current draft before dispatch.
                changed = source.replace('Evidence one.', 'Edited evidence.')
                edit(changed)
                open_prompt(); prompt.fill('Polish the title')
                assert send.inner_text() == 'Save and send'
                assert disk.read_text() == source
                send.click()
                wait(frame, 'document.querySelector("#slide-agent-status").textContent === "Sent to current chat."')
                assert disk.read_text() == changed
                assert len(messages()) == 2 and 'Edited evidence.' in messages()[-1]['content'][0]['text']
                close()

                # A pending prompt cannot retarget after an edit, even in the same file.
                open_prompt(); prompt.fill('Keep this instruction')
                edit(changed+'\nAnother edit\n')
                send.click()
                wait(frame, 'document.querySelector("#slide-agent-status").textContent.includes("document changed")')
                assert len(messages()) == 2 and prompt.input_value() == 'Keep this instruction'
                close()
                frame.locator('#save').click(); saved()
                open_prompt(); assert prompt.input_value() == 'Keep this instruction'

                # Failure after delivery is not retried, and the request stays available.
                with urlopen(Request(base+'/test-fail-chat',method='POST')) as response: response.read()
                send.click()
                wait(frame, 'document.querySelector("#slide-agent-status").textContent.includes("Delivery unconfirmed")')
                assert len(messages()) == 3 and send.is_disabled()
                assert prompt.input_value() == 'Keep this instruction'
                close()

                # A dirty draft with a stale etag is never sent or overwritten.
                edit(changed+'\nDraft only\n')
                open_prompt(); prompt.fill('Do not lose my edit')
                disk.write_text(changed+'\nExternal edit\n')
                send.click()
                wait(frame, '!document.querySelector("#slide-agent-send").getAttribute("aria-busy").includes("true")')
                assert len(messages()) == 3
                assert 'Draft only' in frame.evaluate('matsugitWorkspace.editor.state.doc.toString()')
                assert 'External edit' in disk.read_text()
                assert 'Sent to current chat' not in status.inner_text()
                assert not errors, errors
                page.screenshot(path=str(Path(tmp)/'ai-prompt.png'))
                print('PASS: sparkles in both modes, responsive prompt, scoped current-chat send, explicit save, stale draft/save refusal, no delivery retries, prompt retention')
                page.close()
            finally:
                host.terminate(); host.wait(timeout=20)
        browser.close()
print('PASS: standard MCP and OpenAI active-chat transport; unsupported-host copy fallback')
