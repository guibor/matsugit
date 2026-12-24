import hashlib
from http.server import BaseHTTPRequestHandler, HTTPServer
import os
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch

from matsugit import publication as p
from matsugit.core import Error


class PublicationTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(); self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        env = patch.dict(os.environ, MATSUGIT_PUBLICATION_STATE=str(self.root/'state'))
        env.start(); self.addCleanup(env.stop)
        self.source = self.root/'deck.md'; self.source.write_text('Private synthetic draft')
        self.sha = 'a'*40
        self.plan = dict(provider='gitlab', project_url='https://git.example.invalid/team/docs',
                         branch='main', target='demo', source_sha256=hashlib.sha256(self.source.read_bytes()).hexdigest())

    def record(self, **kwargs):
        return p.record(self.source, dict(self.plan, **kwargs), self.sha)

    def test_live_files_check_the_configured_site_only_by_explicit_request(self):
        from matsugit.site_check import output_stamp, stamp_file
        requests, responses = [], {}
        class TestSite(BaseHTTPRequestHandler):
            def do_GET(self):
                requests.append((self.path, self.headers.get('Authorization'), self.headers.get('Cookie')))
                status, body = responses.get(self.path, (404, b''))
                self.send_response(status)
                if status == 302:
                    self.send_header('Location','/login')
                self.send_header('Content-type','text/html; charset=utf-8')
                self.send_header('Content-length',str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            def log_message(self, *args):
                pass
        site = HTTPServer(('127.0.0.1',0), TestSite)
        self.addCleanup(site.server_close)
        self.addCleanup(site.shutdown)
        threading.Thread(target=site.serve_forever, daemon=True).start()
        url = f'http://127.0.0.1:{site.server_port}/site'
        path = 'topics/deck.md'
        key = hashlib.sha256(path.encode()).hexdigest()
        doc = self.root / 'result.html'
        doc.write_bytes(b'<html><head><title>Example</title></head><body>Hello</body></html>')
        stamp_file(doc, self.sha, key, 'document')
        stamp_file(doc, self.sha, key, 'document')
        self.assertEqual(doc.read_bytes().count(output_stamp(self.sha, key, 'document')), 1)
        with self.assertRaises(ValueError):
            stamp_file(doc, 'd'*40, key, 'document')
        self.record(site_url=url, source_path=path, ci_layout='topics')
        with patch('matsugit.targets.resolve', return_value={'site_url': url}):
            self.assertEqual(p.status(self.source)['checkable_outputs'], ['document','slides'])
            self.assertFalse(requests)
            responses['/site/topics/deck.html'] = (200, doc.read_bytes())
            result = p.live_files(self.source)
            self.assertEqual(result['live_outputs'], dict(document='current',slides='missing'))
            responses['/site/topics/deck-slides.html'] = (200, doc.read_bytes())
            responses['/site/topics/deck.html'] = (302, b'')
            result = p.live_files(self.source)
            self.assertEqual(result['live_outputs'], dict(document='unverified',slides='different'))
            self.assertEqual(len(requests),4)
            self.assertFalse(any(auth or cookie or path=='/login' for path,auth,cookie in requests))
            responses['/site/topics/deck.html'] = (200, doc.read_bytes() + b'changed')
            responses['/site/topics/deck-slides.html'] = (200, b'<html>Sign in</html>')
            before = p.saved(self.source)
            p.store(self.source, dict(before,built_outputs={'document':hashlib.sha256(doc.read_bytes()).hexdigest()}))
            result = p.live_files(self.source)
            self.assertEqual(result['live_outputs'], dict(document='different',slides='unverified'))
            self.assertNotIn('live_outputs', p.status(self.source))
            responses['/site/topics/deck.html'] = (200, doc.read_bytes())
            self.assertEqual(p.live_files(self.source)['live_outputs']['document'], 'current')
        with patch('matsugit.targets.resolve', return_value={'site_url': url+'/other'}):
            with self.assertRaises(Error):
                p.live_files(self.source)
        self.assertEqual(len(requests),8)

    def test_an_override_in_a_document_does_not_grant_a_network_destination(self):
        self.record(site_url='https://pages.example.invalid', source_path='topics/test.md',
                    ci_layout='topics', slides_url='https://other.invalid/slides.html',
                    document_url='https://pages.example.invalid/other-path/')
        with patch('matsugit.targets.resolve', return_value={'site_url':'https://pages.example.invalid'}):
            self.assertFalse(p.status(self.source)['checkable_outputs'])
            with self.assertRaises(Error):
                p.live_files(self.source)

    def test_receipt_is_private_and_local_read_never_calls_provider(self):
        with patch.object(p, 'api', side_effect=AssertionError('No network')):
            self.assertEqual(p.status(self.source)['stage'], 'local')
            self.record()
            self.assertEqual(p.status(self.source)['revision'], self.sha)
            self.assertEqual(p.receipt_path(self.source).stat().st_mode & 0o777, 0o600)
            self.assertNotIn(self.source.read_text(), p.receipt_path(self.source).read_text())
            link = self.root/'alias.md'; link.symlink_to(self.source)
            self.assertEqual(p.status(link)['revision'], self.sha)

    def test_gitlab_success_is_not_publication_and_failure_remains_distinct(self):
        self.record()
        for state, stage in [('success','pushed'),('running','building'),('failed','failed')]:
            with patch.object(p, 'api', return_value=[{'sha':self.sha,'ref':'main','status':state,'web_url':'https://git.example.invalid/pipeline/1'}]) as api:
                result = p.status(self.source, check=True)
            self.assertEqual(result['stage'], stage)
            self.assertEqual(result['pipeline_status'], state)
            # The pipeline is looked up by this revision (later optional lookups may follow).
            self.assertTrue(any(self.sha in call[0][2] for call in api.call_args_list))
            self.assertNotIn('Private synthetic draft', str(api.call_args))

    def test_gitlab_matching_environment_deployment_can_verify_revision(self):
        p.record(self.source, self.plan, self.sha, 'pages')
        for revision, environment, expected in [(self.sha,'pages','published'),('b'*40,'pages','pushed'),(self.sha,'other','pushed')]:
            with patch.object(p, 'api', side_effect=[[],[{'status':'success','sha':revision,'environment':{'name':environment}}]]):
                result = p.status(self.source, check=True)
            self.assertEqual(result['stage'], expected)

    def test_gitlab_first_deployment_does_not_hide_an_incomplete_pipeline(self):
        p.record(self.source, self.plan, self.sha, 'pages')
        for status, expected in [('running','building'),('failed','failed')]:
            results = [[dict(sha=self.sha, ref='main', status=status)],
                       [dict(status='success', sha=self.sha, environment=dict(name='pages'))], {}]
            with patch.object(p, 'api', side_effect=results):
                self.assertEqual(p.status(self.source, check=True)['stage'], expected)

    def test_per_file_checks_require_current_native_job_revision_and_source(self):
        source = 'matsugit-site/demo/source.md'
        key = hashlib.sha256(source.encode()).hexdigest()
        self.record(ci_layout='native', source_path=source, site_url='https://pages.example.invalid/')
        pipeline = [dict(id=23, sha=self.sha, ref='main', status='success')]
        job = dict(id=37, name='matsugit-pages', status='success', commit=dict(id=self.sha))
        report = dict(version=1, revision=self.sha, source_key=key, outputs={'document': 'c'*64, 'slides':'d'*64})
        for jobs, artifact, outcome in [
                ([job], report, report['outputs']),
                ([job], dict(report, revision='b'*40), None),
                ([job], dict(report, source_key='e'*64), None),
                ([job], dict(report, outputs={'document': 'c'*64, 'slides': 'bad'}), {'document': 'c'*64}),
                ([job], Error('No artifact'), None),
                ([dict(job, commit=dict(id='e'*40))], report, None),
                ([job, job], report, None)]:
            with patch.object(p, 'api', side_effect=[pipeline, jobs, artifact]) as provider:
                result = p.status(self.source, check=True)
            self.assertEqual(result.get('built_outputs'), outcome)
            self.assertEqual(result['stage'], 'pushed')  # A file check does not verify deployment.
            if outcome:
                self.assertTrue(provider.call_args.args[2].endswith('/jobs/37/artifacts/.matsugit-ci/reports/'+key+'.json'))
            self.assertNotIn(source, str(provider.call_args_list))
        self.record(ci_layout='custom', source_path=source, site_url='https://pages.example.invalid/')
        with patch.object(p, 'api', side_effect=[pipeline]) as provider:
            self.assertNotIn('built_outputs', p.status(self.source, check=True))
            self.assertEqual(provider.call_count, 1)

    def test_topics_use_only_verified_files_from_the_matching_build_phase(self):
        source = 'topics/sample/demo.md'
        self.record(ci_layout='topics', source_path=source, site_url='https://pages.example.invalid/')
        key = hashlib.sha256(source.encode()).hexdigest()
        docs = dict(id=7, name='pages_docs', status='success', commit=dict(id=self.sha))
        slides = dict(docs, id=8, name='pages_slides')
        both = {'document': 'a'*64, 'slides': 'b'*64}
        report = dict(version=3, sha=self.sha, verified_outputs={key: both}, pages=['Private build data'])
        for status, jobs, artifact, expected, job in [
                ('success', [docs, slides], report, both, 8),
                ('failed', [docs, dict(slides, status='failed')], report, {'document':'a'*64}, 7),
                ('failed', [docs, slides], report, both, 8),
                ('success', [slides], dict(report, sha='c'*40), None, 8),
                ('success', [slides], dict(report, verified_outputs={'other':both}), None, 8),
                ('success', [slides], dict(report, version=2), None, 8),
                ('success', [dict(slides, commit=dict(id='b'*40))], report, None, None)]:
            pipeline = [dict(id=17, sha=self.sha, ref='main', status=status)]
            with patch.object(p, 'api', side_effect=[pipeline, jobs, artifact]) as provider:
                result = p.status(self.source, check=True)
            self.assertEqual(result.get('built_outputs'), expected)
            self.assertEqual(result['stage'], 'failed' if status == 'failed' else 'pushed')
            self.assertNotIn('Private build data', str(result))
            if job:
                self.assertTrue(provider.call_args.args[2].endswith(f'/jobs/{job}/artifacts/.pages-build.json'))
            else:
                self.assertEqual(provider.call_count, 2)

    def test_github_checks_latest_deployment_not_historical_success(self):
        self.record(provider='github', project_url='https://github.com/example/docs')
        calls = [ {'workflow_runs':[{'head_sha':self.sha,'head_branch':'main','conclusion':'success'}]},
                  [{'id':123,'sha':self.sha,'environment':'github-pages'}], [{'state':'success','environment_url':'https://example.github.io/docs'}] ]
        with patch.object(p, 'api', side_effect=calls):
            self.assertEqual(p.status(self.source, check=True)['stage'], 'published')
        calls[1][0]['sha'] = 'b'*40
        with patch.object(p, 'api', side_effect=[*calls, {'status':'built','commit':'b'*40}]):
            result = p.status(self.source, check=True)
            self.assertEqual(result['stage'], 'pushed')
            self.assertEqual(result['deployed_revision'], 'b'*40)

    def test_status_failure_does_not_reuse_old_published_claim(self):
        value = self.record(); value.update(stage='published',deployed_revision=self.sha)
        p.store(self.source, value)
        with patch.object(p, 'api', side_effect=Error('No existing login')):
            result = p.status(self.source, check=True)
        self.assertEqual(result['stage'],'pushed')
        self.assertNotIn('deployed_revision',result)
        self.assertIn('No existing login',result['check_error'])

    def test_newer_push_wins_during_status_request(self):
        self.record()
        def query(*_):
            p.record(self.source,self.plan,'b'*40)
            return []
        with patch.object(p,'api',side_effect=query):
            self.assertEqual(p.status(self.source,check=True)['revision'],'b'*40)

    def test_failed_build_request_survives_reopen_until_pipeline_is_observed(self):
        self.record(deployment_error='The build tool is not installed.')
        self.assertEqual(p.status(self.source)['deployment_error'], 'The build tool is not installed.')
        with patch.object(p, 'api', side_effect=Error('No existing login')):
            self.assertIn('deployment_error', p.status(self.source, check=True))
        with patch.object(p, 'api', return_value=[{'sha': self.sha, 'ref': 'main', 'status': 'running'}]):
            result = p.status(self.source, check=True)
        self.assertEqual(result['stage'], 'building')
        self.assertNotIn('deployment_error', result)

    def test_failed_refresh_does_not_reuse_old_build_progress(self):
        value = self.record()
        value.update(stage='building', pipeline_id=3, build_step='slides')
        p.store(self.source, value)
        with patch.object(p, 'api', side_effect=Error('No existing login')):
            result = p.status(self.source, check=True)
        self.assertNotIn('pipeline_id', result)
        self.assertNotIn('build_step', result)

    def test_unsafe_links_and_corrupt_receipts_fail_closed(self):
        self.assertIsNone(p.safe_url('javascript:alert(1)'))
        self.assertIsNone(p.safe_url('https://user:password@example.invalid/'))
        with self.assertRaises(Error): p.record(self.source,self.plan,'not a commit')
        self.record(project_url='https://user:secret@example.invalid/team/docs')
        with patch.object(p,'api',side_effect=AssertionError('No network')):
            self.assertEqual(p.status(self.source,check=True)['stage'],'pushed')

    def test_pipeline_failure_is_retained_when_deployment_lookup_is_unavailable(self):
        self.record(provider='github', project_url='https://github.com/example/docs')
        with patch.object(p, 'api', side_effect=[{'workflow_runs':[{'head_sha':self.sha,'head_branch':'main','conclusion':'failure'}]}, Error('Deployment read denied')]):
            result = p.status(self.source,check=True)
        self.assertEqual(result['stage'],'failed')
        self.assertIn('denied',result['check_error'])

    def test_html_links_survive_pending_failed_and_unavailable_builds(self):
        result = self.record(ci_layout='topics', source_path='topics/road map/source.md', site_url='http://team.example.invalid/docs')
        expected = 'http://team.example.invalid/docs/topics/road%20map/source-slides.html'
        self.assertEqual(result['links']['slides'], expected)
        with patch.object(p, 'api', side_effect=Error('No existing login')):
            self.assertEqual(p.status(self.source, check=True)['links']['slides'], expected)
        with patch.object(p, 'api', return_value=[{'sha': self.sha, 'ref': 'main', 'status': 'failed'}]):
            result = p.status(self.source, check=True)
        self.assertEqual(result['stage'], 'failed')
        self.assertEqual(result['links']['slides'], expected)
        self.assertEqual(p.status(self.source)['links'], result['links'])

    def test_site_discovery_does_not_require_build_status_access(self):
        for provider, project, field in [('gitlab', 'https://git.example.invalid/team/docs', 'url'),
                                         ('github', 'https://github.com/team/docs', 'html_url')]:
            self.record(provider=provider, project_url=project, ci_layout='native', source_path='matsugit-site/deck/source.md')
            def query(_provider, _host, endpoint):
                if endpoint.endswith('/pages'):
                    return {field: 'http://team.example.invalid/docs'}
                raise Error('Build status read denied')
            with patch.object(p, 'api', side_effect=query):
                result = p.status(self.source, check=True)
            self.assertEqual(result['stage'], 'pushed')
            self.assertIn('denied', result['check_error'])
            self.assertEqual(result['links']['document'], 'http://team.example.invalid/docs/deck/index.html')
            with patch.object(p, 'api', side_effect=AssertionError('No network')):
                self.assertEqual(p.status(self.source)['links'], result['links'])

    def test_legacy_receipts_gain_local_links_only_for_the_same_project_and_branch(self):
        self.record()
        local = dict(mode='sync', project_url=self.plan['project_url'], branch='main', ci_layout='topics',
                     source_path='topics/deck.md', site_url='http://team.example.invalid/docs')
        with patch('matsugit.share.status', return_value=local), patch.object(p, 'api', side_effect=AssertionError('No network')):
            result = p.status(self.source)
        self.assertEqual(result['links']['slides'], 'http://team.example.invalid/docs/topics/deck-slides.html')
        for key, wrong in [('branch', 'other'), ('project_url', 'https://git.example.invalid/team/other')]:
            with patch('matsugit.share.status', return_value={**local, key: wrong}):
                self.assertNotIn('slides', p.status(self.source)['links'])


if __name__ == '__main__': unittest.main()
