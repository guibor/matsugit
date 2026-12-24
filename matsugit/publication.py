"""Local push receipts and explicit, read-only provider deployment checks."""
import hashlib
import json
import os
from pathlib import Path
import re
import tempfile
from uuid import uuid4
from datetime import datetime, timezone
from urllib.parse import quote, urlencode, urlsplit

from .core import Error
from .repositories import api, validate
from .links import links, safe


def now():
    return datetime.now(timezone.utc).isoformat(timespec='seconds')


def receipt_path(source):
    root = Path(os.environ.get('MATSUGIT_PUBLICATION_STATE',
        str(Path(os.environ.get('XDG_STATE_HOME', Path.home() / '.local/state')) / 'matsugit/publications'))).expanduser()
    return root / (hashlib.sha256(str(Path(source).resolve()).encode()).hexdigest() + '.json')


def _atomic(path, receipt):
    if path.parent.is_symlink() or path.is_symlink():
        raise Error('Publication state is a symlink; left untouched')
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    fd, temporary = tempfile.mkstemp(prefix='.receipt-', dir=path.parent)
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as stream:
            json.dump(receipt, stream)
        os.replace(temporary, path)
    finally:
        Path(temporary).unlink(missing_ok=True)


def _identity_file(source):
    stat = Path(source).stat()
    if stat.st_nlink != 1 or not stat.st_ino:
        return None
    key = f'{stat.st_dev}-{stat.st_ino}'
    return receipt_path(source).parent / ('rename-' + key + '.json')


def _remember_identity(source, receipt):
    """Track the last file observed at this path, separately from what was sent."""
    if not receipt.get('snapshot') or not receipt.get('document_id'):
        return
    source = Path(source).resolve()
    if not source.is_file():
        return
    hint = _identity_file(source)
    pointer = receipt_path(source).with_suffix('.identity')
    previous = _read(pointer).get('hint') if pointer.is_file() else None
    if hint is not None and source.stat().st_size <= 2 * 1024 * 1024:
        with source.open('rb') as stream:
            data = stream.read(2 * 1024 * 1024 + 1)
        if len(data) > 2 * 1024 * 1024 or hint != _identity_file(source):
            return
        entry = dict(version=1, path=str(source), id=receipt['document_id'],
                     revision=receipt['revision'], observed=hashlib.sha256(data).hexdigest())
        if not hint.is_file() or _read(hint) != entry:
            _atomic(hint, entry)
        if previous == hint.name:
            return
        _atomic(pointer, dict(version=1, hint=hint.name))
    else:
        pointer.unlink(missing_ok=True)
    # Editors often replace the inode on every save. Retain just one hint.
    if re.fullmatch(r'rename-\d+-\d+\.json', previous or ''):
        stale = pointer.parent / previous
        if stale.is_file() and _read(stale).get('path') == str(source):
            stale.unlink(missing_ok=True)


def _read(path):
    if path.is_symlink() or path.parent.is_symlink() or path.stat().st_size > 65536:
        raise Error('Invalid publication state file')
    value = json.loads(path.read_text(encoding='utf-8'))
    if not isinstance(value, dict) or value.get('version') != 1:
        raise Error('Unknown publication state version')
    return value


