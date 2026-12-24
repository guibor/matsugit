"""One synthetic brief, two interactive views, no remote resources."""
from pathlib import Path
import os
import subprocess
import tempfile
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[2]


def check_tools(page, slides):
    tools=page.get_by_role('group',name='Explore this file')
    tools.wait_for(state='visible')
    assert tools.count()==1
    assert tools.evaluate("""(el,slides)=>{
        const rect=el.getBoundingClientRect();
        if (slides ? rect.top<innerHeight*.8 : !el.closest('.matsugit-nav')) return false;
        if (rect.left<0 || rect.right>innerWidth || rect.bottom>innerHeight) return false;
        for (const target of document.querySelectorAll(
            '.matsugit-nav a, .matsugit-pocket-outline summary, .matsugit-desktop-outline summary,'+
            '.reveal .slide-number, .reveal .slide-menu-button, .reveal .footer a')) {
            const r=target.getBoundingClientRect();
            if (!r.width || !r.height) continue;
            if (r.left<rect.right && r.right>rect.left && r.top<rect.bottom && r.bottom>rect.top) return false;
        }
        return [...el.querySelectorAll('button:not([hidden])')].every(button=>{
            const b=button.getBoundingClientRect();
            return button.title && button.getAttribute('aria-label') && button.querySelector('svg') &&
                button.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));
        });
    }""",slides)


