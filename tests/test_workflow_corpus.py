"""Synthetic editing and rendering cases. No local examples or network access."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile

from matsugit import core, exports, preview, source
from matsugit.document import document
from matsugit.layout import slides


SHAPES = {
    'prose': 'First paragraph. [Evidence](#detail).\n\nAnother paragraph with **emphasis** and `inline_code`.',
    'table': '| Responsible | Timing | Remarks |\n|---|---|---|\n'
             '| Distribution group | Next month | Wait for revised shipment estimates. |\n'
             '| Customer support | Thursday | Confirm.<br>Notify. |',
    'matrix': '+----------------+-----------------+\n'
              '| Pilot milestones                 |\n'
              '+----------------+-----------------+\n'
              '| Planned        | Completed       |\n'
              '+================+=================+\n'
              '| Two            | One             |\n'
              '+----------------+-----------------+',
    'columns': ':::: columns\n#### Expected\n\nOne delivery.\n\n#### Observed\n\nTwo deliveries.\n::::',
    'metrics': ':::: metrics\n#### Cycle\n\n8 days\n\n#### Rework\n\n13%\n::::',
    'steps': '1. Collect inputs.\n2. Verify changes.\n3. Record the outcome.',
    'decision': ':::: decision\n#### Request\n\nApprove the test.\n\n#### Condition\n\nNo delays.\n::::',
    'bilingual': 'Regional team: \u05d1\u05d3\u05d9\u05e7\u05d4 (Q4).\n\n**Owner:** UK and EU.',
    'quote': '::: quotation\nOnly promise dates we can explain.\n:::',
    'timeline': ':::: timeline\n#### January\n\nCollect.\n\n#### April\n\nDecide.\n::::',
}


def example(shape, variant):
    """Vary syntax and presentation independently of the content shape."""
    title = 'Review' if variant != 6 else 'Review of a recommendation across four delivery regions'
    options = {1:'toc: false', 2:'document-collapsible: true', 3:'slide-title-page: false',
               4:'include-notes: true', 5:'publish-sources: true', 9:'slide-section-dividers: false'}
    more = {1:'\n::: takeaway\nConfirm first.\n:::\n',
            2:'\n#### Next action\n\nDouble-check the dates.\n',
            3:'\n---\n\nAdditional information.\n',
            4:'\n::: notes\nNotesOnly\n:::\n',
            5:'\n::: source\nCitationOnly\n:::\n',
            6:'\n### A body subheading\n\nAn explanation.\n',
            7:'\n~~~text\n## Literal title\n~~~\n',
            8:'\n::: agent-comment\nAnnotationOnly\n:::\n',
            9:'\n::: notes\nDo not split this section.\n:::\n'}
    text = (f'---\ntitle: Status\nslide-layout: structured\n{options.get(variant, "")}\n'
            'matsugit-views:\n  external: [detail/brief, main]\n---\n\n'
            f'## {title} {{#main}}\n### Review the results\n\n{SHAPES[shape]}\n{more.get(variant, "")}\n'
            f'## {"Review" if variant == 7 else "Evidence"} {{#detail}}\n### Confirm before shipping\n\n'
            'DetailOnly\n\n## Internal {#internal}\n\nInternalOnly\n\n'
            '<!-- matsugit:export-end -->\n\n## Draft\n\nScratchOnly\n')
    return text.replace('\n','\r\n') if variant == 9 else text


@unittest.skipUnless(shutil.which('quarto') or shutil.which('pandoc'), 'Pandoc required')
class WorkflowCorpus(unittest.TestCase):
    def test_document_and_deck_keep_the_selected_sections(self):
        pandoc = preview.pandoc_command('quarto') if shutil.which('quarto') else ['pandoc']
        for shape in SHAPES:
            for variant in range(10):
                with self.subTest(shape=shape, variant=variant):
                    md = example(shape, variant)
                    view = 'external' if variant%2 or variant in (4,8) else None
                    tree = source.read(md, 'markdown', pandoc, for_export=True, audience=view)
                    for deck, rendered in ((False, document(tree)), (True, slides(tree,md))):
                        ids = [b['c'][1][0] for b in rendered['blocks'] if b['t']=='Header' and b['c'][0]==2]
                        expected = ['detail','main'] if view else ['main','detail','internal']
                        if variant == 3 and deck:
                            expected.append('main-continuation-2')
                        self.assertEqual(ids, expected)
                        self.assertNotIn('ScratchOnly',str(rendered))
                        self.assertNotIn('AnnotationOnly',str(rendered))
                        for token in ['DetailOnly','InternalOnly']:
                            self.assertEqual(token in str(rendered),not view)
                        if view:
                            self.assertNotIn('NotesOnly', str(rendered))
                            self.assertNotIn('CitationOnly', str(rendered))

    @unittest.skipUnless(os.environ.get('MATSUGIT_CORPUS_EXPORT'), 'Opt-in actual Quarto and browser exports')
    def test_view_in_every_export_artifact(self):
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, {'MATSUGIT_CONFIG':tmp+'/empty.json'}):
            root = Path(tmp)
            md = root/'original.md'
            body = example('matrix',4).replace('InternalOnly','InternalOnly\n\n![Private](absent-file.png)')
            md.write_text(body)
            settings = core.config(md, {'theme':'default','audience':'external'})
            excluded = (b'InternalOnly', b'DetailOnly', b'ScratchOnly', b'NotesOnly', b'absent-file.png')
            for view in ('document', 'slides'):
                for kind in ('html', 'pdf'):
                    with self.subTest(view=view, kind=kind):
                        output = root / (view + '.' + kind)
                        exports.export_file(settings, kind, output, view=view)
                        if kind == 'pdf':
                            self.assertTrue(output.read_bytes().startswith(b'%PDF-'))
                            if not shutil.which('pdftotext'):
                                self.skipTest('Install pdftotext to inspect printed contents')
                            content = subprocess.check_output(['pdftotext', str(output), '-'], timeout=30)
                            content = b''.join(content.split())
                        else:
                            content = output.read_bytes()
                        self.assertIn(b'milestones', content)
                        for token in excluded:
                            self.assertNotIn(token, content)
                        self.assertEqual(md.read_text(), body)
            for kind in ('zip','pptx'):
                output = root/('external.'+kind)
                exports.export_file(settings,kind,output)
                with ZipFile(output) as files:
                    if kind == 'zip':
                        for name in ('index.html','slides.html','source.md','slides.qmd','render.qmd'):
                            self.assertIn(b'milestones', files.read(name),name)
                    else:
                        self.assertTrue(any(b'milestones' in files.read(n) for n in files.namelist()
                                            if n.startswith('ppt/slides/slide')))
                    for name in files.namelist():
                        content=files.read(name)
                        for token in excluded:
                            self.assertNotIn(token,content, name+' contains '+str(token))
                self.assertEqual(body,md.read_text())
