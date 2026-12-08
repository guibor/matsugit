"""Check actual column geometry in a rendered comparison, not the Markdown."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from matsugit import core, preview
SOURCE = """---
slide-layout: structured
slide-title-page: false
---

## Review options

::: data-table
| Feature | Basic | Standard | Extended |
|---|---|---|---|
| Import | Review the input and confirm the selected fields before accepting the batch. | Review every uploaded item and record the result for the team. | Apply a saved rule to each incoming item and review exceptions together. |
| Updates | Manual | Scheduled update with a summary of changes. | Run the update on demand and notify the operator when results are ready. |
:::

## Deliberate proportions

::: data-table
| Label | Detail |
|----------|------------------------------|
| One | A deliberately wide description column with enough content to trigger Pandoc's proportional widths for long rows. |
:::
"""

with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
    source = Path(tmp) / "sample.md"
    source.write_text(SOURCE)
    output = Path(tmp) / "out"
    subprocess.run([ROOT / "bin/matsugit", "render", source, "--only", "slides",
                    "--theme", os.getenv("MATSUGIT_WIDTH_THEME", "default"),
                    "--output", output], check=True)
    browser = pw.chromium.launch(executable_path=os.getenv("PLAYWRIGHT_CHROMIUM_EXECUTABLE"))
    page = browser.new_page()
    measure = """t=>({cols:[...t.tHead.rows[0].cells].map(c=>c.offsetWidth/t.offsetWidth),
        font:parseFloat(getComputedStyle(t.tBodies[0].rows[0].cells[0]).fontSize),
        clipped:[...t.querySelectorAll('th,td')].some(c=>c.scrollWidth>c.clientWidth+1)})"""
    preview_output = Path(tmp) / "preview"
    preview.render(core.config(source, {"theme": os.getenv("MATSUGIT_WIDTH_THEME", "default")}),
                   preview_output, SOURCE, "slides")
    for folder, width in ((output,1280), (output,800), (preview_output,1280), (preview_output,800)):
        page.set_viewport_size({"width":width, "height":720})
        page.goto((folder / "slides.html").as_uri())
        page.wait_for_function("window.Reveal?.isReady()")
        for index in (0, 1):
            page.evaluate("i=>Reveal.slide(i)", index)
            table = page.locator("section.present .data-table table")
            data = table.evaluate(measure)
            print(width, index, data, flush=True)
            cols = data["cols"]
            assert not data["clipped"], data
            if index == 0:
                assert all(.19 <= col <= .31 for col in cols) and data["font"] >= 20, data
            else:
                assert .20 <= cols[0] <= .30 and cols[1] > .68, data
    browser.close()