def saved(source):
    """Look up a binding without consulting the repo or fetching anything.

    A plain copy (even byte-identical) is not a rename. Editors also replace
    files atomically, so the usual path always wins over an inode hint.
    """
    path = receipt_path(source)
    if path.is_file():
        value = _read(path)
        if value.get('build') == 'ci' and ('snapshot' not in value or
                                          (value.get('snapshot') and not value.get('target'))):
            from .published_sync import recover_binding
            updated = recover_binding(Path(source).resolve(), value)
            if updated and _read(path) == value:
                store(source, updated)
                return updated
        return value
    source = Path(source).resolve()
    if not source.is_file() or not path.parent.is_dir():
        return {}
    hint = _identity_file(source)
    if not hint or not hint.is_file():
        return {}
    old = _read(hint)
    origin = Path(old['path'])
    if origin.exists() or origin.is_symlink() or origin.suffix.lower() != source.suffix.lower():
        return {}
    previous = receipt_path(origin)
    if not previous.is_file():
        return {}
    receipt = _read(previous)
    if (not receipt.get('snapshot') or old['id'] != receipt.get('document_id')
            or old['revision'] != receipt['revision']):
        return {}
    pointer = previous.with_suffix('.identity')
    if 'observed' in old and (not pointer.is_file() or _read(pointer).get('hint') != hint.name):
        return {}
    if source.stat().st_size > 2 * 1024 * 1024 or hashlib.sha256(source.read_bytes()).hexdigest() != old.get('observed', receipt['source_sha256']):
        return {}
    # Bind before the next save can replace the inode. Retire the old path
    # only after the new binding is durable; no Markdown or repo writes.
    store(source, receipt)
    if _read(previous) == receipt:
        previous.unlink()
        pointer.unlink(missing_ok=True)
    return receipt


def store(source, receipt):
    _atomic(receipt_path(source), receipt)
    _remember_identity(source, receipt)


def record(source, plan, revision, environment=None):
    if not re.fullmatch(r'[0-9a-f]{40,64}', revision or ''):
        raise Error('Publication did not return a commit revision')
    value = {key:plan.get(key) for key in ('provider', 'project_url', 'site_url', 'branch',
             'target', 'source_sha256', 'theme', 'build', 'source_path', 'ci_layout', 'site_dir',
             'document_url', 'slides_url', 'deployment', 'deployment_error', 'snapshot', 'slug')}
    value['document_id'] = saved(source).get('document_id') or uuid4().hex
    value.update(version=1, revision=revision, pushed_at=now(), stage='pushed',
                 environment=environment, detail='Pushed; deployment has not been verified.')
    store(source, value)
    return {**value, 'links': links(value)}


def safe_url(value):
    return safe(value)


def local_links(source, value):
    """Recover link information for older receipts, without fetching or pushing."""
    if not value.get('source_path') or not safe(value.get('site_url'), site=True):
        from .share import status as share_status
        try:
            current = share_status(source)
            if current.get('mode') == 'sync' and (not value.get('revision') or
                    (current.get('project_url'), current.get('branch')) ==
                    (value.get('project_url'), value.get('branch'))):
                for key in ('source_path', 'ci_layout', 'site_dir', 'document_url', 'slides_url',
                            'site_url', 'provider', 'project_url', 'branch'):
                    if not value.get(key):
                        value[key] = current.get(key)
        except (Error, OSError, ValueError):
            pass
    return {**value, 'links': links(value)}


def status(source, check=False):
    path = receipt_path(source)
    value = saved(source)
    if not value:
        return local_links(source, {'stage':'local', 'detail':'No push recorded by this workspace on this computer.'})
    _remember_identity(source, value)
    value = local_links(source, value)
    value.pop('links', None)
    if check:
        # A cached success is not current evidence after a failed refresh.
        value.update(stage='pushed', checked_at=now(), detail='Deployment not verified.')
        for key in ('deployed_revision', 'pipeline_url', 'pipeline_status', 'pipeline_id', 'build_step', 'check_error', 'built_outputs'):
            value.pop(key, None)
        try:
            inspect(value)
        except (Error, ValueError, KeyError, TypeError) as error:
            value['check_error'] = str(error)
            value['detail'] = 'Pushed; provider status unavailable. No login or permission change was attempted.'
        # The Pages address does not depend on permission to inspect a deployment.
        details(value)
        # A first Pages job may have deployed while a later job for the
        # same revision is still building, or has failed.
        if value.get('provider') == 'gitlab' and value['stage'] == 'published':
            remaining = pipeline_stage(value.get('pipeline_status'))
            if remaining in ('building', 'failed'):
                value.update(stage=remaining, detail='A deployment was reported, but the full Pages pipeline has not succeeded.')
        if value['stage'] != 'published':
            value['stage'] = pipeline_stage(value.get('pipeline_status'))
        if value['stage'] != 'building':
            value.pop('build_step', None)
        if value.get('pipeline_status') or value['stage'] == 'published':
            value.pop('deployment_error', None)
        # Do not replace a newer push that finished while the provider was queried.
        current = _read(path)
        if any(current.get(key) != value.get(key) for key in ('revision', 'pushed_at', 'reviewed_copy')):
            return local_links(source, current)
        store(source, value)
    value['links'] = links(value)
    value['checkable_outputs'] = list(_configured_files(value))
    return value


