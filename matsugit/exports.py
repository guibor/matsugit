"""Explicit local exports. Writing a synced folder is not proof of cloud sync."""
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from uuid import uuid4
from xml.dom import minidom
from urllib.parse import unquote, urlsplit
import zipfile
import xml.etree.ElementTree as ET

from .core import Error, install_theme, normalize, render, run, read_json, prepare_diagrams, bounded_source
from .layout import presentation_blocks, slides
from .charts import prepare as charts, style
from .components import prepare as components
from .targets import settings as global_settings
from . import export_state


def setup():
    root = Path.home() / '.local/share/matsugit/export-tools'
    python = root / ('Scripts/python.exe' if os.name == 'nt' else 'bin/python')
    command = [sys.executable, '-m', 'venv']
    if python.exists():
        command.append('--upgrade')
    subprocess.run([*command, str(root)], check=True)
    locked = Path(__file__).parent / 'dependencies/export.txt'
    subprocess.run([str(python), '-m', 'pip', 'install', '--require-hashes',
                    '--only-binary=:all:', '-r', str(locked)], check=True)
    subprocess.run([str(python), '-m', 'playwright', 'install', 'chromium'], check=True)
    print(f'PDF and diagram export ready: {python}')


def browser_artifacts(directory, pdf=None, *, view='slides'):
    if view not in ('document', 'slides'):
        raise Error('Export view must be document or slides')
    if importlib.util.find_spec('playwright') is None:
        # A stale export environment must fail once, not recursively relaunch itself.
        if os.environ.get('_MATSUGIT_EXPORT_REEXEC') == '1':
            raise Error('Export Python cannot import Playwright. Run matsugit setup-export to repair it')
        python = Path(os.environ.get('MATSUGIT_EXPORT_PYTHON', str(
            Path.home() / '.local/share/matsugit/export-tools' /
            ('Scripts/python.exe' if os.name == 'nt' else 'bin/python'))))
        if not python.is_file():
            raise Error('PDF/diagram export needs Chromium. Run matsugit setup-export once')
        env = dict(os.environ, PYTHONPATH=str(Path(__file__).resolve().parent.parent),
                   _MATSUGIT_EXPORT_REEXEC='1')
        result = subprocess.run([str(python), '-m', 'matsugit.exports', str(directory),
                                 str(pdf) if pdf else '', view], env=env, capture_output=True, text=True, timeout=240)
        if result.returncode:
            raise Error(result.stderr.strip() or 'Browser export failed')
        return json.loads(result.stdout)
    from playwright.sync_api import TimeoutError as PlaywrightTimeoutError, sync_playwright
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get('MATSUGIT_CHROME'))
        page = browser.new_page(viewport={'width': 1280, 'height': 720}, device_scale_factor=2)
        # Generated output is self-contained. Never fetch private links or remote images.
        page.route('**/*', lambda route: route.abort() if urlsplit(route.request.url).scheme in ('http', 'https') else route.continue_())
        slide_pdf = pdf and view == 'slides'
        path = directory / ('slides.html' if slide_pdf else 'index.html')
        query = '?print-pdf&pdfSeparateFragments=false' if slide_pdf else ''
        page.goto(path.as_uri() + query, wait_until='load')
        if slide_pdf:
            # Reveal sets isReady and print-pdf before it detaches the slides
            # and builds print pages over several animation frames.
            try:
                page.wait_for_function("""() => window.Reveal?.isReady() &&
                    document.documentElement.classList.contains('print-pdf') &&
                    !document.body.classList.contains('loading-scroll-mode') &&
                    document.querySelector('.reveal .slides .pdf-page > section') !== null""",
                                       timeout=30000)
            except PlaywrightTimeoutError as exc:
                raise Error('Slide print layout did not finish. No PDF was written. '
                            'Check the slide preview and retry.') from exc
        page.evaluate('document.fonts.ready')
        diagrams = page.locator('svg.mermaid-js')
        if page.locator('.mermaid').count():
            page.wait_for_function('document.querySelectorAll(".mermaid").length === document.querySelectorAll("svg.mermaid-js").length', timeout=30000)
        names = []
        if pdf:
            if slide_pdf:
                page.evaluate("""async () => {
                    window.matsugitFit?.fitAll();
                    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                }""")
            page.pdf(path=str(pdf), print_background=True, prefer_css_page_size=True,
                     **({} if slide_pdf else {'format':'A4', 'margin':{side:'18mm' for side in ('top','bottom','left','right')}}))
        else:
            for index in range(diagrams.count()):
                name = f'diagram-{index}.png'
                diagrams.nth(index).screenshot(path=str(directory / name))
                names.append(name)
        browser.close()
    return names


