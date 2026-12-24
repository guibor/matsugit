"""Render an unsaved editor snapshot; never write the original or publish."""
import contextlib
import json
import os
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from matsugit.core import config
from matsugit.preview import render


def main():
    request = json.load(sys.stdin)
    source = Path(request['path'])
    if source.suffix.lower() not in {'.md', '.markdown', '.qmd', '.org'}:
        raise ValueError('Unsupported document format')
    # A document's project settings may choose styling, never an executable.
    overrides = {'theme': request.get('theme'), 'quarto': os.environ.get('QUARTO', 'quarto'),
                 'audience': request.get('audience')}
    settings = config(source, overrides)
    with contextlib.redirect_stdout(sys.stderr):
        result = render(settings, Path(request['output']), request['text'],
                        request.get('format', 'document'), request.get('base'), reopen=request.get('reopen', False),
                        replay_base=request.get('replayBase'))
    print(json.dumps(result))


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