def _configured_files(receipt):
    # Only the user's global target can grant a network destination. Never
    # accept a host from the document, checkout settings or a tool argument.
    from .targets import resolve
    if not receipt.get('target') or not receipt.get('source_path') or not receipt.get('revision'):
        return {}
    try:
        profile = resolve(receipt['target'])
        site = safe(profile.get('site_url'), site=True)
        if not site or receipt.get('site_url') != site or '\\' in site:
            return {}
        base = urlsplit(site)
        if base.query or base.fragment or '@' in base.netloc:
            return {}
        path = Path(receipt['source_path'])
        if path.is_absolute() or '..' in path.parts or '\\' in str(path):
            return {}
        urls = links(receipt)
        approved = links(dict(receipt, document_url=profile.get('document_url'),
                              slides_url=profile.get('slides_url')))
        return {kind:urls[kind] for kind in ('document', 'slides') if urls.get(kind)
                and urls[kind] == approved.get(kind) and urls[kind].startswith(site.rstrip('/') + '/')
                and not any(c in urls[kind] for c in ('?', '#', '\\'))}
    except (OSError, ValueError, TypeError, KeyError, Error):
        return {}


def _check_file(url, stamp, expected):
    # A manual GET with no credentials, proxies, automatic redirects or
    # retries. A sign-in page or an unmarked legacy build is never a match.
    import http.client
    import time
    parsed = urlsplit(url)
    client = http.client.HTTPSConnection if parsed.scheme == 'https' else http.client.HTTPConnection
    connection = client(parsed.hostname, parsed.port, timeout=5)
    try:
        connection.request('GET', parsed.path, headers={'Cache-Control':'no-cache', 'Accept':'text/html'})
        result = connection.getresponse()
        if result.status in (404, 410):
            return 'missing'
        if result.status != 200 or result.headers.get_content_type() != 'text/html':
            return 'unverified'
        if not expected:
            head = result.read(8192)
            match = re.search(rb'<head(?:\s[^<>]*)?>\s*(<meta name="matsugit-output" content="[a-f0-9]{64}">)', head, re.I)
            if not match:
                return 'unverified'
            return 'current' if match[1] == stamp else 'different'
        end, size, digest = time.monotonic() + 10, 0, hashlib.sha256()
        while chunk := result.read1(128 * 1024):
            size += len(chunk)
            if size > 32 * 1024 * 1024 or time.monotonic() > end:
                return 'unverified'
            digest.update(chunk)
        if not size or result.length:
            return 'unverified'
        return 'current' if digest.hexdigest() == expected else 'different'
    finally:
        connection.close()


def live_files(source):
    """Transient per-output result, separate from the provider's site status."""
    from http.client import HTTPException
    from .site_check import output_stamp
    receipt = saved(source)
    urls = _configured_files(receipt)
    if not urls:
        raise Error('Choose a named publishing project with a configured Pages address first.')
    key = hashlib.sha256(receipt['source_path'].encode()).hexdigest()
    result = {}
    for kind, url in urls.items():
        try:
            tag = output_stamp(receipt['revision'], key, kind)
            result[kind] = _check_file(url, tag, receipt.get('built_outputs', {}).get(kind))
        except (OSError, HTTPException, ValueError):
            result[kind] = 'unverified'
    if saved(source).get('revision') != receipt['revision']:
        raise Error('A newer version was sent. Check the files again.')
    return dict(revision=receipt['revision'], live_outputs=result, checked_at=now())


