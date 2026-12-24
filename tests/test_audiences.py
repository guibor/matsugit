import shutil
import tempfile
import unittest
from pathlib import Path

from matsugit import core, preview, source
from matsugit.layout import plain

SAMPLE = '''---
title: Trial
slide-layout: structured
publish-sources: true
include-notes: true
matsugit-views:
  leads: [results/brief, decision]
  full: [decision, results]
  dense: [results/compact, decision]
  error: [appendix]
  implicit: [excluded]
  repeated: [decision, decision]
---

Intro omitted.

## Decision {#decision}

Proceed? [More](#excluded)

::: notes
Hidden speaker notes
:::

::: source
Hidden citation
:::

## Excluded

![Not included](absent.png)

## Results {#results}
### Shift completed

Detailed body

::: takeaway
Delivery improved
:::

# Next chapter

Also omitted

<!-- matsugit:export-end -->

## Appendix {#appendix}

Local work only
'''


@unittest.skipUnless(shutil.which('quarto') or shutil.which('pandoc'),'Pandoc is required')
class AudienceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pandoc=preview.pandoc_command('quarto') if shutil.which('quarto') else ['pandoc']

    def test_order_and_reduced_detail(self):
        ast=source.read(SAMPLE,'markdown',self.pandoc,audience='leads')
        text=plain(ast['blocks'])
        self.assertLess(text.index('Results'),text.index('Decision'))
        for wanted in ['Shift completed','Delivery improved','Proceed?','More']:
            self.assertIn(wanted,text)
        for secret in ['Intro omitted','Hidden','Detailed body','Also omitted','Local work','absent.png','#excluded','matsugit-views']:
            self.assertNotIn(secret,str(ast))
        full=source.read(SAMPLE,'markdown',self.pandoc,audience='full')
        self.assertIn('Detailed body',plain(full['blocks']))
        dense=source.read(SAMPLE,'markdown',self.pandoc,audience='dense')
        self.assertIn('Detailed body',plain(dense['blocks']))
        self.assertEqual([b['c'][1][1] for b in dense['blocks']
                          if b['t']=='Header' and b['c'][0]==2], [['tight'],[]])
        self.assertNotIn('tight',str(full))
        original=source.read(SAMPLE,'markdown',self.pandoc)
        self.assertIn('Local work',plain(original['blocks']))
        self.assertIn('absent.png',str(original))

    def test_links_only_to_anchors_still_present_in_the_result(self):
        sample = SAMPLE.replace('Proceed?', 'Proceed? [1](#lab) [2](#private) [3](#results)')
        sample = sample.replace('Detailed body', '#### Evidence {#lab}\n\nDetailed body')
        sample = sample.replace('::: notes', '::: {#private .notes}')
        full = source.read(sample, 'markdown', self.pandoc, audience='full')
        brief = source.read(sample, 'markdown', self.pandoc, audience='leads')
        self.assertIn('#lab', str(full))
        self.assertNotIn('#lab', str(brief))
        for view in (full, brief):
            self.assertNotIn('#private', str(view))
            self.assertIn('#results', str(view))
            self.assertIn('1 2 3', plain(view['blocks']))

    def test_incomplete_view_does_not_fall_back_to_full_source(self):
        for name in ['implicit','error','not-found','repeated','../unsafe','']:
            with self.subTest(name=name), self.assertRaises(ValueError):
                source.read(SAMPLE,'markdown',self.pandoc,audience=name)
        for changed in [SAMPLE.replace('{#decision}',''), SAMPLE.replace('## Excluded','## Excluded {#decision}'),
                        SAMPLE.replace('### Shift completed','').replace('::: takeaway','::: notes')]:
            with self.assertRaises(ValueError):
                source.read(changed,'markdown',self.pandoc,audience='leads')

    def test_projection_precedes_attachments_and_source_download(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            file=root/'Report.md'
            file.write_text(SAMPLE)
            settings={'source':file,'source_root':root,'quarto':'quarto',
                      '_preview_pandoc':self.pandoc,'audience':'leads'}
            core.normalize(settings,root)
            public=(root/'source.md').read_text()
            self.assertTrue('Delivery improved' in public and 'Proceed?' in public)
            self.assertNotIn('Detailed body',public)
            self.assertNotIn('Hidden',public)
            self.assertFalse((root/'assets').exists())
            self.assertEqual(file.read_text(),SAMPLE)
