"""Conservative local preview patches. Export/CI always use the full renderer."""
from copy import deepcopy
from html import escape
from html.parser import HTMLParser
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
from collections import defaultdict

from . import core
from .layout import slides
from .document import document


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def pandoc_command(quarto):
    """Use Quarto's own bundled Pandoc, never an unrelated system version."""
    executable = shutil.which(str(quarto))
    if executable:
        directory = Path(executable).resolve().parent / 'tools'
        for candidate in (directory / 'pandoc', directory / 'x86_64/pandoc', directory / 'aarch64/pandoc'):
            if candidate.is_file() and os.access(candidate, os.X_OK):
                return [str(candidate)]
    return [str(quarto), 'pandoc']


def safe_inlines(nodes):
    for node in nodes:
        kind, content = node.get('t'), node.get('c')
        if kind in ('Str', 'Space', 'SoftBreak', 'LineBreak'):
            continue
        if kind in ('Emph', 'Strong', 'Strikeout', 'Superscript', 'Subscript', 'SmallCaps', 'Underline'):
            if safe_inlines(content):
                continue
        # Raw HTML, code, math, images, footnotes and attributed spans may need
        # Quarto processing or JS initialization. Leave them to a full render.
        if kind == 'Link' and content[0] == ['', [], []] and safe_inlines(content[1]):
            if re.match(r'^(?:https?://|mailto:|tel:|#)', content[2][0]):
                continue
        return False
    return True


class _Located(str):
    """Projections rebuild lists and dicts, but preserve scalar token values."""


def first_word(content):
    first = content[0] if content else None
    if first and first['t'] in ('Strong', 'Emph'):
        return first_word(first['c'])
    return first if first and first['t'] == 'Str' else {}


def locate_inlines(ast, text):
    """Bind exact source units before slide splits, omissions or reordering.

    This is intentionally a subset of Markdown. Pair repeated labels only
    when every occurrence is accounted for in both representations. The
    parent editor re-parses the line and owns the actual replacement range.
    """
    source, blocks = defaultdict(list), defaultdict(list)
    for number, line in enumerate(text.split('\n'), 1):
        line = line.strip()
        if not line or len(line) > 65536:
            continue
        if line.startswith('|') and line.endswith('|') and '\\|' not in line and '`' not in line:
            units = enumerate(line[1:-1].split('|'), 1)
        else:
            line = re.sub(r'^(?:#{1,6}|[-*+>]|\d+[.)])\s+', '', line)
            units = [(0, re.sub(r'\s+\{[#.][^{}]*\}\s*$', '', line))]
        for column, value in units:
            label = value.strip()
            if not label or len(label) > 1200:
                continue
            wrapped = re.fullmatch(r'(\*\*|\*|__|_)(.+)\1', label)
            source[wrapped[2] if wrapped else label].append(f'{number}:{column}')

    def collect(node):
        if isinstance(node, list):
            for item in node:
                collect(item)
        elif isinstance(node, dict):
            kind = node.get('t')
            if kind in ('Plain', 'Para', 'Header'):
                content = node['c'][2] if kind == 'Header' else node['c']
                runs = content[0]['c'] if len(content) == 1 and content[0]['t'] in ('Strong','Emph') else content
                if runs and all(item['t'] in ('Str', 'Space') for item in runs):
                    label = ''.join(item.get('c', ' ') for item in runs)
                    blocks[label].append(content)
                return
            for item in node.values():
                collect(item)

    collect(ast['blocks'])
    for label, copies in blocks.items():
        lines = source.get(label, ())
        if len(lines) == len(copies):
            for run, origin in zip(copies, lines):
                word = first_word(run)
                if word:
                    word['c'] = _Located(word['c'])
                    word['c'].origin = origin


def annotate(ast, *, heading_slots=False):
    """Keep block geometry unchanged: anchors surround only inert inline runs."""
    result = deepcopy(ast)
    slots, origins = {}, {}

    def visit(node):
        if isinstance(node, list):
            for child in node:
                visit(child)
        elif isinstance(node, dict):
            kind = node.get('t')
            if kind in ('Plain', 'Para') or (heading_slots and kind == 'Header'):
                content = node['c'][2] if kind == 'Header' else node['c']
                if content and safe_inlines(content):
                    key = 'ffp-' + str(len(slots))
                    slots[key] = content[:]
                    attrs = [['data-ff-preview', key]]
                    origin = getattr(first_word(content).get('c'), 'origin', None)
                    if origin:
                        origins[key] = origin
                        attrs.append(['data-ff-origin', origin])
                    content[:] = [{'t': 'Span', 'c': [['', [], attrs], content[:]]}]
                    return
            elif kind == 'Header' and node['c'][2]:
                # Reading headings remain global dependencies (anchors, TOC).
                origin = getattr(first_word(node['c'][2]).get('c'), 'origin', None)
                if origin:
                    node['c'][1][2].append(['data-ff-heading', origin])
            for child in node.values():
                visit(child)

    visit(result.get('blocks', []))

    def blank(node):
        if isinstance(node, list):
            return [blank(n) for n in node]
        if isinstance(node, dict):
            if node.get('t') == 'Span' and dict(node['c'][0][2]).get('data-ff-preview') in slots:
                return {'slot': dict(node['c'][0][2])['data-ff-preview']}
            return {k: blank(v) for k, v in node.items()}
        return node

    return result, {'shape': digest(blank(result)), 'slots': slots, 'origins': origins}


