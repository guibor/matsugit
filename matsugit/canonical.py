"""Scoped CI publication of a single canonical source, not a regenerated copy."""
import hashlib
from pathlib import Path
import tempfile

from .core import Error, git, inside, install_theme, read_json, write_json
from . import adopt
from .git_sync import fingerprint


def selected(settings):
    return settings.get('move_source') or settings['source'].is_relative_to(settings['repo'])


def preflight(settings, paths, *, relocating=False):
    repo = settings['repo']
    if Path(git(repo, 'rev-parse', '--show-toplevel')).resolve() != repo:
        raise Error('Choose the target checkout root')
    if git(repo, 'branch', '--show-current') != settings['branch']:
        raise Error(f"Switch the target to {settings['branch']} first")
    gitdir = Path(git(repo, 'rev-parse', '--absolute-git-dir'))
    if any((gitdir / name).exists() for name in ('MERGE_HEAD','CHERRY_PICK_HEAD','REVERT_HEAD','rebase-merge','rebase-apply','sequencer')):
        raise Error('Finish the in-progress Git operation before publishing')
    staged = git(repo, '--literal-pathspecs', 'diff', '--cached', '--name-only', '--', *paths)
    if staged and relocating:
        raise Error('Staged changes at the new document destination: ' + staged)
    if staged and git(repo, '--literal-pathspecs', 'diff', '--name-only', '--', *paths):
        raise Error('The document has both staged and unstaged edits. Review its staged version before publishing.')
    # Unstaged and untracked work can coexist with a scoped publication. Git
    # rejects a fast-forward that would overwrite it, and publish() stages and
    # commits only the reviewed paths.
    return git(repo, 'rev-parse', 'HEAD')