def inspect(value):
    parsed = urlsplit(value['project_url'])
    provider, host, project = value['provider'], parsed.hostname, parsed.path.strip('/')
    if not safe_url(value['project_url']) or parsed.query or parsed.fragment:
        raise Error('Invalid recorded project URL')
    validate(provider, host, project)
    revision, branch = value['revision'], value['branch']
    endpoint = 'repos/' + project if provider == 'github' else 'projects/' + quote(project, safe='')
    get = lambda suffix: api(provider, host, endpoint + suffix)
    if provider == 'github':
        runs = get('/actions/runs?' + urlencode({'head_sha':revision, 'branch':branch, 'per_page':20})).get('workflow_runs', [])
        runs = [run for run in runs if run.get('head_sha') == revision and run.get('head_branch') == branch]
        if runs:
            run = runs[0]
            value.update(pipeline_url=safe_url(run.get('html_url')), pipeline_status=run.get('conclusion') or run.get('status'))
        environment = value.get('environment') or 'github-pages'
        deployments = get('/deployments?' + urlencode({'environment':environment, 'per_page':1}))
        if deployments:
            deployment = deployments[0]
            states = get(f"/deployments/{int(deployment['id'])}/statuses?per_page=1")
            if states and states[0].get('state') == 'success' and deployment.get('environment') == environment:
                value['deployed_revision'] = deployment.get('sha')
                if deployment.get('sha') == revision:
                    value.update(stage='published', detail='Provider reports this revision deployed.',
                                 site_url=safe(states[0].get('environment_url'), site=True) or value.get('site_url'))
                    return
        # Branch-based Pages does not always create an Actions deployment.
        if not value.get('environment'):
            build = get('/pages/builds/latest')
            if build.get('status') == 'built':
                value['deployed_revision'] = build.get('commit')
                if build.get('commit') == revision:
                    value.update(stage='published', detail='GitHub reports this Pages revision built and deployed.')
                    return
    else:
        runs = get('/pipelines?' + urlencode({'sha':revision, 'ref':branch, 'per_page':20}))
        runs = [run for run in runs if run.get('sha') == revision and run.get('ref') == branch]
        if runs:
            run = runs[0]
            value.update(pipeline_url=safe_url(run.get('web_url')), pipeline_status=run.get('status'))
            value['pipeline_id'] = run.get('id')
        # GitLab Pages metadata has no commit SHA. A green pipeline alone is
        # insufficient, especially when documents and slides deploy separately.
        environment = value.get('environment')
        if environment:
            deployments = get('/deployments?' + urlencode({'environment':environment, 'order_by':'id', 'sort':'desc', 'per_page':1}))
            if deployments:
                deployment = deployments[0]
                if deployment.get('status') == 'success' and deployment.get('environment', {}).get('name') == environment:
                    value['deployed_revision'] = deployment.get('sha')
                    if deployment.get('sha') == revision:
                        value.update(stage='published', detail='GitLab reports this revision deployed to the configured environment.')
                        return
    pipeline = value.get('pipeline_status')
    value['detail'] = f'Pushed; pipeline {pipeline}. Deployment not verified.' if pipeline else 'Pushed; no matching pipeline or verified deployment found.'
    value['stage'] = pipeline_stage(pipeline)


