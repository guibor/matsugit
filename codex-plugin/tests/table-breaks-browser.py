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
            text = frame.evaluate('matsugitWorkspace.editor.state.doc.toString()')
            assert 'New Draft' in text and '<br><br>Deliver' in text and '## Next steps' in text
        else:
            assert 'New Draft' in frame.locator('#table-content td').first.inner_text()
    assert source.read_text() == original


with tempfile.TemporaryDirectory() as temp:
    source = Path(temp) / 'pilot.md'
    source.write_text(original)
    helpers['session']({'MATSUGIT_SHOWCASE_SOURCE': str(source), 'MATSUGIT_TEST_OPEN_OPTIONS':
                        json.dumps({'layout':'split','format':'document','editor':'visual'})}, '', exercise)
