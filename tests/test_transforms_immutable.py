"""One render path must never mutate the shared source tree of another view."""
from copy import deepcopy
from pathlib import Path
import unittest

from matsugit import canvas, charts, components, sugar
from matsugit.layout import div


class ImmutableTransforms(unittest.TestCase):
    def test_mapper_output_does_not_alias_input(self):
        para = {'t':'Para', 'c':[{'t':'Str','c':'Original'}]}
        columns = div(['columns'], [div(['column'], [para]), div(['column'], [deepcopy(para)])])
        columns['c'][0][2].append(['ratio', '2:1'])
        for transform in (sugar.blocks, components.prepare, lambda x: canvas.prepare(x, Path('.')),
                          lambda x: charts.prepare(x, Path('.'))):
            source = {'blocks':[deepcopy(para), deepcopy(columns), div(['assertion'], [deepcopy(para)])],
                      'meta':{}}
            before = deepcopy(source)
            mapped = transform(source)
            mapped['blocks'][0]['c'][0]['c'] = 'changed'
            mapped['blocks'][1]['c'][1][0]['c'][0][1].append('other')
            mapped['blocks'][2]['c'][0][1].append('other')
            self.assertEqual(source, before)
