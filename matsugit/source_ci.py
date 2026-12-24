"""Publish inert source bundles for an explicitly installed CI renderer."""
import hashlib
import json
from pathlib import Path
import shutil
import tempfile
from urllib.parse import quote

from .core import Error, git, inside, normalize, install_theme, read_json, write_json
from .publish import preflight, identity, fast_forward
from .links import report_published

MANIFEST = 'matsugit-source.json'


def layout(settings):
    kind = settings.get('ci_layout', 'native')
    repo = settings['repo']
    if kind == 'native':
        builder = repo / '.matsugit-ci/build.py'
        if not builder.is_file() or 'matsugit-source.json' not in builder.read_text():
            raise Error('Source CI is not installed in this target. Run setup-ci in a new target, or review an upgrade of its existing CI first')
        return kind, settings['site_dir']
    if kind == 'topics':
        directory = settings.get('source_dir', 'topics/matsugit')
        if Path(directory).parts[0] not in ('topics', 'presentations', 'guides', 'exports'):
            raise Error('The topics CI adapter requires an existing document source directory')
        if not (repo / 'scripts/build_pages.py').is_file():
            raise Error('This target has no existing scripts/build_pages.py source renderer')
        inside(repo, directory)
        return kind, directory
    raise Error('Unknown source CI layout; choose native or topics')


def check_destination(destination, source, reviewed_digest=None):
    if not destination.exists():
        return
    marker = destination / MANIFEST
    if marker.is_symlink() or not marker.is_file():
        raise Error(f'Refusing to replace an unowned source directory: {destination}')
    data = read_json(marker)
    if data.get('version') != 1 or not isinstance(data.get('files'), dict):
        raise Error('Unknown source bundle ownership manifest')
    actual = {}
    for path in destination.rglob('*'):
        if path.is_symlink() or any(p.startswith('.') for p in path.relative_to(destination).parts):
            raise Error('Unexpected hidden file or symlink in source bundle')
        if path.is_file() and path != marker:
            actual[path.relative_to(destination).as_posix()] = hashlib.sha256(path.read_bytes()).hexdigest()
    expected = dict(data['files'])
    # Editing the tracked source in place is intentional; edits in a separate
    # target checkout must be reconciled, not silently replaced by another copy.
    name = data.get('source_file')
    if name in actual and (source == (destination / name).resolve() or actual[name] == reviewed_digest):
        expected[name] = actual[name]
    if actual != expected:
        raise Error('Published source/assets were edited or files added. Reconcile the target bundle before publishing')


def pinned(settings, base, kind, directory):
    """Reuse a known publication, never a second page inferred from a new name."""
    from .publication import saved
    if not settings.get('_snapshot_notes'):
        return {}
    previous = saved(settings['source'])
    if not previous.get('snapshot') or previous.get('target') != settings.get('target'):
        return {}
    if (previous.get('project_url'), previous.get('branch'), previous.get('ci_layout')) != (base, settings['branch'], kind):
        raise Error('Your publishing project or branch changed. Check the previous destination before sharing again.')
    path = Path(previous['source_path'])
    slug = previous.get('slug')
    if (path.parent not in (Path(directory), Path(directory) / slug)
            or (not settings.get('_implicit_slug') and slug != settings['slug'])
            or path.suffix != ('.org' if settings['source'].suffix.lower() == '.org' else '.md')):
        raise Error('The previous publication has a different destination. Choose the project explicitly before creating another page.')
    dest = inside(settings['repo'], previous['source_path'])
    if dest != settings['repo'] / path or not dest.is_file():
        raise Error('The previous shared file was moved or removed. Check the project before sharing. No second page was created.')
    return previous


