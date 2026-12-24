"""Exercise the same generated documents as test_workflow_corpus in a real player.

The default is a short smoke test. MATSUGIT_CORPUS_CASES=all runs 100 clean
sessions. A list of case numbers can replay just the affected cases.
"""
import json
import os
from pathlib import Path
import runpy
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
host = runpy.run_path(str(Path(__file__).with_name('onboarding-browser.py')))
corpus = runpy.run_path(str(ROOT / 'tests/test_workflow_corpus.py'))


def check_document(file, shape, variant):
    original = file.read_bytes()
    source = file.read_text()
    key = 'Review of a recommendation' if variant == 6 else 'Review'

    def exercise(page, frame):
        for fmt in ('slides', 'document'):
            if fmt == 'document':
                frame.locator('[data-format="document"]').click()
            host['wait'](frame, f"""!!window.matsugitWorkspace?.state.rendered?.{fmt} &&
                matsugitWorkspace.state.format==='{fmt}' && !matsugitWorkspace.state.rendering &&
                matsugitWorkspace.state.revision===matsugitWorkspace.state.renderedRevision""")
            assert frame.evaluate('matsugitWorkspace.editor.state.doc.toString()') == source
            assert frame.evaluate('matsugitWorkspace.state.editorMode') == 'visual'
            player = frame.locator('#preview').element_handle().content_frame()
            player.locator('h2', has_text=key).first.wait_for(state='attached')
            if fmt == 'slides':
                player.wait_for_function('window.Reveal?.isReady() && !!window.matsugitFit')
                report = player.evaluate("""async () => {
                  const slide = Reveal.getSlides().find(s => s.querySelector('h2')?.textContent.includes('Review'));
                  const pos = Reveal.getIndices(slide);
                  Reveal.configure({transition:'none'});
                  Reveal.slide(pos.h,pos.v);
                  await document.fonts.ready;
                  await new Promise(requestAnimationFrame);
                  Reveal.layout(); matsugitFit.fitSlide(slide);
                  const r = matsugitFit.measure(slide);
                  return {id:slide.id, visible:slide.getBoundingClientRect().width>100,
                          overflow:r.overflow, overlap:r.overlap, broken:r.broken};
                }""")
                assert report['visible'] and not any(report[k] for k in ('overflow','overlap','broken')), report
            else:
                assert player.evaluate("document.documentElement.scrollWidth <= innerWidth+2")
                assert 'DetailOnly' in player.locator('body').text_content()
            if shape == 'matrix':
                assert player.locator('thead').filter(has_text='Pilot milestones').locator('tr').count() >= 2
                assert player.locator('th[colspan="2"]').count() >= 1
            if shape == 'table':
                cell = player.locator('td').filter(has_text='Confirm.').first
                assert cell.locator('br').count() and 'Notify.' in cell.text_content()
            assert file.read_bytes() == original
            assert frame.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
    host['session']({'MATSUGIT_TEST_SOURCE':str(file), 'MATSUGIT_TEST_OPEN_OPTIONS':json.dumps(
        dict(layout='split', format='slides', editor='visual', autosave=False))}, '', exercise)


if __name__ == '__main__':
    cases = os.environ.get('MATSUGIT_CORPUS_CASES', '11,22')
    chosen = range(100) if cases == 'all' else [int(i) for i in cases.split(',')]
    for case in chosen:
        if not 0 <= case < 100:
            raise SystemExit('Expected a case number between 0 and 99')
        shape, variant = list(corpus['SHAPES'])[case // 10], case % 10
        print(f'Case {case}: {shape}, variation {variant}', flush=True)
        with tempfile.TemporaryDirectory(prefix='matsugit-workflow-') as temp:
            file = Path(temp) / 'Review.md'
            file.write_bytes(corpus['example'](shape, variant).encode('utf-8'))
            check_document(file, shape, variant)
        print(f'PASS {case}: both previews, intact original', flush=True)
