"""First edits in a fresh workspace. Use real controls, inspect the Markdown after each task."""
import json
import os
from pathlib import Path
import runpy
import tempfile

helpers = runpy.run_path(str(Path(__file__).with_name('onboarding-browser.py')))
session, wait = helpers['session'], helpers['wait']
original = """---
title: Trial plan
slide-layout: structured
slide-section-dividers: false
---

# Pilot

## First decision {#decision .tight}
### Use the first week

:::: columns
#### Today
The **longest delay** is waiting.

#### Next
Start a [guided trial](https://example.org/trial "Instructions").

- Invite a team
- Review results
::::

::: takeaway
Keep it short.
:::

## Second decision

| Owner | Delay |
|---|---|
| Pilot | 2 |

## Trial data

> [!TAKEAWAY]
> Compare like with like.

Use the [same data]{.hover-note title="Identical sample"}.

See the [decision](#decision "First week"){.evidence}.

## [Next steps](#decision) {#next}

Agree on a date.
"""


def exercise(page, frame):
    wait(frame, '!!window.matsugitWorkspace?.state.rendered && !matsugitWorkspace.state.loading')
    key = page.keyboard
    draft = lambda: frame.evaluate('matsugitWorkspace.editor.state.doc.toString()')
    disk = Path(frame.evaluate('matsugitWorkspace.state.path'))
    role = frame.locator('#format-role')
    style = frame.get_by_role('combobox', name='Text style')
    selected_style = style.locator('option:checked')
    heading = frame.locator('.ff-heading-2').first
    undo = frame.locator('#undo')
    frame.locator('#sync').uncheck()
    frame.locator('#auto').uncheck()
    heading.click()
    assert selected_style.inner_text() == 'Heading 2'
    assert style.locator('option[value="0"]').is_disabled()
    style.select_option('3')
    assert draft() == original.replace('## First decision', '### First decision')
    assert selected_style.inner_text() == 'Heading 3'
    undo.click()
    assert draft() == original
    heading.click()
    assert '{#' not in heading.inner_text() and '#' not in heading.inner_text()
    before = heading.bounding_box()
    frame.get_by_role('button', name='Rename heading', exact=True).click()
    key.press('Backspace')
    assert '##  {#decision .tight}\n' in draft()
    assert heading.get_attribute('data-empty-heading')
    key.type('Revised')
    assert draft() == original.replace('First decision', 'Revised')
    assert abs(heading.bounding_box()['height'] - before['height']) <= 1
    frame.locator('[data-editor="raw"]').click()
    assert not role.is_visible()
    assert '## Revised {#decision .tight}' in frame.locator('.cm-content').inner_text()
    frame.locator('[data-editor="visual"]').click()
    heading.dblclick()
    key.insert_text('First decision')
    assert draft() == original
    key.press('End')
    key.press('Enter')
    key.insert_text('New paragraph')
    assert draft() == original.replace('.tight}\n', '.tight}\nNew paragraph\n')
    while draft() != original and not undo.is_disabled():
        if 'New paragraph' not in draft() and '.tight}\n\n' not in draft():
            raise AssertionError(draft())
        undo.click()
    assert draft() == original
    line = frame.locator('.cm-line').filter(has_text='longest delay')
    line.click()
    key.press('Home')
    key.press('Backspace')
    assert draft() == original and 'protected' in role.inner_text()
    bold = frame.locator('.ff-visual-strong').first
    bold.click()
    assert role.inner_text() == 'Left column · Paragraph'
    assert frame.locator('#format-bold').get_attribute('aria-pressed') == 'true'
    assert '*' not in line.inner_text()
    frame.locator('#format-bold').click()
    assert draft() == original.replace('**longest delay**','longest delay')
    undo.click()
    link = frame.locator('.ff-visual-link').first
    link.click()
    assert 'Right column' in role.inner_text() and 'Link' in role.inner_text()
    assert 'example.org' not in frame.locator('.cm-content').inner_text()
    frame.get_by_role('button', name='Edit link', exact=True).click()
    field = frame.get_by_role('textbox', name='Link address')
    assert field.input_value() == 'https://example.org/trial'
    field.fill('https://example.com/changes')
    field.press('Enter')
    assert draft() == original.replace('https://example.org/trial','<https://example.com/changes>')
    undo.click()
    link.click()
    frame.locator('#format-link').click()
    frame.get_by_role('button', name='Remove link').click()
    assert draft() == original.replace('[guided trial](https://example.org/trial "Instructions")','guided trial')
    undo.click()
    frame.locator('.ff-visual-note').first.click()
    assert 'Explanation' in role.inner_text() and 'hover-note' not in frame.locator('.cm-content').inner_text()
    frame.get_by_role('button', name='Edit explanation').click()
    note = frame.get_by_role('textbox', name='Short explanation')
    assert note.input_value() == 'Identical sample'
    note.fill('Same cohort')
    note.press('Enter')
    assert draft() == original.replace('Identical sample','Same cohort')
    undo.click()
    evidence = frame.locator('.ff-visual-note').last
    evidence.click()
    frame.get_by_role('button', name='Edit link', exact=True).click()
    frame.get_by_role('button', name='Remove link').click()
    assert draft() == original.replace('(#decision "First week"){.evidence}', '{.hover-note title="First week"}')
    undo.click()
    evidence.click()
    frame.get_by_role('button', name='Edit explanation').click()
    frame.get_by_role('button', name='Remove explanation').click()
    assert draft() == original.replace(' "First week"){.evidence}', ')')
    undo.click()
    frame.locator('.ff-heading-2').last.click()
    key.press('F2')
    key.type('Future work')
    assert draft() == original.replace('Next steps', 'Future work')
    undo.click()
    assert draft() == original
    frame.locator('.cm-line').filter(has_text='Agree on a date.').click()
    assert selected_style.inner_text() == 'Paragraph'
    style.select_option('2')
    assert draft() == original.replace('Agree on a date.', '## Agree on a date.')
    style.select_option('0')
    assert draft() == original
    undo.click()
    assert '## Agree on a date.' in draft()
    undo.click()
    assert draft() == original
    frame.locator('.cm-line').filter(has_text='Keep it short.').click()
    assert role.inner_text() == 'Takeaway'
    callout = frame.locator('.cm-line').filter(has_text='Compare like with like.')
    callout.click()
    assert role.inner_text() == 'Takeaway' and '>' not in callout.inner_text()
    key.press('Home')
    key.press('Backspace')
    assert draft() == original and 'protected' in role.inner_text()
    key.press('Shift+End')
    key.insert_text('Compare the same groups.')
    assert draft() == original.replace('Compare like with like.', 'Compare the same groups.')
    undo.click()
    assert draft() == original
    frame.locator('button[data-format="slides"]').click()
    heading.click()
    assert selected_style.inner_text() == 'Slide title'
    wait(frame, '!!matsugitWorkspace.state.rendered?.slides && !matsugitWorkspace.state.rendering')
    frame.frame_locator('#preview').locator('.reveal.ready').wait_for()
    # A widget must not displace the gutter for every heading below it.
    last = frame.locator('.ff-heading-2').last
    last.scroll_into_view_if_needed()
    marker = frame.locator('.ff-gutter-marker[title="Slide"]').last
    center = lambda el: el.bounding_box()['y'] + el.bounding_box()['height']/2
    assert abs(center(last)-center(marker)) < 5
    assert frame.evaluate("""() => {
      const e=matsugitWorkspace.editor, source=e.state.doc.toString();
      const from=source.indexOf('| Owner'), to=source.indexOf('2 |')+3;
      e.dispatch({selection:{anchor:to+1}});
      e.dispatch({changes:{from,to:to+1},userEvent:'delete.backward'});
      return e.state.doc.toString()===source;
    }""")
    frame.locator('#sync').check()
    frame.locator('.rail-slide').first.click()
    for width in (1440, 760, 390, 320):
        page.set_viewport_size({'width':width,'height':860})
        heading.click()
        assert frame.evaluate('document.documentElement.scrollWidth<=innerWidth')
        assert frame.locator('#format-context').evaluate('el=>el.scrollWidth<=el.clientWidth')
        assert style.evaluate('el=>el.clientWidth>=90 && el.scrollWidth<=el.clientWidth')
        if os.getenv('MATSUGIT_SCREENSHOTS'):
            page.wait_for_timeout(250)
            page.screenshot(path=str(helpers['shots']/f'formatted-{width}.png'))
    assert draft() == disk.read_text() == original


with tempfile.TemporaryDirectory() as tmp:
    source = Path(tmp)/'trial.md'
    source.write_text(original)
    session({'MATSUGIT_SHOWCASE_SOURCE':str(source), 'MATSUGIT_TEST_OPEN_OPTIONS':
             json.dumps({'layout':'split', 'format':'document', 'editor':'visual'})}, '', exercise)
print('PASS: title boundaries, formatting, link edit/remove, column and mode context, small screens, original intact.')