def plan(settings, *, has_assets=None):
    from . import canonical
    if canonical.selected(settings):
        return canonical.plan(settings)
    kind, directory = layout(settings)
    repo = settings['repo']
    host, _, base = identity(repo, settings['remote'])
    remote = git(repo, 'remote', 'get-url', settings['remote'])
    if settings.get('expected_remote') and remote != settings['expected_remote']:
        raise Error('Target remote changed; review expected_remote')
    previous = pinned(settings, base, kind, directory)
    slug = previous.get('slug', settings['slug'])
    accepted = previous.get('reviewed_copy', {}).get('digest')
    destination = inside(repo, str(Path(directory) / slug))
    source = settings['source']
    name = 'source.org' if source.suffix.lower() == '.org' else 'source.md'
    flat = False
    if kind == 'topics':
        preferred = source.stem + ('.org' if source.suffix.lower() == '.org' else '.md')
        if previous:
            preferred = Path(previous['source_path']).name
        parent = destination.parent
        record = repo / 'matsugit-publications' / directory / (preferred + '.json')
        if record.resolve() != record or destination != repo / directory / slug:
            raise Error('Publishing directory or ownership record is a symlink')
        if record.exists() and (destination / MANIFEST).exists():
            raise Error(f'Two published sources already claim this page: {parent / preferred} and {destination}. Neither was replaced; reconcile their history first.')
        if destination.exists() and not record.exists():
            check_destination(destination, source, accepted)
            name = read_json(destination / MANIFEST)['source_file']
            if name not in (preferred, 'source' + Path(preferred).suffix):
                raise Error('Bundle belongs to a different source; choose another publishing name')
        else:
            name = preferred
            flat = record.exists()
            if not flat and has_assets is None:
                # Choose the initial URL from actual normalized assets, not a guess
                # based on Markdown syntax. A recorded flat URL never moves later.
                from .converter import converter
                with tempfile.TemporaryDirectory(prefix='matsugit-layout-') as tmp:
                    normalize(dict(settings, _preview_pandoc=converter()), Path(tmp),
                              for_export=False, editable_source=False, source_text=None)
                    has_assets = (Path(tmp) / 'assets').exists()
            flat = flat or not has_assets
            if flat:
                target = parent / name
                other = target.with_suffix('.org' if target.suffix == '.md' else '.md')
                if other.exists() or target.is_symlink():
                    raise Error('Another document already owns this Pages URL')
                if record.exists():
                    owned = read_json(record)
                    if (not target.is_file() or owned.get('slug') != slug or
                            hashlib.sha256(target.read_bytes()).hexdigest() not in (owned.get('digest'), accepted)):
                        raise Error('Published document changed; use Share to review their edits before publishing')
                elif target.exists():
                    raise Error('Refusing to replace an existing document')
                destination = target
    if previous and (destination if flat else destination / name) != repo / previous['source_path']:
        raise Error('The shared page changed locations. Nothing was duplicated or replaced.')
    renderer_paths = ['.matsugit-ci'] if kind == 'native' else ['scripts', '.matsugit-renderer', '.folioforge-renderer']
    scope = [str(destination.relative_to(repo))]
    if flat:
        scope.append(str(record.relative_to(repo)))
    revision = preflight(settings, scope, renderer_paths=renderer_paths)
    if not flat:
        check_destination(destination, source, accepted)
    data = {'build':'ci', 'ci_layout':kind, 'target':settings.get('target'), 'slug':slug,
            'repo':str(repo), 'remote':remote, 'project_url':base,
            'provider':settings.get('provider', 'github' if host == 'github.com' else 'gitlab'),
            'branch':settings['branch'], 'directory':destination.relative_to(repo).as_posix(),
            'theme':settings['theme'] if kind == 'native' else 'Managed by existing target CI',
            'revision':revision, 'source_sha256':hashlib.sha256(settings['source'].read_bytes()).hexdigest(),
            'site_url':settings.get('site_url'), 'deployment':settings.get('deployment', 'ci'),
            'warning':'Only source, referenced assets and renderer inputs are pushed. Existing CI rules decide when builds run. Hosting access is unchanged.'}
    data.update(source_file=name, destination=str(destination if flat else destination/name))
    if flat:
        data['flat_record'] = scope[1]
        data['directory'] = str(destination.parent.relative_to(repo))
    data['fingerprint'] = hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()
    return data


