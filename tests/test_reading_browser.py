"""Check the structured fixture as a reading document, not a slide handout."""
import os
from pathlib import Path
import unittest
import importlib.util
import shutil
import subprocess
import sys
import tempfile


@unittest.skipUnless(shutil.which(os.environ.get('QUARTO', 'quarto')) and importlib.util.find_spec('playwright'),
                     'needs Quarto and a Playwright Chromium installation')
class ReadingTitleTests(unittest.TestCase):
    def test_document_title_outweighs_sections_on_screen_and_paper(self):
        from playwright.sync_api import sync_playwright
        source = Path(__file__).parent / 'fixtures/reading-title.md'
        with tempfile.TemporaryDirectory() as directory, sync_playwright() as p:
            chrome = os.environ.get('CHROME') or os.environ.get('PLAYWRIGHT_CHROMIUM_EXECUTABLE') or p.chromium.executable_path
            if not Path(chrome).is_file():
                self.skipTest('no Chromium installed')
            subprocess.run([sys.executable, '-m', 'matsugit', 'render', str(source),
                            '--theme', 'default', '--only', 'document', '--output', directory], check=True)
            browser = p.chromium.launch(executable_path=chrome)
            try:
                for width, media in ((1280, 'screen'), (390, 'screen'), (800, 'print')):
                    page = browser.new_page(viewport={'width':width,'height':800})
                    page.emulate_media(media=media)
                    page.goto((Path(directory)/'index.html').as_uri())
                    title = page.locator('#title-block-header h1.title')
                    section = page.locator('#field-guide > h1')
                    self.assertEqual(title.count(), 1)
                    size = '(el) => parseFloat(getComputedStyle(el).fontSize)'
                    self.assertGreaterEqual(title.evaluate(size) / section.evaluate(size), 1.27)
                    self.assertEqual(section.inner_text(), 'Field guide')
                    self.assertTrue(title.evaluate('(el) => el.scrollWidth <= el.clientWidth+1'))
                    page.close()
            finally:
                browser.close()


@unittest.skipUnless(os.environ.get('MATSUGIT_READING_OUTPUT'), 'Set rendered structured.md output')
class ReadingBrowserTests(unittest.TestCase):
    def test_continuous_reading_and_semantic_content(self):
        from playwright.sync_api import sync_playwright
        root = Path(os.environ['MATSUGIT_READING_OUTPUT'])
        with sync_playwright() as p:
            browser = p.chromium.launch(executable_path=os.environ['CHROME'])
            try:
                for width, height in ((1440, 900), (390, 844)):
                    page = browser.new_page(viewport={'width': width, 'height': height})
                    page.route('http*://**', lambda route: route.abort())
                    page.goto((root / 'index.html').as_uri())
                    page.wait_for_function('document.querySelector("svg.mermaid-js")')
                    main = page.locator('main')
                    self.assertEqual(main.locator('table').count(), 2)
                    self.assertEqual(main.locator('.takeaway').count(), 2)
                    self.assertEqual(main.locator('.reveal, .ff-handout-slide, .ff-content').count(), 0)
                    self.assertNotIn('slide-layout:', main.inner_text())
                    self.assertEqual(main.inner_text().count('A smaller, lighter claim'), 1)
                    self.assertIn('An unfinished outline heading', main.inner_text())
                    result = page.evaluate('''() => {
                      const main = document.querySelector('main');
                      const takeaways = [...main.querySelectorAll('.takeaway')];
                      return {
                        overflow: document.documentElement.scrollWidth > innerWidth + 2,
                        continuous: main.scrollHeight > innerHeight,
                        noClipping: [...main.querySelectorAll('.takeaway, .columns, .rows')].every(el =>
                          !['hidden','clip'].includes(getComputedStyle(el).overflowY)),
                        inFlow: takeaways.every(el => ['static','relative'].includes(getComputedStyle(el).position)),
                        afterEvidence: takeaways.every(el => !el.previousElementSibling ||
                          el.getBoundingClientRect().top >= el.previousElementSibling.getBoundingClientRect().bottom - 2)
                      };
                    }''')
                    self.assertFalse(result['overflow'], (width, result))
                    for key in ('continuous', 'noClipping', 'inFlow', 'afterEvidence'):
                        self.assertTrue(result[key], (width, key, result))
                    page.screenshot(path=str(root / f'reading-{width}.png'), full_page=True)
                    page.close()
            finally:
                browser.close()
