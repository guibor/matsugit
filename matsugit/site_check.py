"""Verify the generated Pages files, independently of deployment status.

Also copied into native Pages projects. Checks only local output, never a URL.
"""
import hashlib
from html.parser import HTMLParser
import json
from pathlib import Path
import re


class _Page(HTMLParser):
    def __init__(self):
        super().__init__()
        self.main = self.complete = False
        self.containers = []
        self.slides = 0

    def handle_starttag(self, tag, attrs):
        if tag == 'main':
            self.main = True
        if tag == 'div':
            self.containers.append((dict(attrs).get('class') or '').split())
        if tag == 'section' and len(self.containers) >= 2:
            if 'slides' in self.containers[-1] and 'reveal' in self.containers[-2]:
                self.slides += 1

    def handle_endtag(self, tag):
        if tag == 'div' and self.containers:
            self.containers.pop()
        if tag == 'html':
            self.complete = True


def check_output(path, kind):
    if path.is_symlink() or not path.is_file():
        raise ValueError(f'Missing {kind} output: {path}')
    parser, digest = _Page(), hashlib.sha256()
    with path.open(encoding='utf-8', newline='') as stream:
        while chunk := stream.read(256 * 1024):
            digest.update(chunk.encode('utf-8'))
            parser.feed(chunk)
    parser.close()
    if not parser.complete or not (parser.slides if kind == 'slides' else parser.main):
        raise ValueError(f'Incomplete or wrong {kind} output: {path}')
    return digest.hexdigest()


def output_stamp(revision, source_key, kind):
    """Opaque tag for a reader who knows the exact source, revision and format."""
    value = hashlib.sha256(f'{revision}:{source_key}:{kind}'.encode()).hexdigest()
    return f'<meta name="matsugit-output" content="{value}">'.encode()


def stamp_file(path, revision, source_key, kind):
    # Quarto may embed megabytes of CSS. Put the marker before it, copying
    # the rest as bytes, without materializing a large standalone deck.
    import os
    import shutil
    import tempfile
    if not re.fullmatch(r'(?:[a-f0-9]{40}|[a-f0-9]{64})', revision or ''):
        return
    stamp = output_stamp(revision, source_key, kind)
    if path.is_symlink() or not path.is_file():
        raise ValueError(f'Missing or linked output: {path}')
    temp = None
    try:
        with path.open('rb') as src:
            prefix = src.read(8192)
            head = re.search(rb'<head(?:\s[^<>]*)?>', prefix, re.I)
            if not head:
                return
            if prefix[head.end():].startswith(b'\n' + stamp):
                return
            if b'<meta name="matsugit-output"' in prefix:
                raise ValueError('The output already carries a different build identity')
            with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as dest:
                temp = Path(dest.name)
                dest.write(prefix[:head.end()] + b'\n' + stamp + prefix[head.end():])
                shutil.copyfileobj(src, dest)
        shutil.copymode(path, temp)
        os.replace(temp, path)
    finally:
        if temp is not None:
            temp.unlink(missing_ok=True)


def check_build(source, folder, handout, revision):
    expected = {'document': 'index.html', 'slides': 'slides.html'}
    if handout:
        expected['handout'] = 'handout.html'
    source_key = None
    if re.fullmatch(r'(?:[a-f0-9]{40}|[a-f0-9]{64})', revision or ''):
        source_key = hashlib.sha256(source.relative_to(Path.cwd().resolve()).as_posix().encode()).hexdigest()
        for kind, name in expected.items():
            stamp_file(folder / name, revision, source_key, kind)
    files = {kind: check_output(folder / name, kind) for kind, name in expected.items()}
    print(f'Checked {folder.name}: {", ".join(expected.values())}', flush=True)
    if not source_key:
        return
    # Keep proof in the job artifacts, outside the public site. No source text,
    # names, URLs or working paths are needed by the workspace.
    reports = Path('.matsugit-ci/reports')
    reports.mkdir(exist_ok=True)
    if reports.is_symlink():
        raise ValueError('The build report folder cannot be a link')
    with (reports / (source_key + '.json')).open('x', encoding='utf-8') as stream:
        json.dump(dict(version=1, revision=revision, source_key=source_key, outputs=files), stream)
