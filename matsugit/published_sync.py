"""Review a colleague's edits to the published copy of a local note.

Only a private publication receipt and a registered target grant a binding.
Never look up an upstream from a personal notes checkout, nor touch its index.
"""
import difflib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
from uuid import uuid4

from .core import Error
from .git_exchange import LIMIT, checked_write, digest, entry, safe_file, source_text
from .git_sync import fingerprint, git
from .publication import saved, receipt_path, store
from .targets import resolve


def recover_binding(source, receipt):
    """Recognize old copy receipts by their committed ownership record, offline."""
    from .source_ci import identity
    from .targets import settings
    revision = receipt.get('revision')
    if (not source.is_file() or not receipt.get('source_path') or
            not re.fullmatch('[a-f0-9]{40,64}', revision or '')):
        return None
    path = Path(receipt['source_path'])
    if path.suffix != ('.org' if source.suffix.lower() == '.org' else '.md'):
        return None
    try:
        values = settings()
    except (OSError, ValueError, Error):
        return None
    matches = []
    for name in ([receipt['target']] if receipt.get('target') else values.get('publish_targets', {})):
        try:
            target = resolve(name, values)
            repo = Path(target['repo'])
            kind = target.get('ci_layout', 'native')
            remote = target.get('remote', 'origin')
            if (source.is_relative_to(repo) or target.get('build') != 'ci'
                    or kind != receipt.get('ci_layout') or target.get('branch', 'main') != receipt.get('branch')
                    or remote.startswith('-') or not (repo / '.git').exists()
                    or identity(repo, remote)[2] != receipt.get('project_url')
                    or (target.get('expected_remote') and git(repo, 'remote', 'get-url', remote) != target['expected_remote'])):
                continue
            safe_file(repo, str(path))
            directory = Path(target.get('source_dir', 'topics/matsugit') if kind == 'topics'
                             else target.get('site_dir', receipt.get('site_dir') or 'matsugit-site'))
            flat = kind == 'topics' and path.parent == directory
            if not flat and path.parent.parent != directory:
                continue
            marker = (Path('matsugit-publications') / directory / (path.name + '.json')
                      if flat else path.parent / 'matsugit-source.json')
            owner = json.loads(source_text(repo, entry(repo, revision, str(marker))))
            item = entry(repo, revision, str(path))
            if not item or not isinstance(owner, dict):
                continue
            if flat:
                expected, slug = owner['digest'], owner['slug']
            else:
                if owner['source_file'] != path.name or owner['ci_layout'] != kind:
                    continue
                expected, slug = owner['files'][path.name], path.parent.name
            if (isinstance(slug, str) and Path(slug).name == slug and not slug.startswith('.')
                    and slug and digest(source_text(repo, item).encode()) == expected):
                matches.append((name, slug))
        except (OSError, ValueError, KeyError, TypeError, Error):
            continue
    if len(matches) != 1:
        return None
    name, slug = matches[0]
    return dict(receipt, snapshot=True, target=name, slug=slug,
                document_id=receipt.get('document_id') or uuid4().hex)


def binding(source):
    receipt = saved(source)
    if not receipt.get('snapshot'):
        return None
    if not receipt.get('target'):
        raise Error('This copy was published by checkout path. Connect it as a named target before receiving changes.')
    target = resolve(receipt['target'])
    repo = Path(target['repo'])
    branch, remote = target.get('branch', 'main'), target.get('remote', 'origin')
    if (remote.startswith('-') or branch.startswith('-') or target.get('build') != 'ci'
            or receipt.get('ci_layout') != target.get('ci_layout', 'native')
            or branch != receipt.get('branch') or git(repo, 'branch', '--show-current') != branch):
        raise Error('Your shared project settings changed. Check the target and branch before syncing.')
    from .source_ci import identity
    if (identity(repo, remote)[2] != receipt['project_url'] or
            (target.get('expected_remote') and git(repo, 'remote', 'get-url', remote) != target['expected_remote'])):
        raise Error('The shared project address changed. Nothing was fetched or replaced.')
    relative = receipt['source_path']
    dest = safe_file(repo, relative)
    directory = (target.get('source_dir', 'topics/matsugit') if receipt['ci_layout'] == 'topics'
                 else target.get('site_dir', receipt.get('site_dir') or 'matsugit-site'))
    if (dest.parent not in (repo / directory, repo / directory / receipt['slug'])
            or dest == source or dest.suffix.lower() not in ('.md', '.org')):
        raise Error('Unexpected shared file location. Check the publishing target first.')
    return receipt, repo, remote, branch, relative


