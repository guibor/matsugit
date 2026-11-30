"""Exercise the exported reading grid, not a standalone stylesheet."""
import os
from pathlib import Path
import subprocess
import tempfile

from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[2]
with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
    source = Path(tmp) / "brief.md"
    source.write_text("## Results\n\nShort paragraph.\n\n| Unit | Status | Detail | Owner | Next | Due |\n"
                      "|---|---|---|---|---|---|\n"
                      "| A | `READY_FOR_INSPECTION` | `LONG_FIELD_IDENTIFIER` | "
                      "Several ordinary words that can wrap | `REQUIRES_FOLLOW_UP` | D |\n")
    output = Path(tmp) / "render"
    subprocess.run([root / "bin/matsugit", "render", source, "--only", "document",
                    "--theme", "default", "--output", output], check=True)
    browser = pw.chromium.launch(executable_path=os.getenv("PLAYWRIGHT_CHROMIUM_EXECUTABLE"))
    page = browser.new_page()
    widths = []
    for width in (390, 1440, 1920):
        page.set_viewport_size({"width": width, "height": 900})
        page.goto((output / "index.html").as_uri())
        assert page.locator(".matsugit-auto-columns table").count() == 1
        assert page.locator("main h2").first.evaluate("e=>getComputedStyle(e).fontSize") == "17px"
        if width == 390:
            box = page.locator(".matsugit-table-scroll")
            assert box.evaluate("b => {b.scrollLeft = 80; return b.scrollLeft > 0 && b.tabIndex === 0}")
            assert page.locator("td code").first.evaluate("e=>getComputedStyle(e).whiteSpace") == "nowrap"
            page.locator(".matsugit-pocket-outline summary").click()
            page.locator(".matsugit-pocket-outline a").first.click()
            assert page.url.endswith("#results")
        else:
            assert page.locator("#TOC").is_visible()
            table = page.locator("table")
            before = table.bounding_box()["width"]
            toggle = page.locator(".matsugit-desktop-outline summary")
            toggle.click()
            page.wait_for_selector("main > .matsugit-desktop-outline:not([open])")
            after = table.bounding_box()["width"]
            assert after > before + 120, (width, before, after)
            toggle.click()
            page.wait_for_selector("#quarto-margin-sidebar .matsugit-desktop-outline[open]")
            assert abs(table.bounding_box()["width"] - before) <= 1
            print(f"{width}px viewport: table {before:.0f} -> {after:.0f} -> {before:.0f}px")
        assert page.locator("td code").first.evaluate("e=>getComputedStyle(e).backgroundColor") == "rgba(0, 0, 0, 0)"
        assert page.evaluate("document.documentElement.scrollWidth") <= width
        assert 13 <= page.locator("main p").first.evaluate("p=>parseFloat(getComputedStyle(p).fontSize)") <= 15
        widths.append(page.locator("table").evaluate("t=>t.offsetWidth"))
    assert widths[1] > 900 and widths[2] - widths[1] > 300, widths
    source.write_text("---\ndocument-toc: false\n---\n\n" + source.read_text())
    output = Path(tmp) / "no-outline"
    subprocess.run([root / "bin/matsugit", "render", source, "--only", "document",
                    "--theme", "default", "--output", output], check=True)
    page.goto((output / "index.html").as_uri())
    assert not page.locator("#TOC, .matsugit-pocket-outline").count()
    assert page.locator(".matsugit-table-scroll").count() == 1
    source.write_text("| Workflow item | Responsible | Support | Notes |\n|---|---|---|---|\n"
                      "| Review incoming requests | Triage | Product | " + "A longer explanation of the decision. " * 12 + "|\n")
    output = Path(tmp) / "roles"
    subprocess.run([root / "bin/matsugit", "render", source, "--only", "document",
                    "--theme", "default", "--output", output], check=True)
    for width in (390, 740, 1280):
        page.set_viewport_size({"width":width,"height":900})
        page.goto((output / "index.html").as_uri())
        lines = page.get_by_role("columnheader", name="Responsible").evaluate("""th=>{
          const range=document.createRange(); range.selectNodeContents(th);
          return new Set([...range.getClientRects()].filter(r=>r.width).map(r=>r.top)).size;
        }""")
        assert lines == 1, (width, lines)
        assert page.evaluate("document.documentElement.scrollWidth") <= width
    source.write_text("| Capability | Standard | Premium |\n|---|---|---|\n"
                      "| Unprotected intersections | " + "Review the next decision. "*4 +
                      " | " + "Record both the diagnosis and the recommended action. "*8 + "|\n")
    output = Path(tmp) / "comparison"
    subprocess.run([root / "bin/matsugit", "render", source, "--only", "document",
                    "--theme", os.getenv("MATSUGIT_WIDTH_THEME","default"), "--output", output], check=True)
    for width in (390, 1120, 1440):
        page.set_viewport_size({"width":width,"height":900})
        page.goto((output / "index.html").as_uri())
        cells = page.locator("table.matsugit-comparison-table tbody tr").first
        sizes = cells.evaluate("""r => [...r.cells].map(c=>c.getBoundingClientRect().width)""")
        assert .19 <= sizes[0]/sum(sizes) <= .25 and abs(sizes[1]-sizes[2]) <= 2, (width,sizes)
        assert page.evaluate("document.documentElement.scrollWidth") <= width
    # Non-default Markdown separators survive in real published sources. No
    # comparison class is required for ordinary words to stay in one piece.
    source.write_text("| Responsibility | Owner | Notes |\n|-----|------|----------------|\n"
                      "| Interdepartmental coordination | Team | " + "Review all proposed changes together. " * 8 + "|\n")
    output = Path(tmp) / "explicit"
    subprocess.run([root / "bin/matsugit", "render", source, "--only", "document", "--output", output,
                    "--theme", os.getenv("MATSUGIT_WIDTH_THEME", "default")], check=True)
    for width in (390, 740, 1120):
        page.set_viewport_size({"width":width,"height":900})
        page.goto((output / "index.html").as_uri())
        word = page.locator("tbody td").first.evaluate("""td=>{
          const walker=document.createTreeWalker(td,NodeFilter.SHOW_TEXT);
          let node; while (node=walker.nextNode()) {
            let i=node.data.indexOf('Interdepartmental'); if(i<0) continue;
            const r=document.createRange();r.setStart(node,i);r.setEnd(node,i+17);
            return [...r.getClientRects()].filter(b=>b.width).map(b=>[b.left,b.right,td.getBoundingClientRect().right]);
          }
        }""")
        assert len(word)==1 and word[0][1]<=word[0][2]+1, (width,word)
        assert page.evaluate("document.documentElement.scrollWidth") <= width
    browser.close()