def pptx_ast(ast, directory, pandoc, diagram_names):
    diagrams = iter(diagram_names)
    def visit(node):
        if isinstance(node, list):
            result = []
            for item in node:
                converted = visit(item)
                if isinstance(converted, dict) and converted.get('t') == 'Div' and not set(converted['c'][0][1]) & {'columns', 'column', 'notes'}:
                    # The PPTX writer otherwise silently loses tables/images nested in CSS wrappers.
                    result.extend(converted['c'][1])
                else:
                    result.append(converted)
            return result
        if not isinstance(node, dict):
            return node
        if node.get('t') == 'Div' and 'ff-diagram' in node['c'][0][1]:
            name = next(diagrams, None)
            if name is None:
                raise Error('A diagram could not be captured for PowerPoint; nothing exported')
            return {'t':'Para', 'c':[{'t':'Image', 'c':[['',[],[]], [], [name,'']]}]}
        if node.get('t') == 'RawBlock' and node['c'][0] == 'html':
            converted = json.loads(run([*pandoc, '-f', 'html', '-t', 'json'], text=node['c'][1]))
            return {'t':'Div', 'c':[['',[],[]], visit(converted['blocks'])]}
        if node.get('t') == 'Image':
            node['c'][-1][0] = unquote(node['c'][-1][0])
        if node.get('t') == 'Div' and 'columns' in node['c'][0][1] and len(node['c'][1]) > 2:
            # Pandoc's PowerPoint layouts only have two content placeholders.
            node['c'][0][1].remove('columns')
        return {key: visit(value) for key, value in node.items()}
    return visit(ast)


def mark_table_merges(ast):
    """Tag merge origins only in the temporary PPTX input, not the source."""
    prefix = 'matsugit' + uuid4().hex
    spans = {}

    def visit(node):
        if isinstance(node, list):
            for child in node:
                visit(child)
        elif isinstance(node, dict):
            if node.get('t') == 'Table':
                _, _, _, head, bodies, foot = node['c']
                rows = head[1] + [r for body in bodies for r in body[2] + body[3]] + foot[1]
                for index, (_, cells) in enumerate(rows):
                    header = len(head[1]) > 1 and index < len(head[1])
                    for _, _, height, width, blocks in cells:
                        if height > 1 or width > 1 or header:
                            marker = prefix + str(len(spans))
                            spans[marker] = (height, width, header)
                            blocks.append({'t': 'Para', 'c': [{'t': 'Str', 'c': marker}]})
            for child in node.values():
                visit(child)

    visit(ast['blocks'])
    return spans


def restore_table_merges(artifact, spans):
    """Apply DrawingML merge geometry to Pandoc's existing, styled native cells."""
    if not spans:
        return
    ns = 'http://schemas.openxmlformats.org/drawingml/2006/main'
    pending = dict(spans)
    def children(el, tag):
        return [n for n in el.childNodes if n.namespaceURI == ns and n.localName == tag]
    def properties(el, tag):
        match = children(el, tag)
        if match:
            return match[0]
        node = el.ownerDocument.createElementNS(ns, el.prefix + ':' + tag)
        el.insertBefore(node, el.firstChild)
        return node
    def patch(data):
        doc = minidom.parseString(data)
        changed = False
        for tbl in doc.getElementsByTagNameNS(ns, 'tbl'):
            rows = [children(tr, 'tc') for tr in children(tbl, 'tr')]
            for y, row in enumerate(rows):
                for x, tc in enumerate(row):
                    for body in children(tc, 'txBody'):
                        for p in children(body, 'p'):
                            words = ''.join(t.firstChild.data for t in p.getElementsByTagNameNS(ns,'t') if t.firstChild)
                            if words not in pending:
                                continue
                            height, width, header = pending.pop(words)
                            if y + height > len(rows) or any(x+width > len(r) for r in rows[y:y+height]):
                                raise Error('PowerPoint writer changed the table grid; nothing exported')
                            body.removeChild(p)
                            if not children(body, 'p'):
                                body.appendChild(doc.createElementNS(ns, p.tagName))
                            if header:
                                # PowerPoint's native firstRow flag styles only tier one.
                                for para in children(body, 'p'):
                                    if width > 1:
                                        properties(para,'pPr').setAttribute('algn','ctr')
                                    for run_node in children(para, 'r'):
                                        properties(run_node,'rPr').setAttribute('b','1')
                            for dy in range(height):
                                for dx in range(width):
                                    cell = rows[y+dy][x+dx]
                                    if (dx or dy) and any(t.firstChild and t.firstChild.data
                                                          for t in cell.getElementsByTagNameNS(ns, 't')):
                                        raise Error('PowerPoint merge would hide cell content; nothing exported')
                                    if dy == 0 and height > 1:
                                        cell.setAttribute('rowSpan', str(height))
                                    if dx == 0 and width > 1:
                                        cell.setAttribute('gridSpan', str(width))
                                    if dx:
                                        cell.setAttribute('hMerge', '1')
                                    if dy:
                                        cell.setAttribute('vMerge', '1')
                            changed = True
        return doc.toxml(encoding='utf-8') if changed else data

    staged = artifact.with_suffix('.merged.pptx')
    with zipfile.ZipFile(artifact) as src, zipfile.ZipFile(staged, 'w') as dst:
        for info in src.infolist():
            data = src.read(info)
            if info.filename.startswith('ppt/slides/slide') and info.filename.endswith('.xml'):
                data = patch(data)
            dst.writestr(info, data)
    if pending:
        raise Error('PowerPoint writer omitted a merged table cell; nothing exported')
    os.replace(staged, artifact)