def review(source, *, check_only=False):
    source = Path(source).expanduser().resolve(strict=True)
    found = binding(source)
    if not found:
        return None
    receipt, repo, remote, branch, relative = found
    previous = receipt.get('reviewed_copy', {}).get('revision', receipt['revision'])
    if not re.fullmatch('[a-f0-9]{40,64}', previous):
        raise Error('Invalid previous Git revision')
    # Use a remote-tracking ref, leaving FETCH_HEAD, the index and worktree alone.
    ref = f'refs/remotes/{remote}/{branch}'
    git(repo, 'check-ref-format', ref)
    git(repo, '-c', 'core.hooksPath=' + os.devnull, '-c', 'protocol.allow=never',
        '-c', 'protocol.https.allow=always', '-c', 'protocol.ssh.allow=always',
        '-c', 'protocol.file.allow=always', 'fetch', '--no-write-fetch-head',
        '--no-auto-maintenance', '--no-tags', '--no-recurse-submodules',
        remote, f'refs/heads/{branch}:{ref}')
    upstream = git(repo, 'rev-parse', ref)
    if git(repo, 'merge-base', previous, upstream) != previous:
        raise Error('The project history changed. No automatic replacement is safe.')
    old, new = entry(repo, previous, relative), entry(repo, upstream, relative)
    if not old or not new:
        raise Error('The shared file was moved or deleted. Your original is unchanged.')
    changed = old != new
    if check_only:
        return changed
    result = dict(snapshot=True, target=receipt['target'], relative=relative, branch=branch,
                  project=receipt['project_url'], id=receipt['document_id'], upstream=upstream,
                  previous=previous, status='updates-available' if changed else 'up-to-date')
    if not changed:
        return result
    if source.stat().st_size > LIMIT:
        raise Error('Review supports source files up to 2 MiB')
    base, incoming = source_text(repo, old), source_text(repo, new)
    local = source.read_bytes().decode('utf-8')
    if any('\x00' in value for value in (base, local, incoming)):
        raise Error('Cannot compare binary content as a document')
    # The shared version may have different links, tables or metadata from
    # Pandoc. Treat every difference as a local edit, even on a clean file.
    newline = '\r\n' if '\r\n' in local and '\n' not in local.replace('\r\n', '') else '\n'
    normalize = lambda text: text.replace('\r\n', '\n').replace('\n', newline)
    result.update(base=normalize(base), local=local, incoming=normalize(incoming),
                  digest=digest(incoming.encode()), head=git(repo, 'rev-parse', 'HEAD'))
    result['fingerprint'] = fingerprint(result)
    return result


def diff(plan):
    return ''.join(difflib.unified_diff(plan['base'].splitlines(True), plan['incoming'].splitlines(True),
                                        'Last shared', 'Incoming'))


