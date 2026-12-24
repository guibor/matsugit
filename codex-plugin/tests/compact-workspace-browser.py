"""A narrow host must keep essential actions accessible without moving the draft."""
import json
from pathlib import Path
import runpy
import tempfile

helper = runpy.run_path(str(Path(__file__).with_name('onboarding-browser.py')))


def exercise(page, frame):
    helper['wait'](frame, 'window.matsugitWorkspace?.state.session && !matsugitWorkspace.state.loading')
    for width in (1440, 930, 670, 390, 320):
        page.set_viewport_size({'width':width, 'height':830})
        frame.wait_for_function('w=>innerWidth===w',arg=width)
        if width < 1050:
            frame.locator('#preview-options').click()
            assert frame.locator('#theme').is_visible()
            frame.locator('#auto').uncheck()
            frame.locator('#sync').uncheck()
            page.keyboard.press('Escape')
            assert not frame.locator('#theme').is_visible()
            assert frame.evaluate("document.activeElement.id==='preview-options'")
        frame.locator('#more').click()
        frame.locator('#setup-check').wait_for()
        assert frame.evaluate("document.getElementById('more-panel').getBoundingClientRect().left>=0")
        page.keyboard.press('Escape')
        bounds = frame.evaluate("""() => {
          const controls=[...document.querySelectorAll('header .actions>button,nav button, .ff-deck-settings')];
          return controls.filter(b=>b.offsetWidth).map(b=>{
            const r=b.getBoundingClientRect();
            return [b.id || b.textContent,r.left,r.right,innerWidth,b.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))];
          })
        }""")
        for label,left,right,limit,reachable in bounds:
            assert left>=0 and right<=limit+.5 and reachable,(width,label,left,right,limit,reachable)
        assert frame.evaluate("document.documentElement.scrollWidth<=innerWidth")
    frame.locator('#split-view').click()
    assert frame.locator('#preview-pane').is_visible()
    assert frame.locator('button[data-layout=source]').get_attribute('aria-pressed')=='true'
    frame.locator('#split-view').click()
    assert not frame.locator('#preview-pane').is_visible()
    frame.get_by_role('button',name='Read',exact=True).click()
    assert not frame.locator('#insert').is_visible()
    assert frame.locator('[data-format=slides]').get_attribute('aria-pressed')=='true'
    frame.locator('button[data-layout=source]').click()
    assert frame.locator('#insert').is_visible()
    assert frame.evaluate('matsugitWorkspace.editor.state.doc.toString()') == source == file.read_text()
    print('Compact controls: 5 widths, preview preferences, More, split toggle and draft intact.')


with tempfile.TemporaryDirectory() as root:
    file = Path(root)/'Review.md'
    source = '---\ntitle: A deliberately long deck title with many words\n---\n\n## Delivery\n\nTiming.\n'
    file.write_text(source)
    helper['session']({'MATSUGIT_TEST_SOURCE':str(file),'MATSUGIT_TEST_OPEN_OPTIONS':json.dumps(
        dict(layout='source',format='slides',editor='visual',autosave=False))},'',exercise)
