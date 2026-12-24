import os
from pathlib import Path
import unittest
import shutil
import tempfile


class AutomaticFitTests(unittest.TestCase):
    def test_design_review_counts_text_not_stretched_boxes_and_never_changes_content(self):
        try:
            from playwright.sync_api import sync_playwright
        except ImportError:
            self.skipTest('Playwright required')
        runtime = Path(__file__).resolve().parents[1] / 'matsugit/runtime'
        with sync_playwright() as p:
            browser = p.chromium.launch(executable_path=os.environ.get('PLAYWRIGHT_CHROMIUM_EXECUTABLE'))
            page = browser.new_page()
            page.set_content('''<!doctype html><style>
            section {width:1000px; font:22px/1.2 sans-serif; transform-origin:top left}
            .columns {display:grid; grid-template-columns:1fr 1fr}
            h2 {font:32px/1.25 monospace; width:30ch}
            </style><section>
            <h2>abcdefghij abcdefghij abcdefgh GO</h2>
            <div class="ff-body"><div class="columns">
            <div class="column"><p>One<br>Two<br>Three<br>Four<br>Five<br>Six</p></div>
            <div class="column"><p>One <strong>point</strong><br>Two</p></div>
            </div></div><aside class="notes"><p style="font-size:10px">Private notes</p></aside>
            </section><script>const slide=document.querySelector('section');
            window.Reveal={getConfig:()=>({width:1000,height:720}),isReady:()=>false};</script>''')
            page.add_script_tag(path=str(runtime/'fit.js'))
            original = page.evaluate('slide.innerHTML')
            self.assertTrue(page.evaluate('slide.querySelector(".column").offsetHeight===slide.querySelector(".column:last-child").offsetHeight'))
            for scale in (0.35, 1, 1.5):
                page.evaluate('s=>slide.style.transform="scale("+s+")"', scale)
                result = page.evaluate('matsugitFit.measure(slide).design')
                self.assertEqual(result['columns'], [6, 2])
                self.assertEqual(result['longest'], 6)
                self.assertEqual(result['shortEnd'], 'Title')
                self.assertEqual(result['bodySize'], 22)
                self.assertEqual(page.evaluate('slide.innerHTML'), original)
            page.evaluate("slide.querySelector('h2').innerHTML='An intentional<br>break'")
            self.assertEqual(page.evaluate('matsugitFit.measure(slide).design.shortEnd'), '')
            browser.close()

    def test_slide_tables_keep_labels_without_shrinking_or_rewriting(self):
        try:
            from playwright.sync_api import sync_playwright
        except ImportError:
            self.skipTest('Playwright required')
        runtime = Path(__file__).resolve().parents[1] / 'matsugit/runtime'
        with sync_playwright() as p:
            browser = p.chromium.launch(executable_path=os.environ.get('PLAYWRIGHT_CHROMIUM_EXECUTABLE'))
            page = browser.new_page()
            page.set_content('''<!doctype html><style>
            section {width:1100px; font:22px/1.2 Arial; transform-origin:top left}
            table {width:100%;border-collapse:collapse;table-layout:fixed;font:inherit}
            th,td {padding:6px 12px; text-align:left}
            </style><section><div class="ff-body"><div class="ff-fit-table">
            <table><colgroup><col style="width:8%"><col style="width:16%"><col style="width:76%"></colgroup>
            <thead><tr><th>Group</th><th>Responsible</th><th>Instructions</th></tr></thead>
            <tbody><tr><td><strong>Group 3</strong></td><td>Local Office + Hub</td>
            <td>Dispatch all completed orders after the last item has been checked.</td></tr>
            <tr><td>Group 2</td><td>Local Office</td><td>Keep the original<br>line break.</td></tr></tbody>
            </table></div></div></section>
            <script>
            const slide=document.querySelector('section'),table=slide.querySelector('table'),
              group=table.parentElement,row=table.rows[1];
            window.Reveal={getConfig:()=>({width:1100,height:720}),isReady:()=>false};
            function metrics(){
              const lines=c=>{const r=document.createRange();r.selectNodeContents(c);
                return new Set([...r.getClientRects()].map(b=>Math.round(b.top))).size};
              return {widths:[...row.cells].map(c=>c.offsetWidth),lines:[...row.cells].map(lines),
                height:table.offsetHeight,font:getComputedStyle(row.cells[0]).fontSize,
                clipped:[...table.querySelectorAll("th,td")].some(c=>c.scrollWidth>c.clientWidth+1)};
            }
            </script>''')
            page.add_script_tag(path=str(runtime/'fit.js'))
            before = page.evaluate('metrics()')
            self.assertGreater(before['lines'][0], 1)
            source = page.evaluate('table.innerText')
            fit = 'matsugitFit.fitSlide(slide);metrics()'
            after = page.evaluate(fit)
            self.assertEqual(after['lines'][:2], [1, 1])
            self.assertLessEqual(after['height'], before['height'])
            self.assertEqual(before['font'], after['font'])
            self.assertFalse(after['clipped'])
            self.assertEqual(page.evaluate('table.innerText'), source)
            for scale in (0.4, 1, 1.3):
                page.evaluate('s=>slide.style.transform="scale("+s+")"', scale)
                self.assertEqual(after, page.evaluate(fit))
            page.evaluate("slide.className='no-fit'")
            self.assertEqual(before, page.evaluate(fit))
            page.evaluate("slide.className='';group.className=''")
            self.assertEqual(before, page.evaluate(fit))
            page.evaluate("group.className='content-table';group.parentElement.className='me-body'")
            self.assertEqual(after, page.evaluate(fit))
            page.evaluate('table.rows[0].cells[0].colSpan=2;table.rows[0].deleteCell(1)')
            page.evaluate(fit)
            self.assertEqual(page.evaluate("table.querySelector('col').style.width"), '8%')
            self.assertEqual(page.evaluate("table.rows[0].cells[0].colSpan"), 2)
            page.evaluate("""() => {
              table.tHead.innerHTML='<tr><th rowspan="2">Group</th><th colspan="2">Work</th></tr>'+
                '<tr><th>Responsible</th><th>Instructions</th></tr>';
              const last=table.tBodies[0].insertRow();
              last.innerHTML='<td>Group 4</td><td colspan="2">Follow the instructions above.</td>';
            }""")
            grouped_before = page.evaluate("table.innerText")
            grouped = page.evaluate(fit)
            self.assertEqual(grouped['lines'][:2], [1, 1])
            self.assertFalse(grouped['clipped'])
            self.assertEqual(grouped, page.evaluate(fit))
            self.assertEqual(page.evaluate("table.innerText"), grouped_before)
            self.assertEqual(page.evaluate("[table.rows[0].cells[0].rowSpan,table.rows[0].cells[1].colSpan]"), [2,2])
            page.evaluate("slide.dataset.fit='off'")
            self.assertEqual(page.evaluate(fit)['widths'], before['widths'])
            # Broken spans must not trigger a speculative reconstruction.
            page.evaluate("delete slide.dataset.fit; table.rows[0].cells[0].rowSpan=9")
            page.evaluate(fit)
            self.assertEqual(page.evaluate("table.querySelector('col').style.width"), '8%')
            browser.close()

    def test_auto_columns_remeasure_and_respect_authors(self):
        try:
            from playwright.sync_api import sync_playwright
        except ImportError:
            self.skipTest('Playwright required')
        runtime = Path(__file__).resolve().parents[1] / 'matsugit/runtime/fit.js'
        with sync_playwright() as p:
            browser = p.chromium.launch(executable_path=os.environ.get('PLAYWRIGHT_CHROMIUM_EXECUTABLE'))
            page = browser.new_page()
            page.set_content('''<style>
              section {width:1100px;font:24px/1.3 Arial}
              .columns {display:flex;align-items:start} p {margin:0}
              .column {min-width:0}
              </style><section class="auto-layout"><div class="ff-body">
              <div class="columns ff-flexible"></div></div></section>
              <script>
              const slide=document.querySelector('section'),group=document.querySelector('.columns');
              const text='The pilot compares two shifts with similar orders. ';
              const widths=()=>[...group.children].map(p=>p.offsetWidth);
              let height=1800;
              window.Reveal={getConfig:()=>({width:1100,height}),isReady:()=>false};
              </script>''')
            page.add_script_tag(path=str(runtime))
            for count in (2, 3):
                baseline = page.evaluate("""n=>{
                    group.replaceChildren();
                    for(let i=0;i<n;i++){
                      const part=document.createElement('div');part.className='column';
                      part.style.width=100/n+'%';
                      part.appendChild(document.createElement('p')).textContent=text.repeat(i===0?8:1);
                      group.append(part);
                    }
                    return widths()
                }""", count)
                changed = page.evaluate('matsugitFit.fitSlide(slide);widths()')
                self.assertGreater(changed[0], baseline[0])
                self.assertEqual(len(set(changed[1:])), 1)
                self.assertEqual(changed, page.evaluate('matsugitFit.fitSlide(slide);widths()'))
                self.assertEqual('1', page.evaluate('slide.dataset.ffFitScale'))
                for setup in ("group.classList.remove('ff-flexible')", "slide.classList.add('no-fit')",
                              "group.firstChild.classList.add('fragment')", "height=65"):
                    page.evaluate(setup)
                    self.assertEqual(baseline, page.evaluate('matsugitFit.fitSlide(slide);widths()'))
                    page.evaluate("""height=1800;slide.classList.remove('no-fit');
                      group.classList.add('ff-flexible');group.firstChild.classList.remove('fragment')""")
                page.evaluate("matsugitFit.fitSlide(slide);group.firstChild.firstChild.textContent=text")
                self.assertEqual(baseline, page.evaluate('matsugitFit.fitSlide(slide);widths()'))
                self.assertEqual('', page.evaluate('group.style.columnGap'))
            for prefix in ('ff', 'me'):
                initial = page.evaluate("""prefix=>{
                  group.parentElement.className='me-body ff-fit-columns';
                  group.className=prefix+'-columns ff-flexible';
                  group.style.cssText='display:grid;grid-template-columns:1fr 1fr 1fr;gap:48px';
                  for (const col of group.children) {
                    col.className=prefix+'-column'; col.style.cssText='min-width:0';
                  }
                  group.lastChild.firstChild.textContent=text.repeat(7);
                  return widths();
                }""",prefix)
                changed = page.evaluate('matsugitFit.fitSlide(slide);widths()')
                self.assertGreater(changed[-1], initial[-1])
                self.assertEqual(changed, page.evaluate('matsugitFit.fitSlide(slide);widths()'))
                page.evaluate("group.classList.remove('ff-flexible')")
                self.assertEqual(initial, page.evaluate('matsugitFit.fitSlide(slide);widths()'))
                self.assertEqual('', page.evaluate('group.style.alignItems'))
                self.assertEqual('1fr 1fr 1fr', page.evaluate('group.style.gridTemplateColumns'))
            browser.close()

    def test_auto_composition_and_readability(self):
        try:
            from playwright.sync_api import sync_playwright
        except ImportError:
            self.skipTest('Playwright required')
        runtime = Path(__file__).resolve().parents[1] / 'matsugit/runtime'
        with sync_playwright() as p:
            browser = p.chromium.launch(executable_path=os.environ.get('PLAYWRIGHT_CHROMIUM_EXECUTABLE'))
            page = browser.new_page()
            page.set_content('''<div class="reveal"><div class="slides"><section id="target">
              <div class="ff-body"><ul>''' + '<li>One independent point</li>'*8 + '''</ul></div>
              </section></div></div><script>
              const slide=document.querySelector('section'),body=slide.firstElementChild;
              window.Reveal={getConfig:()=>({width:900,height:165}),isReady:()=>false,on:()=>{}};
              </script>''')
            page.add_style_tag(path=str(runtime/'layout.css'))
            page.add_style_tag(content='section {width:900px;font:26px/1 Arial} ul,li{margin:0}')
            page.add_script_tag(path=str(runtime/'fit.js'))
            for name in ['ff-body','me-body']:
                page.evaluate("name=>{slide.className='auto-layout'; body.className=name}", name)
                for _ in range(2):
                    self.assertFalse(page.evaluate('matsugitFit.fitSlide(slide).overflow'))
                    self.assertEqual(page.evaluate('slide.dataset.ffComposition'), 'columns')
                page.evaluate("slide.classList.add('tight');matsugitFit.fitSlide(slide)")
                self.assertFalse(page.evaluate("slide.hasAttribute('data-ff-composition')"))
            page.evaluate('''body.innerHTML='<p style="background:white;color:#ddd">Faint text</p>' ''')
            self.assertIn('contrast',page.evaluate('matsugitFit.measure(slide).readingIssue'))
            page.evaluate('''body.innerHTML='<p><a href="#missing">Link</a></p>' ''')
            self.assertIn('#missing',page.evaluate('matsugitFit.measure(slide).readingIssue'))
            browser.close()

    def test_spacing_changes_gradually_and_recovers_after_text_fit(self):
        try:
            from playwright.sync_api import sync_playwright
        except ImportError:
            self.skipTest('Playwright required')
        runtime = Path(__file__).resolve().parents[1] / 'matsugit/runtime/fit.js'
        with sync_playwright() as p:
            browser = p.chromium.launch(executable_path=os.environ.get('PLAYWRIGHT_CHROMIUM_EXECUTABLE'))
            page = browser.new_page()
            page.set_content('''<style>
              section {width:900px;font:28px/1 Arial}
              .ff-body {display:flow-root} p{margin:50px 0}
              </style><section><div class="ff-body"><p>Peer text</p></div></section>
              <script>let height=200;const slide=document.querySelector('section');
              window.Reveal={getConfig:()=>({width:900,height}),isReady:()=>false};</script>''')
            page.add_script_tag(content=runtime.read_text())
            # 3px measurement tolerance: only 1px must be recovered, not 30%.
            page.evaluate('height=124;matsugitFit.fitSlide(slide)')
            self.assertEqual(page.evaluate('getComputedStyle(slide.querySelector("p")).marginTop'), '49px')
            self.assertEqual(page.evaluate('getComputedStyle(slide.querySelector("p")).fontSize'), '28px')
            # Text fitting frees room; return spacing until the next step overflows.
            page.evaluate('''height=2000;slide.querySelector('p').textContent='Some longer peer text. '.repeat(30);
              matsugitFit.fitSlide(slide);height=slide.offsetHeight-15''')
            result = page.evaluate('matsugitFit.fitSlide(slide)')
            self.assertFalse(result['overflow'])
            self.assertLess(result['scale'], 1)
            margin = page.evaluate('parseFloat(getComputedStyle(slide.querySelector("p")).marginTop)')
            self.assertGreater(margin, 45)
            self.assertLessEqual(margin, 50)
            if margin < 50:
                page.evaluate('''value => {const p=slide.querySelector('p');
                  p.style.setProperty('margin-top', `${value+1}px`, 'important');
                  p.style.setProperty('margin-bottom', `${value+1}px`, 'important');}''', margin)
                self.assertTrue(page.evaluate('matsugitFit.measure(slide).overflow'))
            browser.close()

    @unittest.skipUnless(os.environ.get('QUARTO', shutil.which('quarto')), 'Quarto required')
    def test_real_renderer_and_pdf(self):
        try:
            from playwright.sync_api import sync_playwright
        except ImportError:
            self.skipTest('Playwright required')
        from matsugit.core import config, render
        from matsugit.exports import browser_artifacts
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source = root / 'deck.md'
            example = ('\n\n#### Evidence\n\n' + 'A considered statement about the evidence. ' * 13 +
                       '\n\n#### Implications\n\nA short peer paragraph.\n\n::::\n')
            source.write_text('---\nslide-layout: structured\n---\n\n## Evidence and implications {.auto-layout}\n\n'
                              '### A fixed claim\n\n:::: columns' + example +
                              '\n## Locked widths {.auto-layout}\n\n:::: columns 1:1' + example +
                              '\n## Small table\n\n| Item | Count |\n| --- | ---: |\n| Local | 2 |\n\n'
                              '::: takeaway\nA visible conclusion\n:::\n\n'
                              '## Long list\n\n### Evidence\n\n' +
                              ''.join(f'- Supporting fact number {n}.\n' for n in range(24)) +
                              '\n::: takeaway\nA visible conclusion\n:::\n')
            before = source.read_bytes()
            output = root / 'render'
            render(config(source, {'theme':'default'}), output, formats=('slides',))
            with sync_playwright() as p:
                browser = p.chromium.launch(executable_path=os.environ.get('PLAYWRIGHT_CHROMIUM_EXECUTABLE'))
                page = browser.new_page(viewport={'width':1440,'height':1000})
                page.goto((output/'slides.html').as_uri())
                page.wait_for_function('window.Reveal?.isReady() && !!window.matsugitFit?.fitAll')
                page.evaluate('document.fonts.ready')
                reports = page.evaluate('matsugitFit.fitAll().filter(Boolean)')
                self.assertTrue(reports)
                # Use the real Quarto CSS, not just a test flex layout.
                widths = page.evaluate('''() => {
                    const slide = Reveal.getCurrentSlide();
                    matsugitFit.fitSlide(slide);
                    return [...slide.querySelectorAll('.ff-flexible > .column')].map(c=>c.offsetWidth)
                }''')
                self.assertEqual(len(widths), 2)
                self.assertGreater(widths[0], widths[1])
                self.assertEqual(0, page.locator('#locked-widths .ff-flexible').count())
                self.assertEqual(2, page.locator('#locked-widths .column').count())
                readings = []
                for number in (2,3):
                    page.evaluate("n=>Reveal.slide(n)",number)
                    page.wait_for_function("n=>Reveal.getIndices().h===n",arg=number)
                    readings.append(page.evaluate("""() => {
                      const s=Reveal.getCurrentSlide(), b=s.querySelector('.ff-body'), t=s.querySelector('.ff-takeaway');
                      matsugitFit.fitSlide(s);
                      const report=matsugitFit.measure(s);
                      return [t.offsetTop+t.offsetHeight, report.overflow, report.overlap,
                        b.scrollHeight>b.clientHeight+3, b.querySelector('table')?.offsetWidth/s.offsetWidth||0,
                        getComputedStyle(t).fontSize, getComputedStyle(s.querySelector('h2')).fontSize];
                    }"""))
                light,dense=readings
                self.assertGreater(light[4], .95)
                self.assertEqual(light[1:4], [False,False,False])
                self.assertEqual(dense[1:4], [True,False,True])
                self.assertTrue(665 <= light[0] <= 704, readings)
                self.assertAlmostEqual(light[0],dense[0],delta=1)
                self.assertEqual(light[5:],dense[5:])
                page.screenshot(path=str(root/'auto-fit-rendered.png'))
                browser.close()
            browser_artifacts(output, root/'deck.pdf')
            self.assertTrue((root/'deck.pdf').read_bytes().startswith(b'%PDF-'))
            self.assertEqual(source.read_bytes(), before)

    def test_bounded_peer_fitting_and_reset(self):
        try:
            from playwright.sync_api import sync_playwright
        except ImportError:
            self.skipTest('Playwright required')
        runtime = Path(__file__).resolve().parents[1] / 'matsugit/runtime/fit.js'
        with sync_playwright() as p:
            browser = p.chromium.launch(executable_path=os.environ.get('PLAYWRIGHT_CHROMIUM_EXECUTABLE'))
            page = browser.new_page(viewport={'width':1200,'height':900})
            page.set_content('''<style>
              section {width:900px;font:28px/1.3 Arial} h2{font-size:48px;margin:0}
              .ff-claim{font-size:24px} .columns{display:flex;gap:30px}
              .column{width:435px} h4{font-size:28px;margin:10px 0}
              p{margin:15px 0} .source{font-size:16px}
              </style><div class="reveal"><div class="slides"><section id="slide">
              <h2>Fixed title</h2><div class="ff-claim">Fixed claim</div><div class="ff-body">
              <div class="columns"><div class="column"><h4>First heading</h4><p id="dense"></p></div>
              <div class="column"><h4>Second heading</h4><p id="peer">Short peer paragraph.</p></div></div>
              <div class="source">Fixed source</div></div></section></div></div>
              <script>let height=2000;const slide=document.querySelector('section');
              const Reveal={isReady:()=>true,getConfig:()=>({width:900,height}),
              getCurrentSlide:()=>slide,getSlides:()=>[slide],on:()=>{}};window.Reveal=Reveal;
              dense.textContent='A considered statement about the evidence and its implications. '.repeat(9);
              </script>''')
            page.add_script_tag(content=runtime.read_text())
            page.evaluate('matsugitFit.fitSlide(slide)')
            self.assertEqual(page.locator('#peer').get_attribute('style'), None)
            baseline = page.evaluate('''() => ({title:getComputedStyle(slide.querySelector('h2')).fontSize,
              claim:getComputedStyle(slide.querySelector('.ff-claim')).fontSize,
              heading:getComputedStyle(slide.querySelector('h4')).fontSize,
              source:getComputedStyle(slide.querySelector('.source')).fontSize})''')
            page.evaluate('height=slide.offsetHeight-65')
            report = page.evaluate('matsugitFit.fitSlide(slide)')
            self.assertFalse(report['overflow'], report)
            sizes = page.evaluate('[dense,peer].map(e=>parseFloat(getComputedStyle(e).fontSize))')
            self.assertEqual(sizes[0], sizes[1])
            self.assertGreaterEqual(sizes[0], 28 * .88 - .01)
            self.assertLess(sizes[0], 28)
            after = page.evaluate('''() => ({title:getComputedStyle(slide.querySelector('h2')).fontSize,
              claim:getComputedStyle(slide.querySelector('.ff-claim')).fontSize,
              heading:getComputedStyle(slide.querySelector('h4')).fontSize,
              source:getComputedStyle(slide.querySelector('.source')).fontSize})''')
            self.assertEqual(baseline, after)
            self.assertGreaterEqual(page.evaluate('parseFloat(getComputedStyle(peer).marginTop)'), 15 * .9)
            self.assertGreaterEqual(page.evaluate('parseFloat(getComputedStyle(peer).marginBottom)'), 15 * .9)
            page.evaluate('matsugitFit.fitSlide(slide)')
            self.assertEqual(sizes, page.evaluate('[dense,peer].map(e=>parseFloat(getComputedStyle(e).fontSize))'))
            page.screenshot(path='/tmp/matsugit-auto-fit.png')
            page.evaluate('height=150')
            self.assertTrue(page.evaluate('matsugitFit.fitSlide(slide).unresolved'))
            self.assertGreaterEqual(page.evaluate('parseFloat(getComputedStyle(dense).fontSize)'), 28*.88-.01)
            self.assertGreaterEqual(page.evaluate('parseFloat(getComputedStyle(peer).marginTop)'), 15 * .9)
            page.evaluate('height=2000;matsugitFit.fitSlide(slide)')
            self.assertEqual(page.evaluate('getComputedStyle(dense).fontSize'), '28px')
            self.assertEqual(page.evaluate('getComputedStyle(peer).marginTop'), '15px')
            page.evaluate('height=150;slide.classList.add("no-fit");matsugitFit.fitSlide(slide)')
            self.assertEqual(page.evaluate('getComputedStyle(dense).fontSize'), '28px')
            page.evaluate('''slide.classList.remove('no-fit');
              slide.querySelector('.ff-body').innerHTML='<table style="font-size:21px"><tr><th>A</th><th>B</th></tr><tr><td>Many words here</td><td>A peer</td></tr></table><img style="height:28px;width:300px" alt="fixed connector">';
              height=80;matsugitFit.fitSlide(slide)''')
            table_sizes = page.evaluate('[...slide.querySelectorAll("th,td")].map(e=>parseFloat(getComputedStyle(e).fontSize))')
            self.assertTrue(all(size >= 20 for size in table_sizes), table_sizes)
            self.assertEqual(len(set(table_sizes)), 1)
            self.assertEqual(page.evaluate('getComputedStyle(slide.querySelector("img")).height'), '28px')
            browser.close()
