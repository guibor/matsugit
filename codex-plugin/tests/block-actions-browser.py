"""Real clipboard, number and column operations all edit one reversible draft."""
import json
from pathlib import Path
import runpy
import tempfile

h = runpy.run_path(str(Path(__file__).with_name('onboarding-browser.py')))
numbers = 'Ready: 12%\nTesting: 57%\nPending: 31%'
source = ('## Outcomes {#outcomes}\n\n' + numbers +
          '\n\n:::: columns\n#### Today\n\nOne detail.\n\nAnother finding.\n\n'
          '#### Tomorrow\n\nKeep this.\n::::\n\n## Appendix\n\n')


def exercise(page, frame):
    def select(part):
        frame.evaluate("""part => {
          const e=matsugitWorkspace.editor, start=part?e.state.doc.toString().indexOf(part):e.state.doc.length;
          e.dispatch({selection:{anchor:start,head:start+part.length}, scrollIntoView:true});
          e.focus();
        }""",part)

    def draft():
        return frame.evaluate('matsugitWorkspace.editor.state.doc.toString()')

    def undo():
        frame.locator('#undo').click(timeout=3000)
        assert draft()==source, draft()
        assert file.read_text()==source

    h['wait'](frame,'window.matsugitWorkspace?.editor?.state.doc.toString().includes("Another finding.")')
    select(numbers)
    frame.get_by_role('button',name='Show as key numbers').click(timeout=6000)
    dlg=frame.get_by_role('dialog',name='Key numbers')
    assert dlg.locator('input').nth(1).input_value()=='Testing'
    dlg.locator('input').nth(1).fill('In progress')
    dlg.get_by_text('Apply',exact=True).click()
    assert '#### In progress\n**57%**' in draft()
    undo()
    for drag in (False,True):
        select('Another finding.')
        if drag:
            frame.locator('.paragraph-grip').drag_to(
                frame.locator('.cm-line').filter(has_text='Keep this.'),timeout=6000)
        else:
            frame.get_by_role('button',name='Move paragraph right').click(timeout=6000)
        assert draft().count('Another finding.')==1 and draft().index('Another finding.')>draft().index('Keep this.'),draft()
        undo()
    select('')
    frame.evaluate(r"""() => {
      const event=new ClipboardEvent('paste',{clipboardData:new DataTransfer(),bubbles:true,cancelable:true});
      event.clipboardData.setData('text/plain','City\tOrders\r\nOslo\t42\r\nBern\t51\r\n');
      matsugitWorkspace.editor.contentDOM.dispatchEvent(event);
    }""")
    assert '| City | Orders |\n| --- | --- |\n| Oslo | 42 |\n| Bern | 51 |' in draft(),draft()
    undo()
    print('Key numbers, column move, drag and spreadsheet paste: one undo each.')


with tempfile.TemporaryDirectory() as root:
    file=Path(root)/'Sample.md'
    file.write_text(source)
    h['session']({'MATSUGIT_TEST_SOURCE':str(file),'MATSUGIT_TEST_OPEN_OPTIONS':json.dumps(
        dict(layout='source',format='slides',editor='visual',autosave=False))},'',exercise)
