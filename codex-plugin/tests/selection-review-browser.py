"""Request, compare and undo text alternatives without saving a private draft."""
import json
import re
from pathlib import Path
import runpy
import tempfile

h=runpy.run_path(str(Path(__file__).with_name('onboarding-browser.py')))
source='## First section {#first}\n\nCompare the delivery times.\n\n## Neighbour\n\nNot in the request.\n'


def exercise(page,frame):
    h['wait'](frame,'window.matsugitWorkspace?.editor?.state.doc.toString().includes("Neighbour") && !matsugitWorkspace.state.loading')
    dlg=frame.locator('#text-agent-dialog')

    def start(label,action,options):
        frame.evaluate("""s=>{const e=matsugitWorkspace.editor,p=e.state.doc.toString().indexOf(s);
          e.dispatch({selection:{anchor:p,head:p+s.length}});e.focus();}""",label)
        frame.locator('.selection-tools').get_by_role('button',name='Ask AI').click(timeout=5000)
        dlg.locator('select').select_option(action)
        dlg.get_by_role('button',name='Copy request').click()
        h['wait'](frame,'!document.getElementById("text-agent-response").hidden && !document.getElementById("text-agent-request").disabled',15)
        request=dlg.locator('#text-agent-request').input_value()
        assert label in request and 'Not in the request.' not in request and str(file) not in request, request
        if options is None:
            ticket=re.search(r'with ticket ([0-9a-f-]{36})',request).group(1)
            reply={'method':'tools/call','params':{'name':'matsugit_propose_text','arguments':{
              'ticket':ticket,'plan':{'reason':'Review response','options':[{'text':'Proposal from chat.'}]}}}}
            result=page.request.post(page.url.split('?',1)[0].rstrip('/')+'/rpc', data=reply).json()
            assert not result['result'].get('isError'),result
            dlg.locator('#text-agent-review').wait_for(timeout=8000)
            assert dlg.get_by_label('Option 1',exact=True).input_value()=='Proposal from chat.'
            return
        dlg.locator('summary').click()
        dlg.locator('#text-agent-json').fill(json.dumps({'reason':'Suggestions','options':[{'text':o} for o in options]}))
        dlg.get_by_role('button',name='Review',exact=True).click()
        dlg.locator('summary').click()

    def draft():
        return frame.evaluate('matsugitWorkspace.editor.state.doc.toString()')

    frame.evaluate("""()=>{const e=matsugitWorkspace.editor;e.dispatch({changes:{from:e.state.doc.length,insert:'Keep draft.'}});}""")
    start('Compare the delivery times.','clarify',None)
    dlg.locator('#text-agent-reject').click()
    assert draft()==source+'Keep draft.' and file.read_text()==source
    start('Compare the delivery times.','alternatives',['Compare deliveries.','Compare times.'])
    dlg.get_by_role('radio',name='Choose option 2').check()
    dlg.locator('#text-agent-compare').click()
    h['wait'](frame,'document.querySelectorAll(".version-compare iframe").length===2',90)
    for i,wording in enumerate(('Compare the delivery times.', 'Compare times.')):
        preview=frame.locator('.version-compare iframe').nth(i).element_handle().content_frame()
        preview.get_by_text(wording,exact=True).first.wait_for(timeout=20000)
    frame.locator('.version-compare header button').click()
    assert draft()==source+'Keep draft.' and file.read_text()==source
    dlg.locator('#text-agent-apply').click()
    assert draft()==source.replace('Compare the delivery times.','Compare times.')+'Keep draft.'
    frame.locator('#undo').click()
    assert draft()==source+'Keep draft.'
    start('First section','clarify',['::: columns'])
    dlg.locator('#text-agent-apply').click()
    assert 'plain text' in dlg.locator('[role=status]').inner_text()
    dlg.get_by_label('Option 1',exact=True).fill('New heading')
    frame.evaluate("""()=>{const e=matsugitWorkspace.editor;e.dispatch({changes:{from:e.state.doc.length,insert:' Still typing.'}});}""")
    dlg.locator('#text-agent-apply').click()
    assert 'Nothing applied' in dlg.locator('[role=status]').inner_text()
    assert draft()==source+'Keep draft. Still typing.'
    assert file.read_text()==source
    print('Passed selection scope, comparison, undo, unsafe response and stale review.')


with tempfile.TemporaryDirectory() as root:
    file=Path(root)/'Review.md'
    file.write_text(source)
    h['session']({'MATSUGIT_TEST_SOURCE':str(file),'MATSUGIT_TEST_OPEN_OPTIONS':json.dumps(
        dict(layout='source',format='document',editor='visual',autosave=False))},'',exercise,
        init_script='Object.defineProperty(navigator,"clipboard",{value:undefined});')
