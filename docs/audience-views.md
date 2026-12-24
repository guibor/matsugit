# One draft, several audiences

Suppose a review contains a recommendation, an experiment and a long
appendix. A weekly briefing needs the result first and just the decision
after it. Keep all three sections in one Markdown file.

1. Open **Story**, then **Views**. Name the view and select its sections.
2. Reorder the selection. Choose **Full** for the complete section,
   **Compact** for tighter slide spacing, or **Brief** for just the heading,
   opening claim and first takeaway before a manual break. Brief needs a
   claim or takeaway. It does not generate a summary.
3. Preview the result before applying it. Saving the selection edits the
   draft, not the order of the original. Undo reverses that change.
4. In **Export**, verify the name and the included sections. Choose Document
   or Slides for HTML or PDF. ZIP includes both and projected Markdown.
   PowerPoint uses the slide projection.

The ordinary Markdown representation is:

```markdown
---
title: Pilot review
slide-layout: structured
matsugit-views:
  weekly: [experiment/brief, decision/compact]
---

## Decision {#decision}

Approve one more week of testing.

## Experiment {#experiment}
### The pilot met its target

Details and observations.

::: takeaway
Verify the result in a second cohort.
:::

## Appendix {#appendix}

Additional data.
```

For example, with the source above in `review.md`:

```sh
matsugit render review.md --audience weekly --output weekly-preview
matsugit export review.md --audience weekly --format pdf --view document --output weekly.pdf
```

Each entry names an explicit level-two heading ID. Include an ID once.
A missing, repeated or excluded section stops that export. Content above
the first section is not selected. A new section does not silently join an
existing view. Links to retained explicit headings and anchors stay clickable.
Links to omitted sections keep their visible labels but lose the destination.
The export boundary still applies. Presenter notes, source
blocks and review comments are omitted from named views. Check any included
metadata, links, images and attachments before sharing. A view is not a
security boundary or a way to redact confidential material.

**Share and Git publish the source, not the selected view.** To deliver
only the briefing, send the reviewed export instead. Named views currently
require Markdown. Without a selection the ordinary output is unchanged.

## When someone edits the shared copy

For a named source-CI project, keep editing the original at its usual path.
Open Share to review updates. Independent edits combine in the proposed
result. For overlaps, compare the passages and choose what to keep. Review
again if either side changed. Receiving updates does not push a new version.
The next Share sends your reviewed result. Do not move or copy the original
into the publishing checkout. If the shared file was deleted, renamed, or
its assets also changed, check that project first.

The private receipt belongs to this computer. A same-volume rename can
keep its address when the original path is gone and the file matches the
last local version Matsugit observed. Local saves and edits received from
the shared project do not count as a new push. A plain copy, a cross-volume
transfer or an unobserved edit is not enough evidence to bind a new path.

### What changed?

In a Pages build with history, **Find > Changes** lists added or edited
sections by their current titles. By default it compares the two latest
committed versions of this source, not two deployments. To compare against
the last successful publication, set `MATSUGIT_PREVIOUS_DEPLOYED_REVISION`
in CI to its full Git commit ID (a GitHub configuration variable or a
GitLab CI variable). Update that value after a successful deployment, not
on push. The commit must be an ancestor present in the checkout. If the
requested history is unavailable or no sections changed, the filter stays
hidden. The generated page does not include removed text or old titles.

### Is the shared file live?

**Check live files** is available for a named publishing target with a
configured `site_url`. From Emacs use `M-x matsugit-check-live` or run
`matsugit check-live review.md`. This check reads the published document
and slides separately, from the workspace machine. It does not save or
send local edits. It makes an explicit GET without login credentials,
cookies or redirects. It does not follow addresses supplied by a document.

When CI provides the expected file digest, the received bytes must match.
Otherwise a current Pages build can identify the last sent revision, source
and format from an opaque tag in the HTML. An old template or a sign-in
page may prevent verification. A newer revision can also differ even when
the text has not changed. These checks do not grant or infer reader access.
