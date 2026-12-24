"""A leaner preview must render exactly like the full local file."""
import os
from pathlib import Path
import subprocess
import tempfile

from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[2]
with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
    folder = Path(tmp)
    subprocess.run([root/'bin/matsugit', 'render', root/'skills/matsugit/assets/slide-types.md',
                    '--theme', 'default', '--only', 'slides', '--output', folder], check=True)
    original, compact = folder/'slides.html', folder/'preview.html'
    subprocess.run(['node', '--input-type=module', '-e', """
      import {compactSlideTransfer} from './codex-plugin/src/store.mjs';
      import fs from 'node:fs';
      const html=fs.readFileSync(process.argv[1],'utf8');
      fs.writeFileSync(process.argv[2], compactSlideTransfer(html));
    """, original, compact], cwd=root, check=True)
    print('Preview bytes:', original.stat().st_size, '->', compact.stat().st_size, flush=True)
    assert compact.stat().st_size <= original.stat().st_size
    browser = pw.chromium.launch(executable_path=os.getenv('PLAYWRIGHT_CHROMIUM_EXECUTABLE'))
    pages = []
    for path in (original, compact):
        page = browser.new_page(viewport={'width':1280,'height':720}, reduced_motion='reduce')
        page.route('**/*', lambda r: r.continue_() if r.request.url.startswith('file:') else r.abort())
        page.goto(path.as_uri())
        page.wait_for_function('window.Reveal?.isReady() && window.matsugitFit')
        page.evaluate("Reveal.configure({transition:'none',autoSlide:0})")
        page.evaluate('document.fonts.ready')
        pages.append(page)
    total = pages[0].evaluate('Reveal.getSlides().length')
    assert total >= 12
    for i in range(total):
        shots = []
        for page in pages:
            page.evaluate('''async i=>{
                Reveal.slide(i);
                await document.fonts.ready;
                await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
                matsugitFit.fitSlide(Reveal.getCurrentSlide());
            }''', i)
            shots.append(page.screenshot(animations='disabled'))
        assert shots[0] == shots[1], f'Slide {i+1} changed in transfer'
    print(total, 'matching slide captures')
    browser.close()
