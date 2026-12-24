import json
import os
import subprocess
import tempfile
import unittest
from unittest.mock import patch
from html import unescape
from pathlib import Path
from matsugit.export_boundary import revision_header


class RevisionHeaderTests(unittest.TestCase):
    @patch.dict(os.environ, MATSUGIT_PREVIOUS_DEPLOYED_REVISION='')
    def test_only_current_ids_and_only_with_confirmed_history(self):
        def parse(text):
            return {'blocks':[x for line in text.splitlines() for x in [
                {'t':'Header','c':[2,[line.split()[0],[],[]],[]]},{'t':'Plain','c':line}]]}

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            file = root/'a b.md'
            def git(*args):
                subprocess.run(['git', '-C', root, '-c', 'user.name=QA', '-c',
                                'user.email=local@invalid.test', *args], check=True, capture_output=True)
            def commit(text):
                file.write_text(text)
                git('add','--',file.name)
                git('commit','-m','update')
            git('init','-b','main')
            commit('method old-private-value\nnext same\nolder-title removed')
            live = subprocess.check_output(['git', '-C', root, 'rev-parse', 'HEAD'], text=True).strip()
            self.assertEqual(revision_header(root,file,parse),'')
            commit('method new-value\nnext same\nextra topic')
            meta = revision_header(root,file,parse)
            data = json.loads(unescape(meta.split('content="')[1].split('"')[0]))
            self.assertEqual(data,{'method':'updated','extra':'added'})
            self.assertNotIn('old',meta)
            self.assertNotIn('value',meta)
            commit('method new-value\nnext final\nextra topic')
            self.assertNotIn('method', revision_header(root,file,parse))
            with patch.dict(os.environ, MATSUGIT_PREVIOUS_DEPLOYED_REVISION=live):
                meta = revision_header(root,file,parse)
                self.assertIn('data-since="publication"', meta)
                self.assertNotIn(live, meta)
                self.assertEqual(json.loads(unescape(meta.split('content="')[1].split('"')[0])),
                                 {'method':'updated','next':'updated','extra':'added'})
            for bad in ('HEAD~1', '0'*40, live[:12], '--help'):
                with patch.dict(os.environ, MATSUGIT_PREVIOUS_DEPLOYED_REVISION=bad):
                    self.assertEqual(revision_header(root,file,parse),'')
            file.write_text('method unsent')
            self.assertEqual(revision_header(root,file,parse),'')
