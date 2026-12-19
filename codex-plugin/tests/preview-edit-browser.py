"""One Markdown draft, including edits started from either rendered view."""
import json
from pathlib import Path
import runpy
import tempfile

h = runpy.run_path(str(Path(__file__).with_name('onboarding-browser.py')))
gate = """if (window === top) {
  const original=fetch;
  window.fetch=async (url,options)=>{
    if (url==='/rpc' && window.hold && JSON.parse(options.body).params?.name==='matsugit_preview') {
      await new Promise(done=>window.resume=done);
    }
    return original(url,options);
  };
}"""
first = 'Compare morning and evening orders.'
second = 'Compare like shifts before deciding.'
source = ('---\nslide-layout: structured\nslide-title-page: false\n---\n\n## Pilot {#test}\n\n'
          +first+'\n\nDuplicate.\n\nDuplicate.\n\n## Next steps\n\nDetails.\n')


def exercise(page, frame):
    preview = frame.frame_locator('#preview')
    pencil = frame.locator('#edit-preview-text')
    dialog = frame.get_by_role('dialog',name='Edit text')
    current = 'window.matsugitWorkspace?.state.renderedRevision === window.matsugitWorkspace?.state.revision && !window.matsugitWorkspace?.state.rendering'
    def content():
        return frame.evaluate('matsugitWorkspace.editor.state.doc.toString()')
    def open_edit(label):
        visible = preview.get_by_text(label,exact=True).first
        visible.wait_for(timeout=120000)
        h['wait'](frame,current)
        frame.locator('#preview-stale').wait_for(state='hidden')
        visible.hover()
        pencil.click(timeout=5000)
        dialog.wait_for()
        assert dialog.get_by_label('Preview text').input_value() == label
    for fmt in ('slides','document'):
        frame.locator(f'[data-format="{fmt}"]').click()
        before=preview.get_by_text(first,exact=True).first
        before.wait_for(timeout=120000)
        frame.locator('#preview-stale').wait_for(state='hidden')
        # Hold the real preview response. No temporary text belongs to a
        # confirmed revision and Undo must restore it before the worker runs.
        page.evaluate('window.hold=true; window.resume=null')
        frame.evaluate("""() => {
          const e=matsugitWorkspace.editor;
          for(const v of ['one','two']) {
            const p=e.state.doc.toString().indexOf('orders.');
            e.dispatch({changes:{from:p,insert:v+' '},userEvent:'input.type'});
          }
        }""")
        page.wait_for_function('!!window.resume')
        preview.get_by_text(first.replace('orders.', 'one two orders.'),exact=True).first.wait_for(timeout=5000)
        assert frame.locator('#preview-stale').is_visible()
        assert not frame.evaluate(current)
        assert file.read_text()==source
        while content()!=source:
            frame.locator('#undo').click(timeout=3000)
        before.wait_for(timeout=5000)
        page.evaluate('window.hold=false;window.resume()')
        h['wait'](frame,current)
        open_edit(first)
        dialog.get_by_label('Preview text').fill(second)
        dialog.get_by_text('Apply',exact=True).click()
        assert content() == source.replace(first,second)
        assert file.read_text() == source
        preview.get_by_text(second,exact=True).first.wait_for(timeout=120000)
        frame.locator('#undo').click()
        assert content() == source
        preview.get_by_text(first,exact=True).first.wait_for(timeout=120000)
        preview.get_by_text('Duplicate.',exact=True).first.hover()
        page.wait_for_timeout(450)
        assert pencil.is_hidden()
        print(fmt, 'preview edited and undone in one draft without a save.',flush=True)

    open_edit(first)
    dialog.get_by_label('Preview text').fill(second)
    frame.evaluate("""() => { const e=matsugitWorkspace.editor;
      e.dispatch({changes:{from:e.state.doc.length,insert:'New local edit.'}}); }""")
    dialog.get_by_text('Apply',exact=True).click()
    assert 'draft changed' in dialog.inner_text()
    assert content() == source+'New local edit.'
    assert file.read_text() == source
    page.keyboard.press('Escape')


with tempfile.TemporaryDirectory() as root:
    file = Path(root)/'Review.md'
    file.write_text(source)
    h['session']({'MATSUGIT_TEST_SOURCE':str(file),'MATSUGIT_TEST_OPEN_OPTIONS':json.dumps(
        dict(layout='split',format='slides',editor='visual',autosave=False))},'',exercise,init_script=gate)