def fragments(ast, changes, pandoc):
    if not changes:
        return []
    # Pandoc already parsed these tokens. Ordinary text needs only HTML
    # escaping. Keep the writer for any style, link or line break.
    if all(token['t'] in ('Str', 'Space') for run in changes.values() for token in run):
        return [{'id': key, 'html': escape(''.join(t.get('c',' ') for t in run), quote=False)}
                for key, run in changes.items()]
    blocks = []
    for index, (key, inlines) in enumerate(changes.items()):
        blocks.extend([{'t': 'RawBlock', 'c': ['html', f'<!--ff-preview:{index}-->']},
                       {'t': 'Plain', 'c': inlines}])
    rendered = core.run([*pandoc, '-f', 'json', '-t', 'html5', '--wrap=none'],
                        text=json.dumps(dict(ast, meta={}, blocks=blocks)))
    parts = re.split(r'<!--ff-preview:\d+-->\n?', rendered)[1:]
    if len(parts) != len(changes):
        raise core.Error('Preview fragment count mismatch')
    return [{'id': key, 'html': html.strip()} for key, html in zip(changes, parts)]


def fingerprint(settings, output, theme):
    files = {str(p.relative_to(output)): hashlib.sha256(p.read_bytes()).hexdigest()
             for p in (output / 'theme').rglob('*') if p.is_file()}
    # Immutable per plugin process, but also safe across a local renderer update.
    for root in (Path(__file__).parent / 'runtime', Path(__file__).parent / 'diagram_runtime', Path(__file__).parent):
        for p in root.glob('*'):
            if p.is_file() and p.suffix in ('.py', '.css', '.js', '.mjs', '.json', '.html', '.gz'):
                files[str(p)] = hashlib.sha256(p.read_bytes()).hexdigest()
    executable = shutil.which(str(settings['quarto']))
    version = [(str(p), p.stat().st_size, p.stat().st_mtime_ns)
               for p in map(Path, [executable, *settings['_preview_pandoc'][:1]]) if p.is_file()] if executable else []
    return digest([files, settings['theme'], theme, str(settings['source']), str(settings['source_root']),
                   settings.get('audience'), version])


def page_checksum(path):
    if path.is_symlink() or not path.is_file() or not path.stat().st_size:
        return None
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        while chunk := stream.read(1024 * 1024):
            digest.update(chunk)
    return digest.hexdigest()


class _PlainSlots(HTMLParser):
    """Locate plain spans in a verified Quarto page without serializing the rest."""
    def __init__(self, html, wanted):
        super().__init__()
        self.wanted = wanted
        self.offsets = [0] + [match.end() for match in re.finditer('\n', html)]
        self.pending = None
        self.ranges = {}
        self.feed(html)
        self.close()

    def absolute_position(self):
        line, column = self.getpos()
        return self.offsets[line - 1] + column

    def handle_starttag(self, tag, attrs):
        key = dict(attrs).get('data-ff-preview')
        if self.pending or key in self.ranges:
            raise ValueError('Nested or repeated preview region')
        if tag == 'span' and key in self.wanted:
            self.pending = (key, self.absolute_position() + len(self.get_starttag_text()))

    def handle_endtag(self, tag):
        if self.pending:
            if tag != 'span':
                raise ValueError('Ambiguous preview region')
            key, start = self.pending
            self.ranges[key] = (start, self.absolute_position())
            self.pending = None


def replay_plain(seed, page, snapshot, output):
    """Rebuild a recent preview after a chain of text patches, never an export."""
    try:
        manifest, cached = Path(seed) / 'preview.json', Path(seed) / page
        if manifest.is_symlink() or cached.is_symlink() or cached.stat().st_size > 20 * 1024 * 1024:
            return False
        first = core.read_json(manifest)
        if (not isinstance(first.get('slots'),dict)
                or any(first[k] != snapshot[k] for k in ('shape','signature','format','origins'))
                or first['slots'].keys() != snapshot['slots'].keys()):
            return False
        changed = {k:run for k, run in snapshot['slots'].items() if first['slots'][k] != run}
        if len(changed) > 128 or any(token['t'] not in ('Str','Space') for k in changed
                                    for token in first['slots'][k] + changed[k]):
            return False
        data = cached.read_bytes()
        if hashlib.sha256(data).hexdigest() != first.get('page_sha256'):
            return False
        html = data.decode('utf-8')
        ranges = _PlainSlots(html, changed).ranges if changed else {}
        if ranges.keys() != changed.keys():
            return False
        chunks, cursor = [], 0
        for key, (start, stop) in ranges.items():
            if '<' in html[start:stop]:
                return False
            chunks.extend((html[cursor:start], escape(''.join(t.get('c',' ') for t in changed[key]),quote=False)))
            cursor = stop
        chunks.append(html[cursor:])
        (output / page).write_bytes(''.join(chunks).encode('utf-8'))
        return True
    except (ValueError, KeyError, TypeError, OSError, core.Error):
        (output / page).unlink(missing_ok=True)
        return False


