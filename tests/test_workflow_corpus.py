"""Synthetic editing and rendering cases. No local examples or network access."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch
from xml.etree import ElementTree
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
        # Exercise all ten layouts in one real export per format. Reverse the
        # selected sections so falling back to the source order is observable.
        titles = [f'Area{i}' for i in reversed(range(len(SHAPES)))]
        ids = [title.lower() + ('/compact' if title == 'Area3' else '') for title in titles]
        sections = [f'## Area{i} {{#area{i}}}\n\n### The review of {shape}\n\n{sample}'
                    for i, (shape, sample) in enumerate(SHAPES.items())]
        sections[0] += '\n\n::: agent-comment\nAnnotationOnly\n:::'
        sections[3] += '\n\n::: notes\nNotesOnly\n:::'
        sections[4] += '\n\n::: source\nCitationOnly\n:::'
        sections.insert(5,'## Internal {#internal}\n\nInternalOnly\n\n![Private](absent-file.png)')
        sections.append('## Evidence {#detail}\n\n### PublicClaim\n\nDetailOnly\n\n::: takeaway\nPublicAction\n:::')
        sections.append('<!-- matsugit:export-end -->\n\n## Draft\n\nScratchOnly')
        body = ('---\ntitle: Report\nslide-layout: structured\ninclude-notes: true\npublish-sources: true\n'
                'document-collapsible: true\nmatsugit-views:\n  external: [detail/brief, ' +
                ', '.join(ids) + ']\n---\n\n' + '\n\n'.join(sections) + '\n')
        self.check_exports(body.replace('\n','\r\n').encode(), ['PublicClaim', 'PublicAction', *titles],
                           ['shipment', 'milestones', 'deliveries', 'Rework', 'Regional', 'January'])

    @unittest.skipUnless(os.environ.get('MATSUGIT_CORPUS_EXPORT_CASES'), 'Opt-in individual exports')
    def test_individual_exports(self):
        markers = {'prose': 'First paragraph', 'table': 'shipment', 'matrix': 'milestones',
                   'columns': 'deliveries', 'metrics': 'Rework', 'steps': 'Collect inputs',
                   'decision': 'Approve', 'bilingual': 'Regional', 'quote': 'promise dates',
                   'timeline': 'January'}
        self.assertEqual(markers.keys(), SHAPES.keys())
        requested = os.environ['MATSUGIT_CORPUS_EXPORT_CASES']
        count = 10 * len(SHAPES)
        cases = range(count) if requested == 'all' else [int(n) for n in requested.split(',')]
        for case in cases:
            self.assertIn(case, range(count))
            shape, variant = list(SHAPES)[case // 10], case % 10
            with self.subTest(case=case, shape=shape, variant=variant):
                self.check_exports(example(shape,variant).encode(),
                                   ['Confirm before shipping', 'Review the results', markers[shape]])

    def check_exports(self, original, ordered, required=()):
        excluded = (b'InternalOnly', b'DetailOnly', b'ScratchOnly', b'NotesOnly', b'absent-file.png',
                    b'AnnotationOnly', b'CitationOnly')

        def verify(content):
            compact = b''.join(content.split())
            for token in excluded:
                self.assertNotIn(token, compact, str(token))
            offset = 0
            for label in ordered:
                marker = ''.join(label.split()).encode()
                at = compact.find(marker, offset)
                self.assertGreaterEqual(at, 0, label + ' missing or out of order')
                offset = at + len(marker)
            for token in required:
                self.assertIn(token.encode(), compact, token)

        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, {'MATSUGIT_CONFIG':tmp+'/empty.json'}):
            root = Path(tmp)
            md = root/'original.md'
            md.write_bytes(original)
            settings = core.config(md, {'theme':'default','audience':'external'})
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
                        else:
                            content = output.read_bytes()
                        verify(content)
                        self.assertEqual(md.read_bytes(), original)
            for kind in ('zip','pptx'):
                output = root/('external.'+kind)
                exports.export_file(settings,kind,output)
                with ZipFile(output) as files:
                    if kind == 'zip':
                        for name in ('index.html','slides.html','source.md','slides.qmd','render.qmd'):
                            verify(files.read(name))
                    else:
                        slides_xml = [n for n in files.namelist() if n.startswith('ppt/slides/slide') and n.endswith('.xml')]
                        slides_xml.sort(key=lambda name: int(Path(name).stem[5:]))
                        text = ''.join(n.text or '' for name in slides_xml for n in ElementTree.fromstring(files.read(name)).iter()
                                       if n.tag.endswith('}t'))
                        verify(text.encode())
                    for name in files.namelist():
                        content=files.read(name)
                        for token in excluded:
                            self.assertNotIn(token,content, name+' contains '+str(token))
                self.assertEqual(original,md.read_bytes())
