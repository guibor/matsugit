"""An ordered audience view, including the delivered ZIP, from one unsaved edit."""
import json
from pathlib import Path
import runpy
import tempfile
import zipfile

h=runpy.run_path(str(Path(__file__).with_name('onboarding-browser.py')))
source='''---
title: Report
slide-layout: structured
slide-title-page: false
---

## Decision

Discuss today.

::: notes
HIDDENNOTE
:::

## Measurements {#results}

### Faster service

DETAILEDRESULT

::: takeaway
Repeat next week.
:::

## Private

![HIDDENIMAGE](missing.png)
'''


def exercise(page,frame):
    h['wait'](frame,'window.matsugitWorkspace?.editor?.state.doc.toString().includes("HIDDENNOTE") && !matsugitWorkspace.state.loading')
    frame.locator('#audience-story').click(timeout=8000)
    dlg=frame.locator('#audience-dialog')
    dlg.get_by_label('View name').fill('leads')
    dlg.get_by_role('checkbox',name='Decision').check()
    dlg.get_by_role('checkbox',name='Measurements').check()
    dlg.get_by_label('Detail for Measurements').select_option('brief')
    dlg.get_by_role('button',name='Move Measurements up').click()
    assert dlg.locator('li').first.inner_text().startswith('Measurements')
    assert dlg.evaluate('(d)=>d.scrollWidth<=d.clientWidth+1')
    dlg.locator('#audience-peek').click()
    frame.locator('#slide-peek iframe').wait_for(timeout=120000)
    frame.frame_locator('#slide-peek iframe').get_by_text('Faster service',exact=True).first.wait_for(timeout=45000)
    assert 'DETAILEDRESULT' not in frame.frame_locator('#slide-peek iframe').locator('body').inner_text()
    frame.locator('#slide-peek button').first.click()
    assert frame.evaluate('matsugitWorkspace.editor.state.doc.toString()')==source
    dlg.locator('#audience-apply').click()
    draft=frame.evaluate('matsugitWorkspace.editor.state.doc.toString()')
    assert 'leads: ["results/brief", "section-decision"]' in draft,draft
    assert '## Decision {#section-decision}' in draft,draft
    frame.locator('#download').click()
    h['wait'](frame,'!document.getElementById("export-run").disabled')
    frame.locator('#export-audience').select_option('leads')
    assert frame.locator('#audience-summary').is_visible()
    assert frame.locator('#audience-review li').count()==2
    assert frame.locator('#export-format option[value=source]').evaluate('el=>el.disabled'),frame.locator('#export-dialog').inner_html()
    frame.locator('#export-format').select_option('zip')
    frame.locator('#export-destination').select_option('local')
    frame.locator('#export-run').click()
    h['wait'](frame,'!document.getElementById("export-run").disabled',180)
    assert frame.locator('#export-saved-path').is_visible(),frame.locator('#export-progress').inner_text()
    saved=Path(frame.locator('#export-saved-path').input_value())
    assert saved==Path(root)/'Downloads'/'Report-leads.zip',saved
    with zipfile.ZipFile(saved) as archive:
        for file in archive.namelist():
            data=archive.read(file)
            for rejected in (b'DETAILEDRESULT',b'HIDDENNOTE',b'HIDDENIMAGE',b'missing.png'):
                assert rejected not in data,(file,rejected)
        for file in ('slides.html','index.html','source.md'):
            data=archive.read(file)
            assert data.index(b'Faster service')<data.index(b'Discuss today.'), file
    frame.locator('#export-audience').select_option('')
    assert not frame.locator('#export-saved-path').is_visible()
    assert not frame.locator('#export-ready').is_visible()
    frame.locator('#export-audience').select_option('leads')
    frame.evaluate("""()=>{
        const e=matsugitWorkspace.editor,pos=e.state.doc.toString().indexOf('#results}');
        e.dispatch({changes:{from:pos+1,to:pos+8,insert:'renamed'}});
    }""")
    frame.locator('#export-run').click()
    assert 'missing' in frame.locator('#export-progress').inner_text().lower()
    assert not frame.locator('#audience-summary').is_visible()
    assert list(saved.parent.iterdir())==[saved]
    frame.locator('#close-export').click()
    frame.locator('#undo').click()
    assert frame.evaluate('matsugitWorkspace.editor.state.doc.toString()')==draft
    frame.locator('#undo').click()
    assert frame.evaluate('matsugitWorkspace.editor.state.doc.toString()')==source
    assert path.read_text()==source
    print('Ordered view, preview, ZIP source and both formats, undo, no original edits.')


with tempfile.TemporaryDirectory() as root:
    path=Path(root)/'Report.md'
    path.write_text(source)
    h['session']({'HOME':root,'USERPROFILE':root,'MATSUGIT_TEST_SOURCE':str(path),'MATSUGIT_TEST_OPEN_OPTIONS':json.dumps(
        dict(layout='story',format='document',editor='visual',autosave=False))},'',exercise)