def color_reference(pandoc, directory, palette):
    """Use Pandoc's native layouts, with the selected theme's chart palette."""
    reference = directory / 'reference.pptx'
    subprocess.run([*pandoc, '-o', str(reference), '--print-default-data-file=reference.pptx'], check=True)
    ns = {'a': 'http://schemas.openxmlformats.org/drawingml/2006/main'}
    colors = style(palette)
    with zipfile.ZipFile(reference) as archive:
        files = {item.filename: archive.read(item) for item in archive.infolist()}
    for name, data in files.items():
        if not name.startswith('ppt/theme/') or not name.endswith('.xml'):
            continue
        root = ET.fromstring(data)
        for tag, value in {'dk1':colors['ink'], 'dk2':colors['ink'], 'lt1':colors['background'],
                           **{f'accent{i+1}':v for i,v in enumerate(colors['series'][:6])}}.items():
            element = root.find(f'.//a:clrScheme/a:{tag}', ns)
            if element is not None:
                element.clear()
                ET.SubElement(element, '{'+ns['a']+'}srgbClr', {'val': value.lstrip('#')})
        files[name] = ET.tostring(root, encoding='utf-8', xml_declaration=True)
    with zipfile.ZipFile(reference, 'w', zipfile.ZIP_DEFLATED) as archive:
        for name, data in files.items():
            archive.writestr(name, data)
    return reference