with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
    out = Path(os.getenv('MATSUGIT_EVIDENCE_RENDER',tmp))
    if out == Path(tmp):
        subprocess.run([root/'bin/matsugit','render',root/'skills/matsugit/assets/evidence.md',
                        '--theme','default','--output',out],check=True)
    browser = pw.chromium.launch(executable_path=os.getenv('PLAYWRIGHT_CHROMIUM_EXECUTABLE'))
    for width in (1280,390):
        for slides in (False,True):
            print('Checking',width,slides,flush=True)
            page = browser.new_page(viewport={'width':width,'height':760},has_touch=True)
            page.set_default_timeout(6000)
            errors=[]
            page.on('pageerror',lambda err: errors.append(str(err)))
            page.goto((out/('slides.html' if slides else 'index.html')).as_uri())
            if slides:
                page.wait_for_function('Reveal.isReady()')
                page.evaluate("Reveal.configure({transition:'none',scrollActivationWidth:null});Reveal.toggleScrollView?.(false)")
                page.wait_for_selector('.reveal > .footer .ff-reader-tools')
            check_tools(page,slides)
            find=page.get_by_role('button',name='Find',exact=True)
            find.focus()
            find.click()
            field=page.get_by_role('searchbox',name='Search this file')
            field.press('/')
            assert field.input_value()=='/'
            # Send the next key before Chromium delivers the queued close
            # event. The previous input can still be its target.
            assert field.evaluate("""input=>{
              input.closest('dialog').close();
              const key=new KeyboardEvent('keydown',{key:'/',bubbles:true,cancelable:true});
              input.dispatchEvent(key);
              return key.defaultPrevented && document.querySelector('.ff-reader[open] input')!==input;
            }""")
            page.get_by_role('dialog',name='Find').wait_for()
            assert field.input_value()==''
            page.keyboard.press('Escape')
            page.locator('dialog.ff-reader').first.wait_for(state='detached')
            assert find.evaluate('f=>document.activeElement===f')
            page.keyboard.press('/')
            page.get_by_role('dialog',name='Find').wait_for()
            assert not page.get_by_role('button',name='Changes',exact=True).count()
            page.keyboard.press('Escape')
            page.locator('dialog.ff-reader[open]').wait_for(state='hidden')
            page.evaluate("""()=>{
              const el=document.createElement('meta'); el.name='matsugit-changes';
              el.content=JSON.stringify({method:'updated',notInPage:'added'});document.head.append(el);
            }""")
            page.keyboard.press('/')
            page.get_by_role('button',name='Changes',exact=True).click()
            assert page.get_by_text('Updated:',exact=True).count()==1
            assert 'previous source revision' in page.locator('.ff-reader[open]').inner_text()
            page.keyboard.press('Escape')
            page.locator('dialog.ff-reader[open]').wait_for(state='hidden')
            link=page.locator('a.evidence').first
            link.hover()
            assert 'Seven minutes' in page.get_by_role('tooltip').inner_text()
            link.tap()
            # A replaced dialog can remain in the DOM until its close event.
            dlg=page.locator('dialog.ff-reader[open]')
            assert '18 minutes' in dlg.inner_text()
            assert dlg.locator('[id]').count()==0
            assert dlg.evaluate('d=>d.scrollWidth<=d.clientWidth+1')
            if os.getenv('MATSUGIT_EVIDENCE_SHOTS'):
                page.screenshot(path=f'{os.environ["MATSUGIT_EVIDENCE_SHOTS"]}/panel-{width}-{slides}.png')
            page.keyboard.press('Escape')
            dlg.wait_for(state='hidden')
            link.click()
            dlg.get_by_text('Go to source').click()
            if slides:
                page.wait_for_function("Reveal.getCurrentSlide().id==='method'")
                assert page.locator('.reveal > .footer a.matsugit-document-link').first.evaluate("""a=>{
                    a.dispatchEvent(new Event('pointerover',{bubbles:true}));return a.hash==='#method'
                }""")
                page.get_by_role('button',name='Inspect',exact=True).wait_for()
                check_tools(page,slides)
                assert page.locator('#method .ff-diff-row').count()==2, page.locator('#method').evaluate_all("els=>els.map(el=>el.outerHTML.slice(0,1400))")
            else:
                assert not page.locator('.ff-condensed,.ff-diff-row').count()
            before=page.locator('#method table').first.inner_text()
            page.get_by_role('button',name='Inspect',exact=True).click()
            if not slides:
                dlg.get_by_role('button',name='1. Measure First station Second station').click()
            dlg.get_by_placeholder('Filter rows').fill('warm')
            assert '1 of 3 rows' in dlg.inner_text()
            dlg.get_by_role('button',name='Expand',exact=True).click()
            assert dlg.evaluate('d=>d.clientWidth>=innerWidth-2 && d.clientHeight>=innerHeight-2')
            dlg.get_by_role('button',name='Restore size',exact=True).click()
            assert dlg.get_by_placeholder('Filter rows').input_value()=='warm'
            dlg.get_by_placeholder('Filter rows').fill('')
            dlg.get_by_role('button',name='Measure',exact=True).click()
            assert 'Input' in dlg.locator('tbody tr').first.inner_text()
            dlg.locator('summary').click()
            dlg.locator('input[type=checkbox]').last.uncheck()
            assert dlg.locator('tbody tr').first.locator('td').last.is_hidden()
            dlg.get_by_text('Close',exact=True).click()
            assert before==page.locator('#method table').first.inner_text()
            page.get_by_role('button',name='Inspect',exact=True).click()
            if not slides:
                dlg.get_by_role('button',name='1. Measure First station Second station').click()
            dlg.get_by_text('Compare rows',exact=True).click()
            dlg.get_by_label('Second row').select_option('2')
            dlg.get_by_text('Differences only',exact=True).click()
            assert dlg.locator('tbody tr:not(.ff-diff-row)').count()==0
            assert dlg.evaluate('d=>d.scrollWidth<=d.clientWidth+1')
            dlg.get_by_text('Close',exact=True).click()
            assert before==page.locator('#method table').first.inner_text()
            page.get_by_role('button',name='Back',exact=True).click()
            if slides:
                page.wait_for_function("Reveal.getCurrentSlide().id==='results'")
            page.get_by_role('button',name='Find',exact=True).click()
            dlg.get_by_text('Glossary').click()
            assert 'matched trial' in dlg.inner_text()
            dlg.locator('input').fill('mix of samples')
            dlg.locator('input').press('Enter')
            dlg.wait_for(state='hidden')
            if slides:
                page.wait_for_function("Reveal.getCurrentSlide().id==='checks'")
                page.locator('#checks .ff-expand').first.click()
                assert 'joined yesterday' in dlg.inner_text()
                dlg.get_by_text('Close').click()
                ident=page.locator('#method tbody tr[data-ff-passage]').first.get_attribute('id')
                assert ident
                page.goto((out/'slides.html').as_uri()+'?matsugit-passage='+ident+'#/method')
                page.wait_for_function("""() => {
                  const target=document.querySelector('#method [data-ff-jump]');
                  if (!target) return false;
                  const r=target.getBoundingClientRect();
                  return r.bottom>0 && r.top<innerHeight &&
                    (Reveal.isScrollView?.() || Reveal.getCurrentSlide()?.id==='method');
                }""")
                assert page.locator('#method [data-ff-jump]').get_attribute('id')==ident
                page.evaluate("Reveal.configure({transition:'none',scrollActivationWidth:null});Reveal.toggleScrollView?.(false)")
                page.evaluate("Reveal.slide(Reveal.getIndices(document.getElementById('checks')).h)")
                page.emulate_media(media='print')
                assert page.locator('#checks .ff-expand').first.is_hidden()
                assert 'joined yesterday' in page.locator('#checks table').inner_text()
            if not slides:
                page.keyboard.press('/')
                find=dlg.get_by_role('searchbox')
                find.fill('warm')
                assert dlg.locator('mark').count()>=1
                find.press('ArrowDown')
                assert dlg.locator('button[aria-current]').count()==1
                assert 'first station' in dlg.locator('button[aria-current]').inner_text()
                find.press('ArrowDown')
                assert 'Warm samples' in dlg.locator('button[aria-current]').inner_text()
                find.press('Enter')
                page.wait_for_function("document.querySelector('#method [data-ff-passage]:target')!==null")
                assert page.locator('.matsugit-nav a[href^="slides.html"]').first.evaluate("""a=>{
                    a.dispatchEvent(new Event('pointerover',{bubbles:true})); return a.hash==='#/method';
                }""")
                page.reload()
                page.wait_for_function("document.querySelector('#method [data-ff-passage]:target')!==null")
                page.evaluate("""() => {
                  for(const alt of ['First view','Second view']) {
                    const image=document.createElement('img');
                    image.src='data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20"/></svg>';
                    image.alt=alt;document.querySelector('main').append(image);
                  }
                }""")
                page.get_by_role('button',name='Inspect',exact=True).click()
                dlg.get_by_text('Compare images',exact=True).click()
                dlg.get_by_label('Comparison position').press('ArrowRight')
                assert dlg.get_by_label('Comparison position').input_value()=='51'
                assert dlg.locator('img').count()==2
                dlg.get_by_text('Side by side').click()
                assert dlg.get_by_label('Comparison position').is_hidden()
                assert dlg.locator('.ff-side-by-side img').count()==2
                assert dlg.evaluate('d=>d.scrollWidth<=d.clientWidth+1')
                dlg.get_by_text('Close',exact=True).click()
            page.emulate_media(media='print')
            assert page.locator('.ff-reader-tools').is_hidden()
            assert not errors,errors
            page.close()
    browser.close()
