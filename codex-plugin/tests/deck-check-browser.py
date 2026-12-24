"""Measure an unseen problem without navigating or editing the author's deck."""
import json
from pathlib import Path
import runpy
import tempfile

h=runpy.run_path(str(Path(__file__).with_name('onboarding-browser.py')))
source='---\nslide-title-page: false\nslide-layout: structured\n---\n\n'
for i in range(1,7):
    source+=f'## Stage {i} {{#stage-{i}}}\n\n'
    source+=''.join(f'- Evidence row number {j}.\n' for j in range(24 if i==6 else 3))+'\n'


def test(page,frame):
    h['wait'](frame,'window.matsugitWorkspace?.state.rendered?.slides && !matsugitWorkspace.state.rendering',90)
    preview=frame.locator('#preview').element_handle().content_frame()
    preview.wait_for_function("window.Reveal?.isReady() && Reveal.getCurrentSlide().id==='stage-1'")
    frame.locator('#check-status').click()
    pos=frame.evaluate('matsugitWorkspace.editor.state.selection.main.head')
    measure=frame.locator('#check-slides')
    measure.click()
    h['wait'](frame,'document.getElementById("check-slides-status").textContent.includes("Measured 6 of 6")',25)
    finding=frame.locator('.check-item[data-code="rendered-fit"]',has_text="Content doesn't fit")
    assert finding.count()==1 and 'Stage 6' in finding.inner_text()
    assert preview.evaluate("Reveal.getCurrentSlide().id")=='stage-1'
    assert frame.evaluate('matsugitWorkspace.editor.state.selection.main.head')==pos
    assert frame.evaluate('matsugitWorkspace.editor.state.doc.toString()')==source==file.read_text()
    assert not frame.locator('iframe[aria-hidden=true]').count()
    frame.evaluate("""()=>{
      const e=matsugitWorkspace.editor, at=e.state.doc.toString().indexOf('Evidence');
      e.dispatch({changes:{from:at,insert:'A '}});
    }""")
    assert frame.locator('#check-slides-status').text_content()==''
    h['wait'](frame,'matsugitWorkspace.state.revisions.slides===matsugitWorkspace.state.revision && !matsugitWorkspace.state.rendering',60)
    measure.click()
    assert frame.locator('iframe[aria-hidden=true]').count()==1
    frame.evaluate("""()=>{
      const e=matsugitWorkspace.editor, at=e.state.doc.toString().indexOf('Evidence');
      e.dispatch({changes:{from:at,insert:'New '}});
    }""")
    h['wait'](frame,'!document.querySelector("iframe[aria-hidden=true]")')
    assert 'Measured 6' not in frame.locator('#check-slides-status').inner_text()
    assert source==file.read_text()
    print('Checked all slides without navigating, retained draft, invalidated stale scan.')


with tempfile.TemporaryDirectory() as temp:
    file=Path(temp)/'Check.md'
    file.write_text(source)
    h['session']({'MATSUGIT_TEST_SOURCE':str(file),'MATSUGIT_TEST_OPEN_OPTIONS':json.dumps(
        dict(layout='split',format='slides',editor='visual',autosave=False))},'',test)