def passages(plan):
    """Return the Git merge as text and explicit choices for native editors."""
    markers = ('<' * 32 + ' local', '|' * 32 + ' base', '=' * 32, '>' * 32 + ' shared')
    if any(marker in plan[key] for marker in markers for key in ('local', 'base', 'incoming')):
        raise Error('Ambiguous merge markers in the source. Review in Share instead.')
    with tempfile.TemporaryDirectory(prefix='matsugit-merge-') as tmp:
        files = [Path(tmp) / k for k in ('local', 'base', 'incoming')]
        for path in files:
            path.write_bytes(plan[path.name].encode())
        merged = subprocess.run(['git', 'merge-file', '-p', '--diff3', '--marker-size=32',
                                 '-L', 'local', '-L', 'base', '-L', 'shared', *files],
                                cwd=tmp, capture_output=True, timeout=20)
    text = merged.stdout.decode('utf-8')
    if not merged.returncode:
        return [dict(text=text)]
    if not 0 < merged.returncode <= 127:
        raise Error('Cannot compare these versions. Review in Share instead.')
    groups, segment, field = [], {}, 0
    names = ['text', 'local', 'base', 'incoming']
    for line in text.splitlines(keepends=True):
        value = line.rstrip('\r\n')
        if value == markers[field]:
            if field == 0:
                if segment:
                    groups.append(segment)
                segment = dict(local='', base='', incoming='')
            if field == 3:
                groups.append(segment)
                segment = {}
            field = (field + 1) % 4
        elif value in markers:
            raise Error('Incomplete comparison. Review in Share instead.')
        else:
            name = names[field]
            segment[name] = segment.get(name, '') + line
    if segment:
        groups.append(segment)
    if field or min(127, sum('local' in part for part in groups)) != merged.returncode:
        raise Error('Incomplete comparison. Review in Share instead.')
    return groups


def combine(plan):
    """Non-interactive pull only for independent edits. Never emit conflict markers into source."""
    segments = passages(plan)
    if any('local' in part for part in segments):
        raise Error('Both versions changed the same passage. Choose what to keep in Share. Nothing was written.')
    return ''.join(part['text'] for part in segments)


def apply(source, *, expected, text=None):
    source = Path(source).expanduser().resolve(strict=True)
    data = review(source)
    if not expected or not data or data.get('fingerprint') != expected:
        raise Error('Your original or the shared version changed while reviewing. Check again.')
    if text is None:
        text = combine(data)
    if len(text.encode()) > LIMIT or '\x00' in text:
        raise Error('Review needs an ordinary text document up to 2 MiB')
    from .publish import fast_forward, preflight
    receipt, repo, remote, branch, relative = binding(source)
    scope = relative
    if Path(relative).parent.name == receipt['slug'] or receipt['ci_layout'] == 'native':
        scope = str(Path(relative).parent)
        paths = git(repo, '--literal-pathspecs', 'diff', '--no-ext-diff', '--no-renames', '--name-only',
                    '-z', data['previous'], data['upstream'], '--', scope).split('\0')
        if any(p and p not in (relative, scope + '/matsugit-source.json') for p in paths):
            raise Error('The shared attachments or theme also changed. Reconcile those files before updating the page.')
    cfg = dict(repo=repo, branch=branch, source=source)
    if preflight(cfg, [scope]) != data['head'] or git(repo, 'merge-base', data['head'], data['upstream']) != data['head']:
        raise Error('The publishing checkout changed or diverged. Nothing was replaced.')
    fast_forward(repo, data['upstream'], scope, reviewed=True)
    if (preflight(cfg, [scope]) != data['upstream']
            or digest(safe_file(repo, relative).read_bytes()) != data['digest']):
        raise Error('The shared file changed. Your local original is unchanged; review again.')
    before, after = data['local'].encode(), text.encode()
    if before != after:
        # One private fallback for CLI users as well as the workspace's own history.
        path = receipt_path(source).with_suffix('.before-sync')
        fd, temp = tempfile.mkstemp(dir=path.parent)
        try:
            with os.fdopen(fd, 'wb') as out:
                out.write(before)
            os.replace(temp, path)
        finally:
            Path(temp).unlink(missing_ok=True)
    if saved(source) != receipt:
        raise Error('Another share finished during review. Check again.')
    checked_write(source, before, after)
    receipt['reviewed_copy'] = dict(revision=data['upstream'], digest=data['digest'])
    store(source, receipt)
    return dict(snapshot=True, status='updated', etag=digest(after), relative=relative, upstream=data['upstream'])