def details(value):
    """Optional extras after the main check: the site's address when the target
    does not configure one, and how far a running GitLab build has got. Any
    failure here leaves the main result untouched."""
    try:
        parsed = urlsplit(value['project_url'])
        provider, host, project = value['provider'], parsed.hostname, parsed.path.strip('/')
        if not safe_url(value['project_url']) or parsed.query or parsed.fragment:
            return
        validate(provider, host, project)
        endpoint = 'repos/' + project if provider == 'github' else 'projects/' + quote(project, safe='')
        if provider == 'gitlab' and value.get('pipeline_status') in ('running', 'pending') and value.get('pipeline_id'):
            value['build_step'] = gitlab_step(provider, host, endpoint, {'id': value['pipeline_id']})
        if provider == 'gitlab' and value.get('pipeline_status') in ('success', 'failed') and value.get('pipeline_id'):
            try:
                built = gitlab_outputs(host, endpoint, value)
                if built:
                    value['built_outputs'] = built
            except (Error, ValueError, KeyError, TypeError, AttributeError):
                pass  # Older templates and expired or inaccessible artifacts have no proof.
        if not value.get('site_url'):
            pages = api(provider, host, endpoint + '/pages')
            value['site_url'] = safe(pages.get('url' if provider == 'gitlab' else 'html_url'), site=True)
    except Exception:
        pass


def gitlab_outputs(host, endpoint, value):
    """Only attest to files checked by this revision's build, not to live HTTP URLs."""
    path = value.get('source_path')
    layout = value.get('ci_layout')
    if not path or layout not in ('native', 'topics') or value.get('document_url') or value.get('slides_url'):
        return {}
    jobs = api('gitlab', host, endpoint + f"/pipelines/{int(value['pipeline_id'])}/jobs?per_page=50")
    key = hashlib.sha256(path.encode()).hexdigest()
    for name in (('pages_slides', 'pages_docs') if layout == 'topics' else ('matsugit-pages',)):
        matches = [job for job in jobs if job.get('name') == name and job.get('status') == 'success'
                   and job.get('commit', {}).get('id') == value['revision']]
        if not matches:
            continue
        if len(matches) != 1:
            return {}
        artifact = endpoint + f"/jobs/{int(matches[0]['id'])}/artifacts/"
        if layout == 'topics':
            # The second job re-verifies the documents as well as its own slides.
            report = api('gitlab', host, artifact + '.pages-build.json')
            if report.get('version') != 3 or report.get('sha') != value['revision']:
                return {}
            outputs = report.get('verified_outputs', {}).get(key, {})
            kinds = ('document', 'slides') if name == 'pages_slides' else ('document',)
        else:
            report = api('gitlab', host, artifact + f'.matsugit-ci/reports/{key}.json')
            if report.get('version') != 1 or report.get('source_key') != key or report.get('revision') != value['revision']:
                return {}
            outputs = report.get('outputs', {})
            kinds = ('document', 'slides', 'handout')
        return {kind: outputs[kind] for kind in kinds
                if isinstance(outputs.get(kind), str) and re.fullmatch('[0-9a-f]{64}', outputs[kind])}
    return {}


def gitlab_step(provider, host, endpoint, run):
    """How far a running GitLab pipeline has got, read from its running job's log."""
    from .links import build_step
    from .repositories import command
    try:
        jobs = api(provider, host, endpoint + f"/pipelines/{int(run['id'])}/jobs?per_page=50")
        running = [job for job in jobs if job.get('status') == 'running']
        if not running:
            return 'waiting' if any(job.get('status') in ('pending', 'created') for job in jobs) else None
        if running[0].get('stage') == 'deploy' or running[0].get('name') == 'pages:deploy':
            return 'publishing'
        log = command(['glab', 'api', '--hostname', host, endpoint + f"/jobs/{int(running[0]['id'])}/trace"])
        return build_step(log) or 'starting'
    except (Error, ValueError, KeyError, TypeError):
        return None


def pipeline_stage(status):
    if status in ('failed', 'failure', 'canceled', 'cancelled', 'timed_out', 'action_required'):
        return 'failed'
    if status in ('running', 'pending', 'queued', 'in_progress', 'waiting_for_resource', 'preparing'):
        return 'building'
    return 'pushed'