def render(settings, output, text, format='document', base=None, *, reopen=False, replay_base=None):
    if format not in ('document', 'slides'):
        raise core.Error('Unknown preview format')
    output = Path(output)
    output.mkdir(parents=True, exist_ok=False)
    settings = dict(settings, handout=False, _preview_pandoc=pandoc_command(settings['quarto']))
    theme = core.install_theme(settings, output)
    previous = {}
    if base:
        manifest = Path(base) / 'preview.json'
        try:
            if not manifest.is_symlink() and manifest.is_file():
                previous = core.read_json(manifest)
        except (OSError, ValueError, core.Error):
            pass  # Temporary preview data is disposable, unlike the draft.
    signature = fingerprint(settings, output, theme)
    cache = output / 'chart-cache'
    if previous.get('signature') == signature and (Path(base) / 'chart-cache').is_dir():
        shutil.copytree(Path(base) / 'chart-cache', cache)
    # Working material stays visible here; only delivered artifacts apply the cutoff.
    audience = settings.get('audience')
    ast = core.normalize(settings, output, source_text=text, editable_source=bool(audience), for_export=bool(audience))
    colours = core.read_json(core.inside(output / 'theme', theme['charts'])) if 'charts' in theme else {}
    display = core.canvas_components(core.evidence_components(core.chart_components(
        core.prepare_diagrams(ast, output, theme, colours, cache), output, colours, cache=cache)), output)
    if not audience and settings['source'].suffix.lower() != '.org':
        locate_inlines(display, text)
    target = slides(display, text) if format == 'slides' else document(display)
    # A title patch is safe only while its anchor/attributes stay identical.
    # Auto-generated anchors, heading order and document TOCs still rebuild.
    annotated, snapshot = annotate(target, heading_slots=format == 'slides')
    snapshot.update(signature=signature, format=format, source=digest(text))
    page = 'slides.html' if format == 'slides' else 'index.html'
    # The client has no patch base after reopening. Reuse full HTML only
    # after normalizing assets and comparing the complete prepared snapshot.
    reused = False
    checksum = previous.pop('page_sha256', None)
    if reopen and replay_base and not checksum and previous == snapshot:
        reused = replay_plain(replay_base, page, snapshot, output)
        if reused:
            checksum = page_checksum(output / page)
    elif reopen and base and checksum and previous == snapshot:
        cached = Path(base) / page
        try:
            if not cached.is_symlink() and cached.is_file() and cached.stat().st_size <= 20 * 1024 * 1024:
                shutil.copyfile(cached, output / page)
                reused = page_checksum(output / page) == checksum
        except OSError:
            pass
        finally:
            if not reused:
                (output / page).unlink(missing_ok=True)
    can_patch = (previous.get('signature') == signature and previous.get('format') == format
                 and previous.get('shape') == snapshot['shape'] and isinstance(previous.get('slots'), dict))
    if reused:
        kind = 'full'
    elif can_patch and not reopen:
        origins, old = snapshot['origins'], previous.get('origins', {})
        changed = {key: value for key, value in snapshot['slots'].items()
                   if previous['slots'].get(key) != value or origins.get(key) != old.get(key)}
        payload = {'changes': fragments(target, changed, settings['_preview_pandoc'])}
        for change in payload['changes']:
            key = change['id']
            if origins.get(key) != old.get(key):
                change['origin'] = origins.get(key)
        core.write_json(output / 'patch.json', payload)
        kind = 'patch'
        print(f'Updating {len(changed)} text regions in {format}', flush=True)
    else:
        # Source downloads and generated inputs exist only for a full preview.
        # Source text is never written to the user's file.
        source_name = 'source.org' if settings['source'].suffix.lower() == '.org' else 'source.md'
        if not audience:
            (output / source_name).write_text(text, encoding='utf-8')
        if source_name != 'source.md':
            (output / 'source.md').write_text('', encoding='utf-8')
        core.render(settings, output, source_text=text, formats=(format,),
                    _prepared=(theme, ast, display),
                    _transform=lambda value, fmt: annotated if fmt == format else value)
        kind = 'full'
    if kind == 'full':
        snapshot['page_sha256'] = checksum if reused else page_checksum(output / page)
    core.write_json(output / 'preview.json', snapshot)
    return {'theme': settings['theme'], 'themeInfo': settings.get('_resolved_theme'), 'kind': kind, 'format': format,
            **({'audience':audience} if audience else {}),
            'reused': reused, 'changed': len(payload['changes']) if kind == 'patch' else None}
