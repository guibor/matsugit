"""Open, edit and reopen a pipe table with hard breaks in the visual editor."""
from pathlib import Path
import json
import runpy
import tempfile

helpers = runpy.run_path(str(Path(__file__).with_name('onboarding-browser.py')))
wait = helpers['wait']
original = ('## Pilot\n\n| Stage | Notes |\n|---|---|\n'
            '| Draft | • **First:** prepare<br>• test<br><br>Deliver |\n\n## Next steps\n')


def exercise(page, frame):
    wait(frame, '!!window.matsugitWorkspace?.state.rendered')
    draft = lambda: frame.evaluate('matsugitWorkspace.editor.state.doc.toString()')
    # No existing selection. Ordinary deletion must still protect the widget.
    frame.evaluate("""() => {
        const e=matsugitWorkspace.editor, s=e.state.doc.toString();
        e.dispatch({selection:{anchor:0}});
        e.dispatch({changes:{from:s.indexOf('|'),to:s.lastIndexOf('|')+1,insert:''},
                    userEvent:'delete.backward'});
    }""")
    assert draft() == original
    for edit in (True, False):
        frame.locator('.ff-table-scroll td').first.click()
        wait(frame, 'matsugitWorkspace.tables.rich?.isEditable && !document.getElementById("table-apply").disabled')
        notes = frame.locator('#table-content td').nth(1)
        assert notes.locator('br').count() == 3
        assert notes.locator('strong').text_content() == 'First:'
        if edit:
            page.keyboard.insert_text('New ')
            frame.locator('#table-apply').click()
            wait(frame, '!document.getElementById("table-dialog").open')
            text = draft()
            assert 'New Draft' in text and '<br><br>Deliver' in text and '## Next steps' in text, text
            frame.locator('#undo').click()
            assert draft() == original
            frame.locator('#redo').click()
            assert draft() == text
        else:
            assert 'New Draft' in frame.locator('#table-content td').first.inner_text()
            # Simulate a host filter refusing the replacement without an exception.
            page.keyboard.insert_text('Final ')
            frame.evaluate("""() => {
                const e=matsugitWorkspace.editor, dispatch=e.dispatch;
                e.dispatch=function(spec) {
                    if (spec.userEvent==='input.table') {e.dispatch=dispatch;return;}
                    return dispatch.call(this,spec);
                };
            }""")
            frame.locator('#table-apply').click()
            wait(frame, 'document.getElementById("table-status").textContent.includes("did not accept")', 20)
            assert draft() == text
            assert frame.evaluate('matsugitWorkspace.tables.pending()')
            assert 'Final New Draft' in frame.locator('#table-content td').first.inner_text()
            frame.locator('#table-apply').click()
            wait(frame, '!document.getElementById("table-dialog").open')
            assert 'Final New Draft' in draft() and '<br><br>Deliver' in draft()
    assert source.read_text() == original


with tempfile.TemporaryDirectory() as temp:
    source = Path(temp) / 'pilot.md'
    source.write_text(original)
    helpers['session']({'MATSUGIT_SHOWCASE_SOURCE': str(source), 'MATSUGIT_TEST_OPEN_OPTIONS':
                        json.dumps({'layout':'split','format':'document','editor':'visual'})}, '', exercise)
