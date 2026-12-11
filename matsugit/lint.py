"""Conservative authoring checks; layout warnings are not a substitute for review."""
import json
import os
from pathlib import Path
from .core import run
from .compat import env
from .layout import plain, classes, slides, metadata
from .components import prepare
from .charts import dataset, is_chart
from .diagrams import is_diagram


def walk(node):
    if isinstance(node, dict):
        yield node
        for value in node.values():
            yield from walk(value)
    elif isinstance(node, list):
        for value in node:
            yield from walk(value)


def inspect(ast):
    findings = []
    def add(code, title, message):
        findings.append(dict(code=code, slide=title, message=message))
    ast['meta'] = metadata(ast.get('meta', {}))
    # Validate components before measuring the final slide structure.
    prepared = slides(prepare(ast))
    groups, title, blocks = [], 'Opening', []
    for block in prepared['blocks']:
        if block.get('t') == 'Header' and block['c'][0] == 2:
            if blocks:
                groups.append((title, blocks))
            title, blocks = plain(block['c'][2]), []
        else:
            blocks.append(block)
    if blocks:
        groups.append((title, blocks))
    for title, blocks in groups:
        # Speaker notes should not count against slide density.
        def visible(n, measure=False):
            if isinstance(n, list):
                return [visible(x, measure) for x in n]
            if isinstance(n, dict):
                if 'notes' in classes(n):
                    return {}
                if measure and is_chart(n):
                    return {'t': 'Str', 'c': dataset(n).get('caption', '')}
                if measure and is_diagram(n):
                    return {'t': 'Str', 'c': dict(n['c'][0][2]).get('caption', '')}
                return {k:visible(v, measure) for k,v in n.items()}
            return n
        nodes = list(walk(visible(blocks)))
        words = len(plain(visible(blocks, measure=True)).split())
        if len(title) > 95:
            add('long-title', title, 'Title exceeds 95 characters; move detail into the smaller claim.')
        if words > 150:
            add('dense-slide', title, f'{words} words; consider rows, a second slide or presenter notes.')
        for node in nodes:
            if is_chart(node):
                dataset(node)
                if not any('source' in classes(n) or 'ff-source' in classes(n) for n in nodes):
                    add('chart-source', title, 'State the source and period of chart data.')
            if node.get('t') == 'Table':
                _, _, specs, _, bodies, _ = node['c']
                rows = sum(len(b[2])+len(b[3]) for b in bodies)
                if rows > 10 or len(specs) > 6:
                    add('dense-table', title, f'Table has {rows} rows and {len(specs)} columns; inspect projected readability.')
    return findings


def check(source, quarto):
    source = Path(source)
    from .source import read
    fmt = 'org' if source.suffix.lower() == '.org' else 'markdown'
    ast = read(source.read_text(encoding='utf-8'), fmt, [quarto, 'pandoc'])
    return inspect(ast)


def rendered(directory, *, review_dir=None):
    """Optional local browser pass. Never allow network requests from a deck."""
    try:
        from playwright.sync_api import sync_playwright
    except ImportError as exc:
        raise ValueError('Visual lint requires matsugit[lint] and playwright install chromium') from exc
    path = Path(directory).resolve()/'slides.html'
    if not path.is_file():
        raise ValueError('Visual lint needs an existing rendered slides.html')
    if review_dir:
        review_dir = Path(review_dir)
        if review_dir.exists():
            raise ValueError('Choose a new review directory; existing files are retained.')
        review_dir.mkdir(mode=0o700, parents=True)
    findings=[]
    with sync_playwright() as p:
        kwargs={'headless':True}
        if env('MATSUGIT_CHROMIUM'):
            kwargs['executable_path']=env('MATSUGIT_CHROMIUM')
        browser=p.chromium.launch(**kwargs)
        try:
            page=browser.new_page(viewport={'width':1440,'height':900})
            page.route('http://**',lambda r:r.abort())
            page.route('https://**',lambda r:r.abort())
            page.goto(path.as_uri())
            page.wait_for_function('window.Reveal?.isReady()',timeout=30000)
            if review_dir:
                page.evaluate("Reveal.configure({transition:'none', controls:false, autoSlide:0})")
                page.add_style_tag(content='.ff-reader-tools,.slide-menu-button {display:none!important}')
            page.evaluate('document.fonts.ready')
            page.evaluate('window.MathJax?.startup?.promise || Promise.resolve()')
            # Use the exact measurement shipped with previews, exports and CI.
            # An older export can still be checked without rebuilding it.
            if not page.evaluate('!!window.matsugitFit'):
                page.add_script_tag(path=str(Path(__file__).parent / 'runtime/fit.js'))
            count=page.evaluate('Reveal.getSlides().length')
            if review_dir and count>200:
                raise ValueError('Visual capture is limited to 200 slides per run.')
            for i in range(count):
                page.evaluate('i=>{const s=Reveal.getSlides()[i];const n=Reveal.getIndices(s);Reveal.slide(n.h,n.v)}',i)
                page.wait_for_timeout(300)
                page.wait_for_function('''() => !document.querySelector('section.present pre.mermaid') &&
                    [...Reveal.getCurrentSlide().querySelectorAll('img')].every(img => img.complete)''', timeout=30000)
                result=page.evaluate('i=>matsugitFit.measure(Reveal.getSlides()[i])',i)
                if review_dir:
                    page.screenshot(path=str(review_dir/f'slide-{i+1:03d}.png'), animations='disabled')
                    issues=page.evaluate("""() => {
                      const slide=Reveal.getCurrentSlide(), out=[];
                      const title=slide.querySelector('h1,h2'), claim=slide.querySelector('.ff-claim,.me-claim');
                      const size=el=>parseFloat(getComputedStyle(el).fontSize);
                      if (title && claim && size(title)<=size(claim))
                        out.push('The title is no larger than the claim. Check their visual hierarchy.');
                      if (Array.from(slide.querySelectorAll('th,td,figcaption,li,.ff-takeaway')).some(
                          el=>el.offsetWidth && size(el)<16 && el.textContent.trim()))
                        out.push('Small visible labels or evidence. Inspect legibility at presentation size.');
                      if (slide.querySelectorAll('table,figure').length>2)
                        out.push('Several exhibits compete for attention. Check the reading order.');
                      return out;
                    }""")
                    findings.extend(dict(code='visual-review',slide=str(i+1),message=message) for message in issues)
                if not result:
                    findings.append(dict(code='unmeasured',slide=str(i + 1),message='Slide geometry could not be measured; inspect this slide.'))
                    continue
                for code in ('overflow','overlap','broken'):
                    if result[code]:
                        findings.append(dict(code=code,slide=result['title'],message='Rendered '+code+' detected. Inspect the slide; do not hide overflowing content.'))
                if result.get('readingIssue'):
                    findings.append(dict(code='readability', slide=result['title'], message=result['readingIssue']))
        finally:
            browser.close()
    return findings
