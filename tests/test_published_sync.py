import contextlib
import io
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from matsugit import publication, published_sync, source_ci, targets
from matsugit.cli import main
from matsugit.core import Error, config, git
from matsugit.git_sync import document_update


class PublishedCopyTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = root = Path(temp.name).resolve()
        for ctx in (patch.dict(os.environ, {'MATSUGIT_CONFIG':str(root / 'profile.json'),
                                            'MATSUGIT_PUBLICATION_STATE':str(root / 'receipts')}),
                    patch.object(source_ci, 'identity', return_value=('example.invalid', 'group/repo',
                                                                  'https://example.invalid/group/repo'))):
            ctx.start()
            self.addCleanup(ctx.stop)
        self.repo, self.remote = root / 'team', root / 'repo.git'
        git(root, 'init', '--bare', '-b', 'main', str(self.remote))
        git(root, 'clone', str(self.remote), str(self.repo))
        self.user(self.repo)
        (self.repo / 'scripts').mkdir()
        (self.repo / 'scripts/build_pages.py').touch()
        (self.repo / 'unrelated.md').write_text('Unrelated\n')
        git(self.repo, 'add', '.')
        git(self.repo, 'commit', '-m', 'Initial')
        git(self.repo, 'push', 'origin', 'main')
        self.source = root / 'report.md'
        (root / 'research.md').write_text('private')
        self.source.write_text('## Notes\n\nSee [background](research.md).\n\n## Scope\n\nOriginal scope.\n')
        targets.configure('docs', dict(repo=str(self.repo), provider='gitlab', build='ci', ci_layout='topics'), True)
        self.share()
        self.relative = 'topics/matsugit/report.md'
        self.other = root / 'other'
        git(root, 'clone', str(self.remote), str(self.other))
        self.user(self.other)

    def user(self, repo):
        git(repo, 'config', 'user.email', 'fixture@example.invalid')
        git(repo, 'config', 'user.name', 'Fixture')

    def share(self):
        with contextlib.redirect_stdout(io.StringIO()):
            return source_ci.publish_workspace(config(self.source, dict(command='publish')), confirmed=True)

    def change(self, replacement='Their scope.'):
        path = self.other / self.relative
        path.write_text(path.read_text().replace('Original scope.', replacement))
        git(self.other, 'commit', '-am', 'Change one passage')
        git(self.other, 'push', 'origin', 'main')

    def test_copy_is_not_rename_and_rename_keeps_address_and_identity(self):
        first = publication.saved(self.source)
        duplicate = self.root / 'copy.md'
        duplicate.write_bytes(self.source.read_bytes())
        self.assertFalse(publication.saved(duplicate))
        old = self.source
        self.source = old.rename(self.root / 'new name.md')
        self.assertEqual(publication.status(self.source)['document_id'], first['document_id'])
        self.source.write_text(self.source.read_text() + '\nNew wording.\n')
        targets.save({'default_publish_target':'different'})
        self.share()
        self.assertEqual(git(self.remote, 'ls-tree', '-r', '--name-only', 'main', '--', 'topics'), self.relative)
        self.assertEqual(publication.saved(self.source)['document_id'], first['document_id'])
        self.assertFalse(publication.saved(old))
        self.assertIn('New wording', git(self.remote, 'show', 'main:' + self.relative))

    def test_atomic_saves_followed_by_rename_preserve_binding_not_sent_status(self):
        first = publication.saved(self.source)
        for n in range(4):
            staging = self.root / 'saving.md'
            staging.write_text(self.source.read_text() + f'\nLocal edit {n}.\n')
            staging.replace(self.source)
            publication.status(self.source)
        self.assertEqual(len(list((self.root / 'receipts').glob('rename-*.json'))), 1)
        moved = self.source.rename(self.root / 'renamed.md')
        self.assertEqual(publication.saved(moved), first)
        self.assertFalse(publication.saved(self.source))
        self.assertNotIn('Local edit', git(self.remote, 'show', 'main:' + self.relative))
        moved.write_text('Newer, unobserved content.\n')
        self.assertFalse(publication.saved(moved.rename(self.root / 'mystery.md')))

    def test_pre_upgrade_copy_recovers_binding_but_never_an_in_place_document(self):
        old = publication.saved(self.source)
        for field in ('snapshot', 'document_id', 'slug'):
            old.pop(field)
        publication.store(self.source, old)
        published = self.repo / self.relative
        publication.store(published, old)
        self.assertNotIn('snapshot', publication.saved(published))
        self.change()
        checked = published_sync.review(self.source)
        self.assertEqual(checked['status'], 'updates-available')
        self.assertEqual(checked['id'], publication.saved(self.source)['document_id'])
        self.assertEqual(publication.saved(self.source)['slug'], 'report')

    def test_checkout_path_matches_only_one_named_target_with_recorded_ownership(self):
        old = dict(publication.saved(self.source), target=None)
        publication.store(self.source, old)
        targets.configure('second', dict(repo=str(self.repo), provider='gitlab', build='ci', ci_layout='topics'))
        self.assertIsNone(publication.saved(self.source)['target'])
        targets.save({'publish_targets':{'docs':targets.resolve('docs')}})
        publication.store(self.source, dict(old, source_path='unrelated.md'))
        self.assertIsNone(publication.saved(self.source)['target'])
        publication.store(self.source, old)
        self.assertEqual(publication.saved(self.source)['target'], 'docs')
        self.assertEqual(publication.saved(self.source)['document_id'], old['document_id'])

    def test_nonoverlap_keeps_private_links_and_sibling_index(self):
        self.change()
        self.assertTrue(document_update(self.source))
        (self.repo / 'unrelated.md').write_text('Local draft\n')
        git(self.repo, 'add', 'unrelated.md')
        self.source.write_text(self.source.read_text().replace('background', 'more detail'))
        old = self.source.read_text()
        checked = published_sync.review(self.source)
        self.assertEqual(checked['status'], 'updates-available')
        self.assertEqual(self.source.read_text(), old)
        before = git(self.remote, 'rev-parse', 'main')
        self.assertEqual(main(['sync', str(self.source), '--review', checked['fingerprint'], '--yes']), 0)
        self.assertFalse(document_update(self.source))
        self.assertEqual(git(self.remote, 'rev-parse', 'main'), before)
        self.assertEqual(self.source.read_text(), old.replace('Original scope.', 'Their scope.'))
        self.assertEqual(publication.receipt_path(self.source).with_suffix('.before-sync').read_text(), old)
        self.source = self.source.rename(self.root / 'renamed after sync.md')
        self.assertEqual(publication.saved(self.source)['document_id'], checked['id'])
        self.share()
        self.assertEqual(git(self.repo, 'diff', '--cached', '--name-only'), 'unrelated.md')
        shared = git(self.remote, 'show', 'main:' + self.relative)
        self.assertIn('Their scope.', shared)
        self.assertNotIn('research.md', shared)

    def test_same_line_requires_review_and_late_edits_invalidate_it(self):
        self.change()
        self.source.write_text(self.source.read_text().replace('Original scope.', 'My scope.'))
        checked = published_sync.review(self.source)
        before = self.source.read_bytes()
        conflict, = [p for p in published_sync.passages(checked) if 'local' in p]
        self.assertEqual(conflict, dict(base='Original scope.\n', local='My scope.\n', incoming='Their scope.\n'))
        with self.assertRaisesRegex(Error, 'same passage'):
            published_sync.apply(self.source, expected=checked['fingerprint'])
        self.assertEqual(self.source.read_bytes(), before)
        self.source.write_bytes(before + b'\nMore.\n')
        with self.assertRaisesRegex(Error, 'changed'):
            published_sync.apply(self.source, expected=checked['fingerprint'], text='stale')
        checked = published_sync.review(self.source)
        final = checked['local'].replace('My scope.', 'Our scope.')
        published_sync.apply(self.source, expected=checked['fingerprint'], text=final)
        self.assertEqual(self.source.read_text(), final)
        self.share()
        self.assertIn('Our scope.', git(self.remote, 'show', 'main:' + self.relative))

    def test_cannot_skip_remote_review_or_publish_after_remote_moves(self):
        self.change()
        with self.assertRaisesRegex(Error, 'remote changed'):
            self.share()
        checked = published_sync.review(self.source)
        git(self.other, 'rm', self.relative)
        git(self.other, 'commit', '-m', 'Remove page')
        git(self.other, 'push')
        with self.assertRaisesRegex(Error, 'moved or deleted'):
            published_sync.apply(self.source, expected=checked['fingerprint'])
        self.assertIn('Original scope.', self.source.read_text())
