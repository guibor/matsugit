"""Play a synthetic, local video in both workspace views. No external media."""
import json
import os
from pathlib import Path
import subprocess
import tempfile

from playwright.sync_api import sync_playwright


def record(page, mime):
    return bytes(page.evaluate("""async mimeType => {
        if (!MediaRecorder.isTypeSupported(mimeType)) return [];
        const canvas = document.createElement('canvas');
        canvas.width = 1920; canvas.height = 1080;
        const ctx = canvas.getContext('2d'), chunks = [];
        const recorder = new MediaRecorder(canvas.captureStream(10), {mimeType});
        recorder.ondataavailable = e => chunks.push(e.data);
        const stopped = new Promise(resolve => recorder.onstop = resolve);
        recorder.start();
        for (let i = 0; i < 12; ++i) {
            ctx.fillStyle = i % 2 ? 'green' : 'blue';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        recorder.stop();
        await stopped;
        return Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer()));
    }""", mime))


def check(player):
    player.wait_for(state='visible', timeout=90000)
    result = player.evaluate("""async v => {
        v.muted = true;
        await v.play();
        await new Promise(resolve => setTimeout(resolve, 350));
        v.pause();
        const rect = v.getBoundingClientRect();
        const slide = v.closest('section.slide')?.getBoundingClientRect();
        return [v.controls, v.currentTime > 0, v.videoWidth === 1920,
                v.currentSrc.startsWith('data:video/'), rect.width <= innerWidth + 1,
                !slide || rect.bottom <= slide.top + 720 * Reveal.getScale() + 1];
    }""", timeout=10000)
    assert all(result), result


with tempfile.TemporaryDirectory(prefix='matsugit-video-') as tmp, sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get('PLAYWRIGHT_CHROMIUM_EXECUTABLE'))
    page = browser.new_page(viewport={'width': 1440, 'height': 950})
    root = Path(tmp)
    source = root / 'demo.md'
    clip = record(page, 'video/webm;codecs=vp8')
    assert clip
    (root / 'demo.webm').write_bytes(clip)
    mp4 = record(page, 'video/mp4;codecs=avc1.42001E')
    if mp4:
        (root / 'movie clip.mp4').write_bytes(mp4)
    original = ('---\nslide-layout: structured\nslide-title-page: false\n---\n\n'
                '## Playback\n\n![Demo](demo.webm)\n\n## Another clip\n\n'
                + ('{{< video "movie clip.mp4" >}}\n' if mp4 else '{{< video demo.webm >}}\n'))
    source.write_text(original)
    host = subprocess.Popen(['node', str(Path(__file__).with_name('browser-host.mjs'))],
        stdout=subprocess.PIPE, text=True, env=dict(os.environ, MATSUGIT_TEST_SOURCE=str(source),
        MATSUGIT_BROWSER_OPEN='0', MATSUGIT_BROWSER_IDLE_MS='5000', MATSUGIT_BROWSER_UNUSED_MS='10000',
        MATSUGIT_TEST_OPEN_OPTIONS='{"layout":"split","format":"slides","editor":"raw"}'))
    try:
        ready = json.loads(host.stdout.readline())
        page.goto(f'http://127.0.0.1:{ready["port"]}')
        frame = page.frames[1]
        preview = frame.frame_locator('#preview')
        button = preview.locator('section.present .matsugit-video-notice button').first
        button.click(timeout=90000)
        assert frame.locator('#browser-link').is_hidden()
        frame.locator('#browser-confirm').click()
        link = frame.locator('#browser-link')
        link.wait_for(state='visible', timeout=30000)
        local = browser.new_page(viewport={'width':1440, 'height':950})
        local.goto(link.get_attribute('href'))
        print('PASS: restricted host offers confirmed browser handoff', flush=True)
        frame = local.frames[1]
        preview = frame.frame_locator('#preview')
        check(preview.locator('section.present video').first)
        preview.locator('section.present video').first.evaluate('() => Reveal.slide(1)')
        check(preview.locator('section.present#another-clip video'))
        print('PASS: slide playback', flush=True)
        frame.locator('[data-format="document"]').click()
        check(preview.locator('main video').first)
        check(preview.locator('main video').nth(1))
        assert source.read_text() == original
        print('PASS: document playback, source unchanged; MP4:', bool(mp4))
    finally:
        host.terminate()
        host.wait(timeout=10)
        browser.close()
