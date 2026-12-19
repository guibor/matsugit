"""Switch which sections are presented, without making an alternate source file."""
import json
import os
from pathlib import Path
import runpy
import tempfile

helpers = runpy.run_path(str(Path(__file__).with_name('onboarding-browser.py')))
original = ('# Decision\n\n## Evidence {#one}\n\nOriginal observation.\n\n'
            '## Evidence {#two .skip-slide}\n\nSecond observation.\n\n'
            '## Recommendation\n\nProceed with the trial.\n\n'
            '<!-- matsugit:export-end -->\n\n## Working notes\n\nPrivate.\n')


def exercise(page, frame):
    helpers['wait'](frame, 'window.matsugitWorkspace?.editor.state.doc.length > 0 && !matsugitWorkspace.state.loading')
    frame.locator('button[data-layout=story]').click()
    picker = frame.get_by_role('button', name='Choose slides to present')
    choices = frame.locator('#slide-choices input')
    apply = frame.locator('#slide-choice-apply')
    text = 'matsugitWorkspace.editor.state.doc.toString()'
    for width in [1170, 380]:
        page.set_viewport_size(dict(width=width, height=800))
        picker.click()
        assert choices.count() == 3
        assert [box.is_checked() for box in choices.all()] == [True, False, True]
        assert apply.is_disabled()
        assert frame.locator('#slide-selection').evaluate('el => el.scrollWidth <= el.clientWidth')
        if folder := os.environ.get('MATSUGIT_SCREENSHOTS'):
            page.screenshot(path=str(Path(folder)/f'selection-{width}.png'))
        frame.locator('#slide-choice-none').click()
        assert apply.is_disabled()
        frame.locator('#slide-choice-all').click()
        assert apply.is_enabled()
        page.keyboard.press('Escape')
        assert frame.evaluate(text) == original
    picker.click()
    choices.nth(0).uncheck()
    choices.nth(1).check()
    apply.click()
    expected = original.replace('{#one}', '{#one .skip-slide}').replace('{#two .skip-slide}', '{#two}')
    assert frame.evaluate(text) == expected
    page.keyboard.press('Control+z')
    helpers['wait'](frame, text + '===' + json.dumps(original))
    picker.click()
    choices.nth(1).check()
    frame.evaluate("matsugitWorkspace.editor.dispatch({changes:{from:0,insert:'\\n'}})")
    apply.click()
    assert frame.evaluate(text) == '\n' + original
    assert source.read_text() == original


with tempfile.TemporaryDirectory() as root:
    source = Path(root) / 'decision.md'
    source.write_text(original)
    helpers['session']({'MATSUGIT_TEST_SOURCE':str(source),'MATSUGIT_TEST_OPEN_OPTIONS':
        json.dumps(dict(layout='source',format='slides',editor='visual',autosave=False))}, '', exercise)
print('PASS: Story selection, cancellation, one Undo, stale dialog, desktop and narrow panel.')
