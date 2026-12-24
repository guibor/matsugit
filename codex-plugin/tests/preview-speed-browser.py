"""Measure a keystroke, its visible echo and the confirmed patch separately."""
import json
from pathlib import Path
import runpy
import tempfile

h=runpy.run_path(str(Path(__file__).with_name('onboarding-browser.py')))
source='---\nslide-layout: structured\nslide-title-page: false\n---\n\n'+''.join(
    f'## Trial {i} {{#trial-{i}}}\n\nCompare shift {i}.\n\n' for i in range(1,101))
probe="""if (window === top) {
  const original=fetch;
  window.calls=[];
  window.fetch=async(url,options)=>{
    if(url!=='/rpc')return original(url,options);
    const name=JSON.parse(options.body).params?.name;
    const start=Math.round(performance.now());
    const result=await original(url,options);
    calls.push([name,start,Math.round(performance.now()-start)]);
    return result;
  };
} else {
  window.probe={parses:0};
  const parse=DOMParser.prototype.parseFromString;
  DOMParser.prototype.parseFromString=function(s,...rest){
    if (s.length>300000) probe.parses++;
    return parse.call(this,s,...rest);
  };
}"""


def test(page,frame):
    current='matsugitWorkspace.state.renderedRevision===matsugitWorkspace.state.revision && !matsugitWorkspace.state.rendering && document.querySelector("#preview-stale").hidden'
    preview=frame.locator('#preview').element_handle().content_frame()
    visible=preview.locator('section.present p',has_text='Compare shift 1.')
    visible.first.wait_for(timeout=120000)
    h['wait'](frame,current)
    first=frame.evaluate('probe.parses')
    print('Open to visible slide:',round(page.evaluate('performance.now()')),'ms',flush=True)
    print('Render requested at:',page.evaluate('calls.find(c=>c[0]==="matsugit_preview")?.[1]'),'ms',flush=True)
    for n in range(3):
        expected='Compare shift 1'+('x'*(n+1))+'.'
        preview.evaluate("""expected=>{
          window.seen=null;
          const section=document.querySelector('section.present');
          const observer=new MutationObserver(()=>{
            if (section.textContent.includes(expected)) {
              observer.disconnect();
              const dom=performance.timeOrigin+performance.now();
              requestAnimationFrame(()=>{window.seen={dom,frame:performance.timeOrigin+performance.now()};});
            }
          });
          observer.observe(section,{childList:true,subtree:true,characterData:true});
        }""",expected)
        stats=frame.evaluate("""() => {
          const e=matsugitWorkspace.editor, at=e.state.doc.toString().indexOf('.');
          const start=performance.now();
          e.dispatch({changes:{from:at,insert:'x'},userEvent:'input.type'});
          return {start:performance.timeOrigin+start,key:performance.now()-start};
        }""")
        seen=preview.evaluate("""()=>new Promise((done,fail)=>{
          const timer=setTimeout(()=>fail(Error('No visible edit')),8000);
          function wait(){ if(window.seen) {clearTimeout(timer); done(window.seen);} else requestAnimationFrame(wait); }
          wait();
        })""")
        frame.evaluate("""()=>new Promise((done,fail)=>{
          const timer=setTimeout(()=>fail(Error('No confirmed edit')),30000);
          function wait(){ if("""+current+""") {clearTimeout(timer); done();} else requestAnimationFrame(wait); }
          wait();
        })""")
        confirmed=frame.evaluate('performance.timeOrigin+performance.now()')-stats['start']
        assert frame.evaluate('matsugitWorkspace.state.lastRefresh.kind')=='patch'
        assert preview.locator('section.present p',has_text=expected).first.is_visible()
        print(f"Edit {n+1}: key {stats['key']:.1f}, preview text {seen['dom']-stats['start']:.1f}, "
              f"next frame {seen['frame']-stats['start']:.1f}, confirmed {confirmed:.1f} ms",flush=True)
    reparses=frame.evaluate('probe.parses')-first
    print('Full HTML parses during three patches:',reparses,flush=True)
    assert reparses<=1
    assert expected in frame.evaluate('matsugitWorkspace.state.rendered.slides')
    assert file.read_text()==source
    for mode in ('raw','visual'):
        elapsed=frame.evaluate("""async mode=>{
          const start=performance.now();
          document.querySelector('[data-editor='+mode+']').click();
          await new Promise(requestAnimationFrame);
          return performance.now()-start;
        }""",mode)
        assert frame.evaluate('matsugitWorkspace.state.editorMode')==mode
        print(f'Editor switch to {mode}: {elapsed:.1f} ms',flush=True)
    start=frame.evaluate("""()=>{
      const start=performance.timeOrigin+performance.now();
      document.querySelectorAll('#slide-rail .rail-slide')[66].click();
      return start;
    }""")
    elapsed=preview.evaluate("""()=>new Promise((done,fail)=>{
      const timer=setTimeout(()=>fail(Error('Slide switch not visible')),8000);
      function wait(){ if(document.querySelector('section.present')?.textContent.includes('Compare shift 67.')){
        clearTimeout(timer); done(performance.timeOrigin+performance.now());
      } else requestAnimationFrame(wait); }
      wait();
    })""")-start
    print(f'Jump to slide 67: {elapsed:.1f} ms',flush=True)
    assert file.read_text()==source
    frame.evaluate('matsugitWorkspace.save()')
    assert expected in file.read_text()
    page.reload()
    reopened=page.frames[1]
    reopened.wait_for_function('''text=>window.matsugitWorkspace && !matsugitWorkspace.state.loading &&
       matsugitWorkspace.editor.contentDOM.isContentEditable && matsugitWorkspace.editor.state.doc.toString().includes(text)''',
       arg=expected,timeout=30000)
    print('Reopen editable:',round(page.evaluate('performance.now()')),'ms',flush=True)
    reopened.frame_locator('#preview').locator('section p',has_text=expected).first.wait_for(state='attached',timeout=120000)
    print('Reopen after editing:',round(page.evaluate('performance.now()')),'ms',
          reopened.evaluate('matsugitWorkspace.state.lastRefresh'),flush=True)
    assert reopened.evaluate('matsugitWorkspace.state.lastRefresh.reused')
    print('Reopen stages:',page.evaluate('calls.map(([n,t,d])=>[n,t,d])'),flush=True)


with tempfile.TemporaryDirectory() as temp:
    file=Path(temp)/'Speed.md'
    file.write_text(source)
    h['session']({'MATSUGIT_TEST_SOURCE':str(file),'MATSUGIT_TEST_OPEN_OPTIONS':json.dumps(
        dict(layout='split',format='slides',editor='visual',autosave=False))},'',test,init_script=probe)
