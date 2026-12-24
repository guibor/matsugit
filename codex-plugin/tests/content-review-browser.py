"""Draft-only review, safe slide breaks, and a quiet document mode."""
import json
from pathlib import Path
import runpy
import tempfile

h = runpy.run_path(str(Path(__file__).with_name('onboarding-browser.py')))
source = """---
title: Results
slide-layout: structured
slide-title-page: false
---

## Findings

### The pilot

""" + ''.join(f'- Evidence {n}: The team checked another batch of records and confirmed the same behavior in every region.\n'
              for n in range(12)) + """
::: takeaway
Schedule the next review.
:::

## Summary

Coverage reached 97% in 2025.

## Data

| Year | Coverage |
|---|---|
| 2025 | 96% |
"""


def exercise(page, frame):
    draft = 'matsugitWorkspace.editor.state.doc.toString()'
    h['wait'](frame,'window.matsugitWorkspace?.state.rendered?.slides && !matsugitWorkspace.state.rendering')
    frame.locator('#check-status').click()
    panel = frame.locator('#check-panel')
    panel.get_by_text('Preview split', exact=True).wait_for(timeout=20000)
    for accept in (False,True):
        panel.get_by_text('Preview split', exact=True).click(timeout=10000)
        frame.frame_locator('#slide-peek iframe').get_by_text('Findings',exact=True).first.wait_for(timeout=90000)
        assert frame.evaluate(draft) == source
        frame.locator('#slide-peek button').first.click()
        panel.get_by_text('Insert break' if accept else 'Cancel',exact=True).click(timeout=12000)
        expected = source.replace('- Evidence 6:', '\n---\n\n- Evidence 6:') if accept else source
        assert frame.evaluate(draft) == expected
    frame.locator('#undo').click()
    assert frame.evaluate(draft) == path.read_text() == source
    frame.locator('button[data-format="document"]').click()
    if not panel.is_visible():
        frame.locator('#check-status').click()
    panel.get_by_text('Show evidence',exact=True).click()
    assert frame.evaluate('matsugitWorkspace.editor.state.selection.main.head') == source.index('| 2025')
    assert not panel.get_by_text('Preview split',exact=True).count()
    assert frame.evaluate(draft) == source
    print('Split preview, cancel, apply, undo, evidence jumps and document filters verified.')


with tempfile.TemporaryDirectory() as root:
    path=Path(root)/'Results.md'
    path.write_text(source)
    h['session']({'MATSUGIT_TEST_SOURCE':str(path),'MATSUGIT_TEST_OPEN_OPTIONS':json.dumps(
        dict(layout='split',format='slides',editor='visual',autosave=False))},'',exercise)
