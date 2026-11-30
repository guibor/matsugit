"""Use one native Markdown grid for every delivery format, without HTML input."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
import xml.etree.ElementTree as ET
import zipfile

from matsugit.core import config
from matsugit.exports import export_file

SOURCE = """## Coverage

+-------+---------------+
| Area  | Deliveries    |
|       +-------+-------+
|       | Plan  | Done  |
+=======+=======+=======+
| North | Alpha | 12    |
|       +-------+-------+
|       | Beta  | 18    |
+-------+-------+-------+
"""
QUARTO = os.environ.get('QUARTO', shutil.which('quarto'))


@unittest.skipUnless(QUARTO, 'Requires Quarto')
class GridExports(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.source = self.root / 'coverage.md'
        self.source.write_text(SOURCE)
        self.cfg = config(self.source, {'theme': 'default', 'quarto': QUARTO})

    def test_native_powerpoint_cells(self):
        out = self.root / 'slides.pptx'
        export_file(self.cfg, 'pptx', out)
        with zipfile.ZipFile(out) as archive:
            page = ET.fromstring(archive.read('ppt/slides/slide1.xml'))
        ns = '{http://schemas.openxmlformats.org/drawingml/2006/main}'
        rows = [r.findall(ns+'tc') for r in page.findall('.//'+ns+'tbl/'+ns+'tr')]
        self.assertEqual([len(r) for r in rows], [3, 3, 3, 3])
        self.assertEqual(rows[0][0].get('rowSpan'), '2')
        self.assertEqual(rows[1][0].get('vMerge'), '1')
        self.assertEqual(rows[0][1].get('gridSpan'), '2')
        self.assertEqual(rows[0][2].get('hMerge'), '1')
        self.assertEqual(rows[0][1].find('.//'+ns+'pPr').get('algn'),'ctr')
        self.assertEqual(rows[1][1].find('.//'+ns+'rPr').get('b'),'1')
        self.assertEqual(rows[2][0].get('rowSpan'), '2')
        self.assertEqual(rows[3][0].get('vMerge'), '1')
        self.assertEqual([t.text for t in page.iter(ns+'t') if t.text],
                         ['Coverage', 'Area', 'Deliveries', 'Plan', 'Done', 'North', 'Alpha', '12', 'Beta', '18'])
        self.assertEqual(self.source.read_text(), SOURCE)

    def test_html_and_zip_views(self):
        out = self.root / 'site.zip'
        export_file(self.cfg, 'zip', out)
        with zipfile.ZipFile(out) as archive:
            for view in ('index.html', 'slides.html'):
                html = archive.read(view).decode()
                for fragment in ('rowspan="2"', 'colspan="2"', 'Deliveries', 'Plan', 'Done', 'Beta'):
                    self.assertIn(fragment, html, view)
            if os.environ.get('MATSUGIT_PANDOC'):
                markdown = archive.read('source.md').decode()
                self.assertNotIn('<table', markdown)
                self.assertIn('+===', markdown)

    @unittest.skipUnless(os.environ.get('MATSUGIT_GRID_BROWSER'), 'Opt-in grouped-header geometry check')
    def test_group_label_covers_exactly_its_two_children(self):
        from playwright.sync_api import sync_playwright
        out = self.root / 'site.zip'
        export_file(self.cfg, 'zip', out)
        with zipfile.ZipFile(out) as archive:
            archive.extractall(self.root / 'site')
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            page = browser.new_page()
            for width in (390, 1280):
                page.set_viewport_size({'width':width,'height':850})
                for view in ('index.html','slides.html'):
                    page.goto((self.root / 'site' / view).as_uri())
                    group = page.get_by_role('columnheader', name='Deliveries')
                    group.wait_for()
                    stats = group.evaluate("""el=>{
                      const rows=el.closest('thead').rows, box=n=>n.getBoundingClientRect();
                      const [a,b]=Array.from(rows[1].cells,box), g=box(el);
                      return [rows.length,getComputedStyle(el).textAlign,Math.abs(g.left-a.left),
                              Math.abs(g.right-b.right),Math.abs(g.bottom-a.top),g.width];
                    }""")
                    self.assertEqual(stats[:2],[2,'center'],(width,view,stats))
                    self.assertTrue(all(d < 2 for d in stats[2:5]) and stats[5]>0,(width,view,stats))
            browser.close()

    @unittest.skipUnless(os.environ.get('MATSUGIT_TITLE_PDF') and shutil.which('pdftotext'), 'Opt-in PDF check')
    def test_pdf_keeps_text_once_per_cell(self):
        for view in ('document', 'slides'):
            out = self.root / (view+'.pdf')
            export_file(self.cfg, 'pdf', out, view=view)
            text = subprocess.check_output(['pdftotext', str(out), '-'], text=True)
            for word in ('Deliveries','Plan','Done','North','Alpha','Beta'):
                self.assertEqual(text.count(word), 1, (view, text))
