"""Time a real first slide, not the editor or a loading indicator, on a new host."""
import json
import os
from pathlib import Path
import runpy
import sys
import tempfile

h = runpy.run_path(str(Path(__file__).with_name('onboarding-browser.py')))
source = '## Order options\n\nCollect your order today.\n'
probe = """if (window === top) {
  const original=window.fetch;
  window.transferProbe={active:0,peak:0,count:0,starts:[],cancels:0};
  window.fetch=async(url,options)=>{
    if(url!=='/rpc') return original(url,options);
    const params=JSON.parse(options.body).params, tool=params?.name;
    if(tool==='matsugit_preview') transferProbe.starts.push(params.arguments?.base || null);
    if(tool==='matsugit_preview_cancel') transferProbe.cancels++;
    if(tool==='matsugit_preview_status' && LEGACY) {
      const data=await (await original(url,options)).json();
      if(data.result?.structuredContent) delete data.result.structuredContent.length;
      return new Response(JSON.stringify(data));
    }
    if(tool!=='matsugit_preview_chunk') return original(url,options);
    const p=transferProbe;
    if(!p.count++) p.start=performance.now();
    p.peak=Math.max(p.peak,++p.active);
    try {
      await new Promise(done=>setTimeout(done,150));
      return await original(url,options);
    } finally {p.active--; p.end=performance.now();}
  };
} else {
  window.previewMounts=0;
  new MutationObserver(records=>{
    for (const r of records) if(r.target.id==='preview' && r.target.src?.startsWith('blob:'))
      window.previewMounts++;
  }).observe(document,{subtree:true,attributes:true,attributeFilter:['src']});
}"""

with tempfile.TemporaryDirectory() as tmp:
    file = Path(tmp) / 'order.md'
    file.write_text(source)
    for legacy in (() if '--typing-only' in sys.argv else (True, False)):
        def exercise(page, frame):
            frame.locator('.cm-content').get_by_text('Order options', exact=True).first.wait_for(timeout=120000)
            editor_ms = round(page.evaluate('performance.now()'))
            slide = frame.frame_locator('#preview').locator('section.present h2', has_text='Order options')
            slide.wait_for(timeout=120000)
            assert slide.bounding_box()['height'] > 0
            observed = page.evaluate('({...transferProbe,visible:performance.now()})')
            assert observed['peak'] == (1 if legacy else 4), observed
            print(f"{os.getenv('MATSUGIT_TEST_HOST','standard')} {'legacy' if legacy else 'pipelined'}: "
                  f"editor {editor_ms} ms, first slide {observed['visible']:.0f} ms, "
                  f"transfer {observed['end']-observed['start']:.0f} ms ({observed['count']} calls, 150 ms simulated latency)")
            assert file.read_text() == source
            if not legacy:
                page.reload()
                reopened = page.frames[1]
                visible = reopened.frame_locator('#preview').locator('section.present h2', has_text='Order options')
                visible.wait_for(timeout=120000)
                assert reopened.evaluate('matsugitWorkspace.state.lastRefresh.reused')
                print(f"Reopened same file: {page.evaluate('performance.now()'):.0f} ms including simulated transfer")
                previous = reopened.evaluate('matsugitWorkspace.state.bases.slides')
                reopened.locator('#refresh').click(modifiers=['Shift'])
                h['wait'](reopened, f'!matsugitWorkspace.state.rendering && matsugitWorkspace.state.bases.slides !== {json.dumps(previous)}')
                assert not reopened.evaluate('matsugitWorkspace.state.lastRefresh.reused')
                visible.wait_for(timeout=120000)
                assert file.read_text() == source

        h['session']({'MATSUGIT_TEST_SOURCE': str(file), 'MATSUGIT_TEST_OPEN_OPTIONS':
                      json.dumps(dict(layout='split', format='slides', editor='visual', autosave=False))},
                     '', exercise, init_script=probe.replace('LEGACY', 'true' if legacy else 'false'))

    def type_while_opening(page, frame):
        page.wait_for_function('transferProbe.starts.length === 1')
        frame.locator('.cm-content').get_by_text('Collect your order today.', exact=True).click()
        page.keyboard.press('End')
        page.keyboard.type(' Bring your receipt.')
        assert not frame.evaluate('!!matsugitWorkspace.state.rendered?.slides')
        preview = frame.frame_locator('#preview')
        preview.locator('section.present').get_by_text('Collect your order today. Bring your receipt.', exact=True).wait_for(timeout=120000)
        stats=page.evaluate('transferProbe')
        assert stats['cancels']==0 and len(stats['starts'])==2 and stats['starts'][1], stats
        assert frame.evaluate('window.previewMounts')==1
        assert frame.evaluate('matsugitWorkspace.state.lastRefresh.kind')=='patch'
        assert file.read_text()==source
        print('Typing during first open: one full render, one patch, latest draft visible, no disk write.')

    h['session']({'MATSUGIT_TEST_SOURCE':str(file),'MATSUGIT_TEST_OPEN_OPTIONS':
                  json.dumps(dict(layout='split',format='slides',editor='visual',autosave=False))},
                 '', type_while_opening, init_script=probe.replace('LEGACY','false'))
