"""Measure synchronous editor work, without timing host transport or Quarto."""
import json
from pathlib import Path
import runpy
import tempfile

h = runpy.run_path(str(Path(__file__).with_name('onboarding-browser.py')))
paragraph = "Review the trial and compare the observed delivery times with the original promise. "


def exercise(page, frame):
    h['wait'](frame, 'window.matsugitWorkspace?.editor.state.doc.length > 20000 && !matsugitWorkspace.state.loading')
    page.wait_for_timeout(600)
    for mode in ('visual', 'raw'):
        frame.locator(f'[data-editor="{mode}"]').click()
        page.wait_for_timeout(300)
        data = frame.evaluate("""() => {
          const e=matsugitWorkspace.editor, original=e.state.doc.toString();
          const at=original.indexOf("Review the trial")+10;
          const cursor=[], keys=[];
          for(let n=0; n<25; n++) {
            const t=performance.now();
            e.dispatch({selection:{anchor:at+n}});
            const end=performance.now();
            e.dispatch({changes:{from:at+n,insert:"x"},userEvent:"input.type"});
            if(n>=5){cursor.push(end-t);keys.push(performance.now()-end);}
          }
          if (e.state.doc.toString()!==original.slice(0,at)+"x".repeat(25)+original.slice(at))
            throw Error('A keystroke changed more than the insertion');
          e.dispatch({changes:{from:at,to:at+25,insert:""}});
          const stats=s=>{s.sort((a,b)=>a-b);return {median:s[10],p95:s[18]}};
          return {mode:matsugitWorkspace.state.editorMode,length:original.length,cursor:stats(cursor),typing:stats(keys)};
        }""")
        print(mode, data, flush=True)
        assert frame.evaluate('matsugitWorkspace.editor.state.doc.toString()') == source
        assert file.read_text() == source

    # Cached fold and navigation positions must move along with an insertion.
    at = source.index('Review the trial') + 7
    updated = source[:at] + 'today ' + source[at:]
    frame.evaluate("""at => {
      const e=matsugitWorkspace.editor;
      e.dispatch({selection:{anchor:at}});
      e.dispatch({changes:{from:at,insert:"today "},selection:{anchor:at+6},userEvent:"input.type"});
      e.dispatch({selection:{anchor:e.state.doc.toString().indexOf('::: takeaway')},scrollIntoView:true});
      e.focus();
    }""", at)
    heading = frame.locator('.cm-line:has-text("::: takeaway")').first
    heading.wait_for(state='visible', timeout=3000)
    bounds = heading.bounding_box()
    gutter = frame.locator('.cm-foldGutter').bounding_box()
    page.mouse.click(gutter['x'] + gutter['width']/2, bounds['y'] + bounds['height']/2)
    marker = heading.locator('.cm-foldPlaceholder')
    marker.wait_for(state='visible', timeout=3000)
    assert heading.evaluate('e=>e.nextElementSibling.textContent.trim()') == ''
    marker.click()
    marker.wait_for(state='hidden', timeout=3000)
    assert 'Match the order mix.' in heading.evaluate('e=>e.nextElementSibling.textContent')
    frame.locator('.rail-slide[data-index="1"]').click(timeout=3000)
    assert frame.evaluate('matsugitWorkspace.editor.state.selection.main.head') == updated.index('## Trial 1\n')
    assert frame.evaluate('matsugitWorkspace.editor.state.doc.toString()') == updated
    assert file.read_text() == source


with tempfile.TemporaryDirectory() as temp:
    file = Path(temp)/'editing.md'
    source = ''.join(f'## Trial {i}\n\n### Compare shifts\n\n:::: columns\n\n#### Evidence\n\n{paragraph * 7}\n\n'
                     f'#### Result\n\n{paragraph * 3}\n\n::::\n\n| Week | Minutes |\n|---|---|\n| {i} | 15 |\n\n'
                     '::: takeaway\nMatch the order mix.\n:::\n\n' for i in range(100))
    file.write_text(source)
    h['session']({'MATSUGIT_TEST_SOURCE':str(file),'MATSUGIT_TEST_OPEN_OPTIONS':json.dumps(
        dict(layout='source',format='document',editor='visual',autosave=False))},'',exercise)