def export_file(settings, kind, output=None, *, sync_folder=False, reference=None, source_text=None, replace=False, view='slides'):
    from .export_boundary import audience_name
    audience = settings.get('audience')
    suffix = '-' + audience_name(audience) if audience is not None else ''
    if kind not in ('html', 'zip', 'pptx', 'pdf'):
        raise Error('Supported export formats: html, zip, pptx, pdf')
    if view not in ('document', 'slides'):
        raise Error('Export view must be document or slides')
    if view == 'document' and kind not in ('html', 'pdf'):
        raise Error('Document export supports HTML or PDF; ZIP includes both views and PowerPoint uses slides')
    if output and sync_folder:
        raise Error('Choose --output or --sync-folder, not both')
    if sync_folder:
        directory = global_settings().get('export_directory')
        if not directory or not Path(directory).expanduser().is_dir():
            raise Error('Configure an existing folder with matsugit export-folder /path/to/OneDrive/Decks')
        output = Path(directory).expanduser() / (settings['slug'] + suffix + ('-document' if view == 'document' else '') + '.' + kind)
    if output is None:
        raise Error('Choose --output FILE or --sync-folder')
    output = Path(output).expanduser().absolute()
    previous = export_state.check(output, settings['source'], replace) if sync_folder or replace else None
    if not (sync_folder or replace) and (output.exists() or output.is_symlink()):
        raise Error(f'Export already exists; choose a new filename (nothing overwritten): {output}')
    if not output.parent.is_dir():
        raise Error('Export destination directory does not exist')
    warnings = []
    with tempfile.TemporaryDirectory(prefix='matsugit-export-') as temp:
        root = Path(temp)
        artifact = root / ('export.' + kind)
        rendered = root / 'render'
        if kind in ('html', 'zip', 'pdf'):
            render(settings, rendered, source_text=source_text,
                   formats=('document', 'slides') if kind == 'zip' else (view,))
            if kind == 'html':
                shutil.copyfile(rendered / ('index.html' if view == 'document' else 'slides.html'), artifact)
                warnings.append(f'Standalone {view} HTML; use ZIP for document/source links and the complete bundle.')
            elif kind == 'zip':
                with zipfile.ZipFile(artifact, 'w', zipfile.ZIP_DEFLATED) as archive:
                    for path in sorted(rendered.rglob('*')):
                        if path.is_file() and not path.is_symlink():
                            archive.write(path, path.relative_to(rendered))
            else:
                browser_artifacts(rendered, artifact, view=view)
        else:
            rendered.mkdir()
            theme = install_theme(settings, rendered)
            source_text = bounded_source(settings['source'], source_text)
            ast = normalize(settings, rendered, source_text=source_text, editable_source=False, native_tables=True)
            from .canvas import contains
            ast['blocks'] = presentation_blocks(ast['blocks'])
            if contains(ast):
                raise Error('HTML canvases cannot be embedded in editable PowerPoint. Use HTML/ZIP/PDF, or replace the canvas with an image first')
            palette = read_json(rendered / 'theme' / theme['charts']) if theme.get('charts') else {}
            ast = slides(components(charts(prepare_diagrams(ast, rendered, theme, palette), rendered, palette)), source_text)
            if not ast['meta'].get('slide-title-page', {'c':True})['c']:
                ast['meta'] = {k:v for k,v in ast['meta'].items() if k not in ('title', 'subtitle')}
            names = []
            if 'ff-diagram' in json.dumps(ast):
                full = root / 'diagram-render'
                render(settings, full, source_text=source_text)
                names = browser_artifacts(full)
                for name in names:
                    shutil.copyfile(full / name, rendered / name)
            pandoc = [settings['quarto'], 'pandoc']
            ast = pptx_ast(ast, rendered, pandoc, names)
            spans = mark_table_merges(ast)
            reference = (Path(reference).expanduser().resolve() if reference else
                         rendered / 'theme' / theme['powerpoint'] if theme.get('powerpoint') else
                         color_reference(pandoc, root, palette))
            run([*pandoc, '-f', 'json', '-t', 'pptx', '--slide-level=2',
                 '--reference-doc', str(reference), '-o', str(artifact)],
                cwd=rendered, text=json.dumps(ast))
            restore_table_merges(artifact, spans)
            warnings.append('Editable PowerPoint: native text and tables, including merged cells; charts and diagrams are images. CSS layouts and complex blocks can differ. Review before sharing.')
        # Stage beside the destination, then recheck for edits made during rendering.
        fd, staged = tempfile.mkstemp(prefix='.matsugit-export-', dir=output.parent)
        try:
            with os.fdopen(fd, 'wb') as destination, artifact.open('rb') as source:
                shutil.copyfileobj(source, destination)
                destination.flush(); os.fsync(destination.fileno())
            if export_state.digest(output) != previous:
                raise Error('Export destination changed during rendering; nothing overwritten')
            if previous is None:
                # File-provider folders may not support hard links.
                with output.open('xb') as destination, open(staged, 'rb') as prepared:
                    shutil.copyfileobj(prepared, destination)
                    destination.flush(); os.fsync(destination.fileno())
            else:
                os.chmod(staged, output.stat().st_mode & 0o777)
                os.replace(staged, output)
        finally:
            Path(staged).unlink(missing_ok=True)
        if sync_folder or replace:
            try:
                export_state.record(output, settings['source'])
            except (OSError, Error) as error:
                warnings.append(f'Export saved, but ownership receipt failed: {error}. Next replacement needs confirmation.')
    return {'path': str(output), 'format': kind, 'view': 'both' if kind == 'zip' else view, 'warnings': warnings,
            'sync': 'Saved locally. OneDrive upload status is not verified.' if sync_folder else None}


if __name__ == '__main__':
    print(json.dumps(browser_artifacts(Path(sys.argv[1]), Path(sys.argv[2]) if sys.argv[2] else None,
                                     view=sys.argv[3] if len(sys.argv) > 3 else 'slides')))