def workspace_plan(settings):
    from . import canonical
    from .git_sync import fingerprint
    from .publication import status
    from .targets import plan as target_plan
    if settings.get('build') != 'ci':
        return settings, target_plan(settings)
    if canonical.selected(settings):
        return settings, target_plan(settings)
    settings = dict(settings, move_source=False, _snapshot_notes=True)
    reviewed = target_plan(settings)
    target = Path(reviewed['destination'])
    with tempfile.TemporaryDirectory(prefix='matsugit-review-') as tmp:
        output = Path(tmp) / 'bundle'
        prepare(settings, output, reviewed)
        hashes = read_json(output / MANIFEST)['files']
    receipt = status(settings['source'])
    relative = target.relative_to(settings['repo']).as_posix()
    if (receipt.get('project_url'), receipt.get('branch'), receipt.get('source_path')) == (
            reviewed['project_url'], reviewed['branch'], relative):
        # A second author can legitimately publish a new copy and update its
        # ownership manifest. Compare to our last push, not just that manifest.
        scope = relative if reviewed.get('flat_record') else reviewed['directory']
        baseline = receipt.get('reviewed_copy', {}).get('revision', receipt['revision'])
        if git(settings['repo'], '--literal-pathspecs', 'diff', '--name-only', baseline, 'HEAD', '--', scope):
            raise Error('The published copy changed since your last share. Compare it with your original before publishing. Nothing was overwritten.')
    elif target.exists() and hashes[reviewed['source_file']] != hashlib.sha256(target.read_bytes()).hexdigest():
        raise Error('This page exists, but there is no matching publication receipt for this document. No copy was created or replaced.')
    reviewed.update(snapshot=True, updating=target.exists(), files=hashes)
    reviewed['fingerprint'] = fingerprint(reviewed)
    settings['_snapshot_hashes'] = hashes
    return settings, reviewed


def publish_workspace(settings, confirmed=False, deploy=False):
    from .links import describe
    from .publication import record
    from .publish import request_deployment
    settings, reviewed = workspace_plan(settings)
    source = settings['source']
    if reviewed.get('snapshot'):
        print(f"Publish a copy to {reviewed['destination']}; keep {source} and linked notes local.")
    elif reviewed.get('relocation'):
        print(f"Move to {reviewed['destination']}; original source and attachment paths become links.")
    else:
        print(f"Update in place: {source}")
    if not confirmed and input('Commit and push this publication? [y/N] ').strip().lower() != 'y':
        return None
    sha = publish(settings, confirmed=True)
    try:
        info = dict(reviewed, **describe(settings['repo'], reviewed['destination'], settings))
        info.setdefault('source_sha256', hashlib.sha256(source.read_bytes()).hexdigest())
        record(source, info, sha, settings.get('deployment_environment'))
    except (OSError, ValueError, Error) as exc:
        print(f'Published, but could not save the local receipt: {exc}')
    if deploy:
        request_deployment(settings, reviewed['provider'], reviewed['project_url'])
    return sha


def prepare(settings, output, reviewed):
    """Normalize with Pandoc only. Never run Quarto render on the client."""
    from .converter import converter
    output.mkdir()
    ast = normalize(dict(settings, _preview_pandoc=converter()), output, for_export=False)
    from .canvas import contains
    if contains(ast):
        repo = settings['repo']
        if reviewed['ci_layout'] == 'native':
            installed = (repo / '.matsugit-ci/canvas.py').is_file()
        else:
            installed = any((repo / prefix / 'scripts/matsugit_semantics/canvas.py').is_file()
                            for prefix in ('', '.matsugit-renderer', '.folioforge-renderer'))
        if not installed:
            raise Error('This CI renderer predates HTML canvases. Update its reviewed renderer first; no source was committed')
    source_name = 'source.org' if settings['source'].suffix.lower() == '.org' else 'source.md'
    if source_name == 'source.org':
        (output / 'source.md').unlink()
    name = reviewed.get('source_file', source_name)
    if name != source_name:
        (output / source_name).rename(output / name)
    source_name = name
    if reviewed['ci_layout'] == 'native':
        install_theme(settings, output)
    edit_part = '/edit/' if reviewed['provider'] == 'github' else '/-/edit/'
    relative_source = reviewed['directory'] + '/' + source_name
    edit = reviewed['project_url'] + edit_part + quote(settings['branch'], safe='') + '/' + quote(relative_source)
    write_json(output / MANIFEST, {
        'version':1, 'source_file':source_name, 'ci_layout':reviewed['ci_layout'],
        'handout':bool(settings.get('handout')), 'edit_url':edit,
        'files':{p.relative_to(output).as_posix():hashlib.sha256(p.read_bytes()).hexdigest()
                 for p in sorted(output.rglob('*')) if p.is_file()}})