def plan(settings):
    from .source_ci import check_destination, layout, MANIFEST
    from .publish import identity
    repo, source = settings['repo'], settings['source']
    kind, directory = layout(settings)
    relocation = None
    existing_bundle = False
    if source.is_relative_to(repo):
        destination = source
        if kind == 'topics':
            if source.relative_to(repo).parts[0] not in ('topics', 'guides', 'presentations', 'exports'):
                raise Error('Source is in this checkout but outside its CI document directories. Move it into topics/ explicitly first')
        else:
            marker = source.parent / MANIFEST
            if not marker.is_file() or marker.is_symlink() or read_json(marker).get('source_file') != source.name:
                raise Error('Native CI requires an existing source manifest for in-place publication')
            if source.parent.parent != inside(repo, settings['site_dir']):
                raise Error('Native CI source must be in its configured site directory')
    else:
        if not settings.get('move_source'):
            raise Error('Choose move-and-link explicitly')
        folder = inside(repo, str(Path(directory) / settings['slug']))
        record = repo / 'matsugit-publications' / directory / (source.stem + ('.org' if source.suffix.lower() == '.org' else '.md') + '.json')
        marker = folder / MANIFEST
        existing_bundle = marker.is_file()
        existing_flat = kind == 'topics' and record.is_file()
        for metadata in [path for path, exists in ((marker, existing_bundle), (record, existing_flat)) if exists]:
            rel = metadata.relative_to(repo).as_posix()
            if (metadata.resolve() != metadata or not git(repo, '--literal-pathspecs', 'ls-tree', 'HEAD', '--', rel)
                    or git(repo, '--literal-pathspecs', 'status', '--porcelain', '--', rel)):
                raise Error(f'Publication metadata changed at {metadata}. Review it before moving.')
        if existing_flat and (record.resolve() != record or read_json(record).get('slug') != settings['slug']):
            raise Error('The existing publication record does not match this page. Nothing moved or copied.')
        flat_path = folder.parent / source.name
        occupied_flat = kind == 'topics' and (flat_path.exists() or flat_path.is_symlink() or existing_flat)
        if folder.exists() and occupied_flat:
            raise Error('Two existing destinations claim this page. Compare them before moving; neither was changed.')
        if existing_bundle:
            check_destination(folder, source)
            name = read_json(marker).get('source_file')
            if name not in (source.name, 'source' + source.suffix.lower()):
                raise Error('Existing bundle names a different source. Nothing moved or copied.')
            destination = folder / name
        elif folder.exists() and (kind != 'topics' or not (folder / source.name).is_file()):
            raise Error('Move-and-link requires a new destination folder; reconcile an existing published copy explicitly')
        elif kind == 'topics':
            folder = folder if folder.exists() or (not occupied_flat and len(adopt.inventory(source)) > 1) else folder.parent
            destination = folder / source.name
            if existing_flat and not destination.is_file():
                raise Error('The previously published file is missing. Reconcile it before moving.')
            if source.suffix.lower() not in ('.md', '.org'):
                raise Error('Topics CI renders .md and .org; rename the source before moving it')
            if destination.with_suffix('.md' if source.suffix.lower() == '.org' else '.org').exists():
                raise Error('Another document already owns this Pages URL')
        else:
            destination = folder / ('source.org' if source.suffix.lower() == '.org' else 'source.md')
        relocation = adopt.plan(source, repo, str(destination.relative_to(repo)))
        if existing_bundle and not all(move.get('reuse') for move in relocation['moves']):
            raise Error('The published bundle uses different source or asset paths. Compare it with the original before moving; nothing moved or copied.')
    inventory = adopt.inventory(source, root=repo if source.is_relative_to(repo) and kind == 'topics' else None)
    if not relocation:
        for asset in inventory:
            if asset != source and not git(repo, '--literal-pathspecs', 'ls-tree', 'HEAD', '--', str(asset.relative_to(repo))):
                raise Error(f'Referenced asset is not committed: {asset.name}. Commit it separately before publishing the document.')
        inventory = [source]
    files = {str(path if not relocation else destination if path == source else destination.parent / path.relative_to(source.parent)): adopt.digest(path)
             for path in inventory}
    install_inputs = kind == 'native' and bool(relocation) and not existing_bundle
    if install_inputs:
        if any(Path(p).relative_to(destination.parent).parts[0] in ('theme', MANIFEST) for p in files):
            raise Error('Attachment collides with CI theme or manifest files')
        # Theme contents are part of the reviewed plan, not hidden mutable inputs.
        with tempfile.TemporaryDirectory(prefix='matsugit-theme-plan-') as temp:
            install_theme(settings, Path(temp))
            for p in Path(temp).rglob('*'):
                if p.is_file():
                    files[str(destination.parent / p.relative_to(temp))] = adopt.digest(p)
    paths = [str(Path(path).relative_to(repo)) for path in files]
    if install_inputs:
        paths.append(str((destination.parent / MANIFEST).relative_to(repo)))
    revision = preflight(settings, paths, relocating=bool(relocation))
    host, _, base = identity(repo, settings['remote'])
    remote = git(repo, 'remote', 'get-url', settings['remote'])
    if settings.get('expected_remote') and remote != settings['expected_remote']:
        raise Error('Remote changed; review expected_remote')
    data = dict(build='ci', canonical=True, move_source=bool(relocation), relocation=relocation,
                target=settings.get('target'), repo=str(repo), branch=settings['branch'], remote=remote,
                project_url=base, provider=settings.get('provider', 'github' if host == 'github.com' else 'gitlab'),
                directory=str(destination.parent.relative_to(repo)), destination=str(destination),
                theme=settings['theme'] if kind == 'native' else 'Managed by existing target CI',
                ci_layout=kind, install_inputs=install_inputs, files=files, revision=revision, site_url=settings.get('site_url'),
                deployment=settings.get('deployment', 'ci'),
                warning=('Exact source and referenced assets are committed; original paths become local symlinks.' if relocation else
                         'Only the selected source is committed; the site uses the already committed assets.')
                        + ' Source-only comments are included. Existing CI rules/visibility remain unchanged.')
    data['fingerprint'] = fingerprint(data)
    return data


