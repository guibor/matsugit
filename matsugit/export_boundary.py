"""Export projection only. Authored source and Git history remain untouched."""

from html.parser import HTMLParser
from pathlib import Path
import html
import json
import os
import re
import subprocess

MARKER = '<!-- matsugit:export-end -->'


def revision_header(repo, source, parse):
    """CI only: never publish prior content, author details or removed titles.

    The last source change is not necessarily the last successful deployment.
    CI may identify a known deployment by its full commit ID. Never treat a
    branch name, a previous push, or an unavailable revision as a deployment.
    """
    root, path = Path(repo).resolve(), Path(source).resolve()
    if not path.is_relative_to(root) or not (root / '.git').exists():
        return ''

    def git(*args):
        return subprocess.run(['git', '-C', str(root), '--literal-pathspecs', *args],
                              capture_output=True, check=True, timeout=5).stdout

    def sections(text):
        result, repeated = {}, set()
        current = None
        for block in exported(parse(text))['blocks']:
            if block.get('t') == 'Header' and block['c'][0] <= 2:
                name = block['c'][1][0]
                current = None
                if name and len(name) <= 240 and block['c'][0] == 2:
                    if name in result:
                        repeated.add(name)
                    result[name] = current = []
            if current is not None:
                current.append(block)
        return {k:v for k,v in result.items() if k not in repeated}

    try:
        rel = path.relative_to(root).as_posix()
        published = os.environ.get('MATSUGIT_PREVIOUS_DEPLOYED_REVISION', '')
        if published:
            if not re.fullmatch(r'(?:[0-9a-f]{40}|[0-9a-f]{64})', published):
                return ''
            git('merge-base', '--is-ancestor', published, 'HEAD')
            versions = ['HEAD', published]
        else:
            versions = git('log', '-2', '--format=%H', '--', rel).decode('ascii').splitlines()
            if len(versions) != 2 or not all(re.fullmatch('[0-9a-f]{40,64}', v) for v in versions):
                return ''
        blobs = [v + ':' + rel for v in versions]
        if any(int(git('cat-file', '-s', b)) > 2 * 1024 * 1024 for b in blobs):
            return ''
        current = git('cat-file', 'blob', blobs[0])
        if path.stat().st_size != len(current) or path.read_bytes() != current:
            return ''
        before = sections(git('cat-file', 'blob', blobs[1]).decode('utf-8'))
        after = sections(current.decode('utf-8'))
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError):
        return ''
    changes = {k:('updated' if k in before else 'added') for k,v in after.items() if before.get(k) != v}
    if not changes or len(changes)>500:
        return ''
    origin = ' data-since="publication"' if published else ''
    return '<meta name="matsugit-changes"' + origin + ' content="' + html.escape(json.dumps(changes),quote=True) + '">\n'


def boundary_index(ast):
    for index, block in enumerate(ast.get('blocks', [])):
        if (block.get('t') == 'RawBlock' and block.get('c', [None])[0] == 'html'
                and block['c'][1].strip() == MARKER):
            return index
    return None


def exported(ast):
    """Only a standalone top-level comment is a boundary, never a code example."""
    index = boundary_index(ast)
    return ast if index is None else dict(ast, blocks=ast['blocks'][:index])


def audience_name(value):
    if not isinstance(value,str) or not re.fullmatch('[a-z][a-z0-9-]{0,39}',value):
        raise ValueError('Use a view name starting with a letter, with lowercase letters, digits and hyphens only.')
    return value