def publish(settings, confirmed=False, deploy=False):
    from . import canonical
    if canonical.selected(settings):
        return canonical.publish(settings, confirmed, deploy)
    from .publish import request_deployment
    reviewed = plan(settings)
    if not confirmed and input('Commit and push source + assets for CI? [y/N] ').strip().lower() != 'y':
        print('Cancelled; target unchanged')
        return None
    repo, remote, branch = settings['repo'], settings['remote'], settings['branch']
    with tempfile.TemporaryDirectory(prefix='matsugit-source-') as temporary:
        bundle = Path(temporary) / 'bundle'
        prepare(settings, bundle, reviewed)
        if '_snapshot_hashes' in settings and read_json(bundle / MANIFEST)['files'] != settings['_snapshot_hashes']:
            raise Error('The files to be shared changed since review. Nothing was sent.')
        has_assets = (bundle / 'assets').exists()
        if plan(settings, has_assets=has_assets)['fingerprint'] != reviewed['fingerprint']:
            raise Error('Source or target changed while preparing; review again')
        git(repo, 'fetch', remote, branch)
        upstream = git(repo, 'rev-parse', 'FETCH_HEAD')
        if git(repo, 'rev-list', '--count', f'{upstream}..HEAD') != '0':
            raise Error('Target has unpublished/divergent commits; publish them separately first')
        output_path = str(Path(reviewed['destination']).relative_to(repo)) if reviewed.get('flat_record') else reviewed['directory']
        fast_forward(repo, upstream, output_path)
        updated = plan(settings, has_assets=has_assets)
        if any(updated[key] != reviewed[key] for key in reviewed if key not in ('revision', 'fingerprint')):
            raise Error('Source or publishing target changed during pull; review again')
        dest = inside(repo, output_path)
        paths = [output_path]
        if updated.get('flat_record'):
            record = inside(repo, updated['flat_record'])
            paths.append(updated['flat_record'])
            dest.parent.mkdir(parents=True, exist_ok=True)
            # A later edit may introduce assets. Keep the existing document URL,
            # and only add immutable, content-named assets. Never sweep siblings.
            for asset in sorted((bundle / 'assets').glob('*')):
                target = dest.parent / 'assets' / asset.name
                if target.resolve() != target or (target.exists() and target.read_bytes() != asset.read_bytes()):
                    raise Error('Conflicting asset at ' + str(target))
                paths.append(target.relative_to(repo).as_posix())
            preflight(settings, paths)
            for asset in (bundle / 'assets').glob('*'):
                target = dest.parent / 'assets' / asset.name
                if not target.exists():
                    target.parent.mkdir(exist_ok=True)
                    with target.open('xb') as out, asset.open('rb') as inp:
                        shutil.copyfileobj(inp, out)
            shutil.copyfile(bundle / updated['source_file'], dest)
            record.parent.mkdir(parents=True, exist_ok=True)
            write_json(record, {'slug':updated['slug'], 'digest':hashlib.sha256(dest.read_bytes()).hexdigest()})
        else:
            if dest.exists():
                shutil.rmtree(dest)
            shutil.copytree(bundle, dest)
        scope = ('--', *paths)
        if git(repo, '--literal-pathspecs', 'diff', '--cached', '--name-only', *scope) or git(repo, 'rev-parse', 'HEAD') != updated['revision']:
            raise Error('Git state changed; source bundle retained locally, not committed')
        git(repo, '--literal-pathspecs', 'add', *scope)
        if not git(repo, '--literal-pathspecs', 'diff', '--cached', '--name-only', *scope):
            print('Source bundle is unchanged; no new commit')
            report_published(settings, updated['destination'], updated['project_url'], updated['provider'])
            if deploy:
                request_deployment(settings, reviewed['provider'], reviewed['project_url'])
            return git(repo, 'rev-parse', 'HEAD')
        git(repo, '--literal-pathspecs', 'commit', '--only', '-m', f"Publish {updated['slug']} source for CI", *scope)
        sha = git(repo, 'rev-parse', 'HEAD')
        if git(repo, 'remote', 'get-url', remote) != reviewed['remote']:
            raise Error('Remote changed; commit retained locally, not pushed')
        try:
            git(repo, 'push', remote, f'{sha}:refs/heads/{branch}')
        except Error as error:
            raise Error(f'Push failed; local source commit {sha} is retained in {repo}. Review it and retry git push there; no commit was discarded. {error}') from error
        print(f'Pushed source {sha}. CI build/deployment is not yet verified.', flush=True)
        report_published(settings, updated['destination'], updated['project_url'], updated['provider'])
        if deploy:
            request_deployment(settings, reviewed['provider'], reviewed['project_url'])
        return sha