def publish(settings, confirmed=False, deploy=False):
    from .source_ci import MANIFEST
    from .publish import request_deployment, fast_forward
    reviewed = plan(settings)
    if not confirmed and input('Commit/push this canonical source (and move/link if selected)? [y/N] ').strip().lower() != 'y':
        return None
    repo, remote, branch = settings['repo'], settings['remote'], settings['branch']
    git(repo, 'fetch', remote, branch)
    upstream = git(repo, 'rev-parse', 'FETCH_HEAD')
    if git(repo, 'rev-list', '--count', f'{upstream}..HEAD') != '0':
        raise Error('Unpublished/divergent commits exist. Reconcile/push them in Git first')
    fast_forward(repo, upstream, str(Path(reviewed['destination']).relative_to(repo)))
    updated = plan(settings)
    if any(updated[k] != reviewed[k] for k in reviewed if k not in ('revision', 'fingerprint')):
        raise Error('Source/assets or target changed during pull. Reload and review again; nothing overwritten')
    paths = [str(Path(p).relative_to(repo)) for p in updated['files']]
    if updated['relocation']:
        # Stage extra CI inputs before touching originals; on failure all originals
        # stay intact. Relocation itself is a checked, rollback-capable operation.
        with tempfile.TemporaryDirectory(prefix='matsugit-adopt-ci-') as temp:
            extra = Path(temp)
            if updated['install_inputs']:
                install_theme(settings, extra)
            folder = Path(updated['destination']).parent
            if updated['install_inputs']:
                write_json(extra / MANIFEST, dict(version=1, source_file=Path(updated['destination']).name,
                                        ci_layout='native', handout=bool(settings.get('handout')),
                                        files={str(Path(p).relative_to(folder)): h for p, h in updated['files'].items()}))
                paths.append(str((folder / MANIFEST).relative_to(repo)))
            created = []
            try:
                for file in extra.rglob('*'):
                    if file.is_file():
                        dest = folder / file.relative_to(extra)
                        dest.parent.mkdir(parents=True, exist_ok=True)
                        with dest.open('xb') as stream:
                            stream.write(file.read_bytes())
                        created.append((dest, adopt.digest(file)))
                adopt.apply(updated['relocation'])
            except Exception:
                for dest, digest in created:
                    if dest.is_file() and not dest.is_symlink() and adopt.digest(dest) == digest:
                        dest.unlink()
                raise
    if any(adopt.digest(p) != digest for p, digest in updated['files'].items()):
        raise Error('Files changed before staging. Canonical files retained; review before publishing')
    if preflight(settings, paths, relocating=bool(updated['relocation'])) != updated['revision']:
        raise Error('Git state changed; files retained, not committed')
    git(repo, '--literal-pathspecs', 'add', '--', *paths)
    staged = git(repo, '--literal-pathspecs', 'diff', '--cached', '--name-only', '--', *paths)
    for path, digest in updated['files'].items():
        relative = str(Path(path).relative_to(repo))
        blob = git(repo, 'rev-parse', f':{relative}')
        if blob != git(repo, 'hash-object', '--no-filters', path):
            raise Error('Git filters or a concurrent edit changed staged bytes; review index before committing')
    if staged:
        git(repo, '--literal-pathspecs', 'commit', '--only', '-m', f"Publish {Path(updated['destination']).name} source", '--', *paths)
    sha = git(repo, 'rev-parse', 'HEAD')
    if git(repo, 'remote', 'get-url', remote) != updated['remote']:
        raise Error('Remote changed; local commit retained, not pushed')
    try:
        git(repo, 'push', remote, f'{sha}:refs/heads/{branch}')
    except Error as error:
        raise Error(f'Push failed. Canonical files, symlinks and local commit {sha} are retained. Review and retry git push in {repo}. {error}') from error
    from .links import report_published
    report_published(settings, updated['destination'], updated['project_url'], updated['provider'])
    if deploy:
        request_deployment(settings, updated['provider'], updated['project_url'])
    return sha