def audience_view(ast, name):
    """Project explicit H2 groups before resolving assets, never by their positions.

    The reader disables implicit heading IDs for this operation. Renaming or
    deleting an ID must never silently select a different, similarly named group.
    """
    name=audience_name(name)
    views=ast.get('meta',{}).get('matsugit-views',{})
    spec=views['c'].get(name,{}) if views.get('t')=='MetaMap' else {}
    if spec.get('t')!='MetaList' or not 1<=len(spec['c'])<=200:
        raise ValueError(f'View "{name}" needs a list of 1 to 200 section IDs in matsugit-views.')
    wanted={}
    for item in spec['c']:
        tokens=item.get('c') if item.get('t')=='MetaInlines' else []
        value=tokens[0]['c'] if len(tokens)==1 and tokens[0]['t']=='Str' else ''
        match=re.fullmatch(r'([A-Za-z][A-Za-z0-9_.-]{0,95})(/brief|/compact)?',value)
        if not match or match[1] in wanted:
            raise ValueError(f'View "{name}" needs unique section IDs, optionally followed by /brief or /compact.')
        wanted[match[1]]=match[2]

    sections={}
    current=None
    for block in exported(ast)['blocks']:
        if block.get('t')=='Header' and block['c'][0]<=2:
            key=block['c'][1][0]
            current=None
            if block['c'][0]==2 and key in wanted:
                if key in sections:
                    raise ValueError(f'Two headings have the ID #{key}. Give them unique IDs.')
                sections[key]=current=[]
        if current is not None:
            current.append(block)

    blocks=[]
    for key,treatment in wanted.items():
        section=sections.get(key)
        if not section:
            raise ValueError(f'View "{name}" cannot find a level-two heading with explicit ID #{key} before the export boundary.')
        if treatment=='/compact':
            first=section[0]
            level,(anchor,classes,pairs),title=first['c']
            if 'tight' not in classes:
                section[0]=dict(first,c=[level,[anchor,[*classes,'tight'],pairs],title])
        if treatment!='/brief':
            blocks.extend(section)
            continue
        body=section[1:]
        summary=body[:1] if body and body[0]['t']=='Header' and body[0]['c'][0]==3 else []
        for block in body:
            if block['t']=='HorizontalRule':
                break
            if block['t']=='Div' and 'takeaway' in block['c'][0][1]:
                summary.append(block)
                break
        if not summary:
            raise ValueError(f'#{key} has no opening claim or takeaway. Choose Full instead of Brief.')
        blocks.extend([section[0],*summary])

    def omit(node):
        if not isinstance(node,dict):
            return False
        if node.get('t')=='Div':
            return bool(set(node['c'][0][1]) & {'agent-comment','notes','source','speaker-notes'})
        return (node.get('t') in ('RawBlock','RawInline') and node['c'][0]=='html'
                and node['c'][1].strip().startswith('<!--'))

    anchors = set()

    def collect(node):
        if isinstance(node, list):
            for child in node:
                collect(child)
        elif isinstance(node, dict) and not omit(node):
            kind, content = node.get('t'), node.get('c')
            if kind == 'Header':
                anchors.add(content[1][0])
            elif kind in ('Div', 'Span', 'Figure', 'Image', 'Link', 'Table', 'CodeBlock', 'Code'):
                anchors.add(content[0][0])
            collect(content)

    collect(blocks)
    anchors.discard('')

    def visible(node):
        if isinstance(node,list):
            return [visible(n) for n in node if not omit(n)]
        if not isinstance(node,dict):
            return node
        if node.get('t')=='Link' and node['c'][-1][0].startswith('#') and node['c'][-1][0][1:] not in anchors:
            return {'t':'Span','c':[['',[],[]],visible(node['c'][1])]}
        return {key:visible(value) for key,value in node.items()}

    meta={k:v for k,v in ast['meta'].items() if k not in ('matsugit-views','publish-sources','include-notes')}
    return dict(ast,meta=visible(meta),blocks=visible(blocks))


def references(ast):
    """Asset/link inventory for CI: parsed nodes, never searches inside examples."""
    urls = set()

    class Resources(HTMLParser):
        def handle_starttag(self, tag, attrs):
            urls.update(value for key, value in attrs if key in ('src', 'href', 'poster') and value)
        handle_startendtag = handle_starttag

    def visit(node):
        if isinstance(node, list):
            for child in node:
                visit(child)
        elif isinstance(node, dict):
            kind = node.get('t')
            if kind in ('Image', 'Link'):
                urls.add(node['c'][-1][0])
            elif kind in ('RawBlock', 'RawInline') and node['c'][0] == 'html':
                Resources().feed(node['c'][1])
            elif kind == 'Div' and 'canvas' in node['c'][0][1]:
                value = dict(node['c'][0][2]).get('src')
                if value:
                    urls.add(value)
            for value in node.values():
                visit(value)
    visit(ast)
    return urls
