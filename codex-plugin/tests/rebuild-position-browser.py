"""Inspect the first revealed slide, not just the location after Follow catches up."""
import json
from pathlib import Path
import runpy
import tempfile

h=runpy.run_path(str(Path(__file__).with_name('onboarding-browser.py')))
source='## Pickup\n\nCollect in store.\n\n## Delivery\n\nBring it home.\n'

# Capture the slide synchronously at the first reveal, before another message
# from the parent can move it. No reference to the private editor state.
probe="""new MutationObserver(()=>{
    if (document.documentElement?.classList.contains('matsugit-positioning')) window.wasPositioning=true;
    else if (window.wasPositioning && !window.firstShown)
      window.firstShown=window.Reveal?.getCurrentSlide()?.querySelector('h2')?.textContent;
}).observe(document,{childList:true,attributes:true,attributeFilter:['class'],subtree:true})"""

def exercise(page,frame):
    def settled():
        h['wait'](frame,'window.matsugitWorkspace?.state.rendered && !matsugitWorkspace.state.rendering && '
            'matsugitWorkspace.state.renderedRevision===matsugitWorkspace.state.revision && document.getElementById("preview-stale").hidden')
    def preview(): return frame.locator('#preview').element_handle().content_frame()
    settled()
    def append(title):
        frame.evaluate("""title=>{const e=matsugitWorkspace.editor, n=e.state.doc.length;
          const insert='\\n## '+title+'\\n\\nNew content.';
          e.dispatch({changes:{from:n,insert},selection:{anchor:n+insert.length},userEvent:'input.type'});}""",title)
        settled()
    append('Evening delivery')
    assert preview().evaluate('window.firstShown')=='Evening delivery'
    frame.locator('#sync').uncheck()
    preview().evaluate('Reveal.slide(0)')
    h['wait'](frame,'matsugitWorkspace.state.positions.slides.h===0')
    append('Next day')
    assert preview().evaluate("Reveal.getCurrentSlide().querySelector('h2').textContent")=='Pickup'
    assert Path(frame.evaluate('matsugitWorkspace.state.path')).read_text()==source

with tempfile.TemporaryDirectory() as tmp:
    path=Path(tmp)/'delivery.md'
    path.write_text(source)
    h['session']({'MATSUGIT_TEST_SOURCE':str(path),'MATSUGIT_TEST_OPEN_OPTIONS':
        json.dumps({'layout':'split','format':'slides','editor':'visual','autosave':False})},'',exercise,init_script=probe)
print('PASS: first revealed slide follows the edit; Follow off preserves the preview position.')
