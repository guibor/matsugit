"""Local push receipts and explicit, read-only provider deployment checks."""
import hashlib
import json
import os
from pathlib import Path
import re
import tempfile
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


def store(source, receipt):
    path = receipt_path(source)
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


def record(source, plan, revision, environment=None):
    if not re.fullmatch(r'[0-9a-f]{40,64}', revision or ''):
        raise Error('Publication did not return a commit revision')
    value = {key:plan.get(key) for key in ('provider', 'project_url', 'site_url', 'branch',
             'target', 'source_sha256', 'theme', 'build', 'source_path', 'ci_layout', 'site_dir',
             'document_url', 'slides_url', 'deployment', 'deployment_error')}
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
    if not path.is_file():
        return local_links(source, {'stage':'local', 'detail':'No push recorded by this workspace on this computer.'})
    if path.is_symlink() or path.stat().st_size > 65536:
        raise Error('Invalid publication state file')
    value = json.loads(path.read_text())
    if value.get('version') != 1:
        raise Error('Unknown publication state version')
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
        current = json.loads(path.read_text())
        if (current.get('revision'), current.get('pushed_at')) != (value['revision'], value['pushed_at']):
            return local_links(source, current)
        store(source, value)
    value['links'] = links(value)
    return value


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
