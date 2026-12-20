import copy
import json
import shutil
import subprocess
import unittest
from pathlib import Path
from matsugit.layout import matrix_blocks, slides


@unittest.skipUnless(shutil.which('pandoc'), 'requires Pandoc')
class MatrixProjectionTests(unittest.TestCase):
    def test_short_labels_are_measured_only_for_automatic_columns(self):
        for rule, allowed in [('|---|---|---|', True), ('|----|-------|---------|', False)]:
            text = f'| Group | Team | Description |\n{rule}\n| **Group 3** | Local office | ' + 'delivery '*15 + '|\n'
            ast = json.loads(subprocess.check_output(['pandoc','-f','markdown','-t','json'], input=text,text=True))
            table = ast['blocks'][0]
            projected = matrix_blocks([copy.deepcopy(table)], text)[0]
            if allowed:
                self.assertEqual(projected['c'][0][1], ['ff-fit-table'])
                self.assertEqual(projected['c'][1], [table])
            else:
                self.assertEqual(projected, table)

    def test_width_consent_and_repeat_header(self):
        text = (Path(__file__).resolve().parents[1]/'skills/matsugit/assets/matrix-clinic.md').read_text()
        ast = json.loads(subprocess.check_output(['pandoc','-f','markdown','-t','json'], input=text,text=True))
        before = copy.deepcopy(ast)
        output = slides(ast,text)
        self.assertEqual(ast,before)
        self.assertEqual(sum(b['t']=='Header' for b in output['blocks']),5)
        wrapper = next(b for b in ast['blocks'] if b['t']=='Div' and 'content-table' in b['c'][0][1])
        table = wrapper['c'][1][0]
        raw = text.split('split-after="2"}\n')[1].split('\n:::')[0]
        self.assertIn('ff-prose-matrix',matrix_blocks([copy.deepcopy(table)],raw)[0]['c'][0][1])
        table['c'][2][0][1] = {'t':'ColWidth','c':.6}
        self.assertEqual(matrix_blocks([copy.deepcopy(table)],raw),[table])
