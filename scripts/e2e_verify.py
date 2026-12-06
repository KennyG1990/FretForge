#!/usr/bin/env python3
"""Real-browser Playwright verification for FretForge (offline, AudioWorklet+WASM, negative paths, screenshots)."""

import json
import os
import pathlib
import re
import subprocess
import sys
import time
import urllib.request
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
WEB_DIR = ROOT / "apps" / "web"
FIXTURES = ROOT / "fixtures" / "v1"
EVIDENCE_DIR = ROOT / "evidence"
SHOTS_DIR = EVIDENCE_DIR / "screenshots"
CHROME_PATH = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
E2E_PORT = 4179
BASE_URL = f"http://127.0.0.1:{E2E_PORT}"


def wait_for_server(url: str, proc: subprocess.Popen, timeout_s: float = 20.0) -> None:
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        if proc.poll() is not None:
            out = proc.stdout.read().decode("utf-8", errors="replace") if proc.stdout else ""
            raise RuntimeError(f"Preview server exited early ({proc.returncode}): {out}")
        try:
            with opener.open(url, timeout=2) as resp:
                if resp.status == 200:
                    return
        except Exception:
            time.sleep(0.2)
    raise RuntimeError(f"Preview server did not become ready at {url}")


def kill_proc_tree(proc: subprocess.Popen) -> None:
    try:
        subprocess.run(
            ["taskkill", "/F", "/T", "/PID", str(proc.pid)],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=False,
        )
    except Exception:
        proc.kill()


def complete_onboarding(page) -> None:
    page.wait_for_selector('[data-testid="onboarding-continue-btn"]')
    page.click('[data-testid="onboarding-continue-btn"]')
    page.wait_for_selector('[data-testid="learn-screen"]')


def attach_guards(page, external_reqs: list, console_errors: list, page_errors: list):
    def on_req(req):
        url = req.url
        if not (
            url.startswith(f"http://127.0.0.1:{E2E_PORT}")
            or url.startswith(f"http://localhost:{E2E_PORT}")
            or url.startswith("data:")
            or url.startswith("blob:")
        ):
            external_reqs.append(url)

    page.on("request", on_req)
    page.on("console", lambda msg: console_errors.append(msg.text) if msg.type == "error" else None)
    page.on("pageerror", lambda err: page_errors.append(str(err)))


def main() -> int:
    for k in ("http_proxy", "https_proxy", "HTTP_PROXY", "HTTPS_PROXY"):
        os.environ.pop(k, None)
    EVIDENCE_DIR.mkdir(parents=True, exist_ok=True)
    SHOTS_DIR.mkdir(parents=True, exist_ok=True)

    if not os.path.exists(CHROME_PATH):
        raise SystemExit(f"Chrome binary missing at {CHROME_PATH}")

    e2_wav = str((FIXTURES / "e2_open.wav").resolve())
    silence_wav = str((FIXTURES / "silence.wav").resolve())
    riff_wav = str((FIXTURES / "first_riff.wav").resolve())
    full_band_wav = str((FIXTURES / "full_band_solo.wav").resolve())
    assert os.path.exists(e2_wav), f"Missing fixture {e2_wav}"
    assert os.path.exists(silence_wav), f"Missing fixture {silence_wav}"
    assert os.path.exists(riff_wav), f"Missing fixture {riff_wav}"
    assert os.path.exists(full_band_wav), f"Missing fixture {full_band_wav}"

    # Start vite preview directly via node (no npx proxy delay) and guarantee teardown
    vite_js = str(WEB_DIR / "node_modules" / "vite" / "bin" / "vite.js")
    server = subprocess.Popen(
        ["node", vite_js, "preview", "--host", "127.0.0.1", "--port", str(E2E_PORT), "--strictPort"],
        cwd=str(WEB_DIR),
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
    )

    report: dict = {
        "suite": "fretforge-browser-e2e",
        "base_url": BASE_URL,
        "audits": {},
        "screenshots": [],
        "external_requests": [],
        "console_errors": [],
        "page_errors": [],
        "all_passed": False,
    }

    try:
        wait_for_server(BASE_URL, server)

        with sync_playwright() as p:
            external_reqs: list[str] = []
            console_errors: list[str] = []
            page_errors: list[str] = []

            # =========================================================
            # AUDIT 1 & 2 & 5: Real Chrome AudioWorklet + WASM with e2_open.wav
            # =========================================================
            browser_e2 = p.chromium.launch(
                executable_path=CHROME_PATH,
                headless=True,
                args=[
                    "--use-fake-ui-for-media-stream",
                    "--use-fake-device-for-media-stream",
                    f"--use-file-for-fake-audio-capture={e2_wav}",
                    "--autoplay-policy=no-user-gesture-required",
                ],
            )
            ctx_e2 = browser_e2.new_context(
                viewport={"width": 1280, "height": 800},
                permissions=["microphone"],
            )
            page = ctx_e2.new_page()
            attach_guards(page, external_reqs, console_errors, page_errors)
            page.goto(BASE_URL, wait_until="networkidle")
            complete_onboarding(page)

            # Screenshot 1: Learn desktop
            shot1 = str(SHOTS_DIR / "01-learn-desktop.png")
            page.screenshot(path=shot1, full_page=True)
            report["screenshots"].append(shot1)

            # Audit 2: Live WASM Tuner detects E2 from e2_open.wav
            page.click('[data-testid="open-tuner-shortcut"]')
            page.wait_for_selector('[data-testid="tuner-screen"]')
            page.click('[data-testid="tuner-start-mic"]')
            page.wait_for_function(
                """() => {
                    const badge = document.querySelector('[data-testid="tuner-status-badge"]');
                    const pill = document.querySelector('[data-testid="mic-status-pill"]');
                    return badge && badge.textContent && badge.textContent.includes('In Tune')
                        && pill && pill.textContent && pill.textContent.includes('Mic Live');
                }""",
                timeout=8000,
            )
            tuner_badge = page.text_content('[data-testid="tuner-status-badge"]') or ""
            tuner_cents = page.text_content('[data-testid="tuner-cents-readout"]') or ""
            mic_pill = page.text_content('[data-testid="mic-status-pill"]') or ""
            shot2 = str(SHOTS_DIR / "02-tuner-e2-intune.png")
            page.screenshot(path=shot2, full_page=True)
            report["screenshots"].append(shot2)

            report["audits"]["live_wasm_tuner_e2"] = {
                "passed": ("In Tune" in tuner_badge) and ("Mic Live" in mic_pill),
                "badge": tuner_badge,
                "cents_readout": tuner_cents,
                "mic_pill": mic_pill,
            }

            # Stop mic cleanly before testing lesson step advance
            page.click('[data-testid="header-mic-toggle"]')

            # Audit 5: Live WASM advances Lesson L01 Step 2 (Open E2 -> Open A2), plus checkpoint reload
            page.click('[data-testid="nav-learn"]')
            page.click('[data-testid="start-L01-posture-tuning"]')
            page.wait_for_selector('[data-testid="lesson-screen"]')
            page.click('[data-testid="lesson-to-demo-btn"]')  # Explain step 1 -> practice
            page.click('[data-testid="explain-ack-btn"]')     # Complete step 1 -> Step 2 Explain
            page.click('[data-testid="lesson-to-demo-btn"]')  # Step 2 Explain -> Demo
            page.click('[data-testid="lesson-start-practice-btn"]')  # Step 2 Practice (target 1: Open E2)
            page.wait_for_selector('[data-testid="practice-start-mic-btn"]')
            page.click('[data-testid="practice-start-mic-btn"]')

            # Real WASM note onset confirmation should match Open E2 and advance cursor to Open A2 (2 of 2)
            page.wait_for_function(
                """() => {
                    const h3 = document.querySelector('[data-testid="lesson-phase-practice"] h3');
                    return h3 && h3.textContent && h3.textContent.includes('Open A2');
                }""",
                timeout=8000,
            )
            heading_after_e2 = page.text_content('[data-testid="lesson-phase-practice"] h3') or ""

            # Reload and verify checkpoint resume appears on Learn
            page.reload(wait_until="networkidle")
            page.wait_for_selector('[data-testid="continue-lesson-btn"]')
            continue_label = page.text_content('[data-testid="continue-lesson-btn"]') or ""

            # Tools -> Lesson Schema Authoring negative & positive check
            page.click('[data-testid="nav-tools"]')
            page.click('[data-testid="tools-tab-authoring"]')
            page.fill('[data-testid="authoring-textarea"]', '{"schemaVersion":"9.9.9"}')
            page.click('[data-testid="authoring-validate-btn"]')
            bad_schema_msg = page.text_content('[data-testid="authoring-result"]') or ""

            # Screenshot 6 + Settings accessibility + left-handed vs tab order check
            page.click('[data-testid="nav-settings"]')
            page.select_option('[data-testid="settings-handedness-select"]', "left")
            page.select_option('[data-testid="settings-textscale-select"]', "1.3")
            shot6 = str(SHOTS_DIR / "06-settings-lefthand-largetext.png")
            page.screenshot(path=shot6, full_page=True)
            report["screenshots"].append(shot6)

            # Verify left-handed fretboard mirrored while TabHighway stays e-B-G-D-A-E
            page.click('[data-testid="nav-chords"]')
            nut_x = float(page.get_attribute('[data-testid="fretboard-svg"]', "data-nut-x") or "0")
            handed_attr = page.get_attribute('[data-testid="fretboard-svg"]', "data-handedness")

            # Export + Reset check
            page.click('[data-testid="nav-settings"]')
            page.click('[data-testid="settings-export-btn"]')
            exported_text = page.input_value('[data-testid="settings-backup-textarea"]')
            page.click('[data-testid="settings-reset-btn"]')
            page.click('[data-testid="settings-reset-confirm-btn"]')
            page.wait_for_selector('[data-testid="onboarding-view"]')

            report["audits"]["lesson_wasm_persistence_settings"] = {
                "passed": (
                    "Open A2" in heading_after_e2
                    and "Resume Lesson" in continue_label
                    and "schemaVersion" in bad_schema_msg
                    and handed_attr == "left"
                    and nut_x > 500
                    and '"schemaVersion": 1' in exported_text
                ),
                "heading_after_e2": heading_after_e2,
                "continue_label": continue_label,
                "bad_schema_msg": bad_schema_msg,
                "left_handed_nut_x": nut_x,
            }
            browser_e2.close()

            # =========================================================
            # AUDIT 3: Negative Silence (silence.wav) -> 0 credited progress
            # =========================================================
            browser_sil = p.chromium.launch(
                executable_path=CHROME_PATH,
                headless=True,
                args=[
                    "--use-fake-ui-for-media-stream",
                    "--use-fake-device-for-media-stream",
                    f"--use-file-for-fake-audio-capture={silence_wav}",
                    "--autoplay-policy=no-user-gesture-required",
                ],
            )
            ctx_sil = browser_sil.new_context(
                viewport={"width": 1280, "height": 800},
                permissions=["microphone"],
            )
            page_sil = ctx_sil.new_page()
            attach_guards(page_sil, external_reqs, console_errors, page_errors)
            page_sil.goto(BASE_URL, wait_until="networkidle")
            complete_onboarding(page_sil)
            page_sil.click('[data-testid="start-L01-posture-tuning"]')
            page_sil.click('[data-testid="lesson-to-demo-btn"]')
            page_sil.click('[data-testid="explain-ack-btn"]')
            page_sil.click('[data-testid="lesson-to-demo-btn"]')
            page_sil.click('[data-testid="lesson-start-practice-btn"]')
            page_sil.click('[data-testid="practice-start-mic-btn"]')
            page_sil.wait_for_timeout(3000)
            heading_silence = page_sil.text_content('[data-testid="lesson-phase-practice"] h3') or ""
            banner_silence = page_sil.text_content('[data-testid="feedback-banner"]') or ""
            report["audits"]["negative_silence_no_credit"] = {
                "passed": ("Open E2 (1 of 2)" in heading_silence) and ("Matched" not in banner_silence),
                "heading_after_3s": heading_silence,
                "banner": banner_silence,
            }
            browser_sil.close()

            # =========================================================
            # AUDIT 4: Negative Permission Denied -> zero crash + preview works
            # =========================================================
            browser_den = p.chromium.launch(executable_path=CHROME_PATH, headless=True)
            ctx_den = browser_den.new_context(viewport={"width": 1280, "height": 800}, permissions=[])
            page_den = ctx_den.new_page()
            attach_guards(page_den, external_reqs, console_errors, page_errors)
            # Explicitly simulate browser prompt denial reliably across headless/headful configs
            page_den.add_init_script("""
                if (navigator.mediaDevices) {
                    navigator.mediaDevices.getUserMedia = () =>
                        Promise.reject(new DOMException("Permission denied by test policy", "NotAllowedError"));
                }
            """)
            page_den.goto(BASE_URL, wait_until="networkidle")
            complete_onboarding(page_den)
            page_den.click('[data-testid="open-tuner-shortcut"]')
            page_den.click('[data-testid="tuner-start-mic"]')
            page_den.wait_for_selector('[data-testid="tuner-mic-error"]')
            denied_text = page_den.text_content('[data-testid="tuner-mic-error"]') or ""
            denied_pill = page_den.text_content('[data-testid="mic-status-pill"]') or ""
            page_den.click('[data-testid="nav-songs"]')
            songs_visible = page_den.is_visible('[data-testid="songs-screen"]')
            report["audits"]["negative_permission_denied"] = {
                "passed": ("denied" in denied_text.lower()) and ("Denied" in denied_pill) and songs_visible,
                "error_text": denied_text,
                "mic_pill": denied_pill,
                "browse_still_works": songs_visible,
            }
            browser_den.close()

            # =========================================================
            # VISUAL SCREENSHOTS 03, 04 (Landscape 844x390), 05 (Portrait 390x844)
            # =========================================================
            browser_vis = p.chromium.launch(executable_path=CHROME_PATH, headless=True)
            ctx_vis = browser_vis.new_context(viewport={"width": 1280, "height": 800})
            page_vis = ctx_vis.new_page()
            attach_guards(page_vis, external_reqs, console_errors, page_errors)
            page_vis.goto(BASE_URL, wait_until="networkidle")
            complete_onboarding(page_vis)

            # Seed L01..L04 completion in screenshot-only context so L05 Em lesson is unlocked for visual inspection
            page_vis.evaluate("""() => {
                const raw = JSON.parse(localStorage.getItem("fretforge.profile.v1"));
                raw.completedLessonIds = ["L01-posture-tuning", "L02-open-strings-walk", "L03-first-frets", "L04-first-riff-highway"];
                localStorage.setItem("fretforge.profile.v1", JSON.stringify(raw));
            }""")
            page_vis.reload(wait_until="networkidle")

            # Shot 3: L05 Em static chord lesson
            page_vis.click('[data-testid="start-L05-first-chord-em"]')
            page_vis.click('[data-testid="lesson-to-demo-btn"]')
            page_vis.click('[data-testid="lesson-start-practice-btn"]')
            page_vis.wait_for_selector('[data-testid="fretboard-svg"]')
            shot3 = str(SHOTS_DIR / "03-lesson-chord-em.png")
            page_vis.screenshot(path=shot3, full_page=True)
            report["screenshots"].append(shot3)
            page_vis.click('[data-testid="lesson-exit-btn"]')

            # Shot 4: Mobile Landscape 844x390 Timed Tab Highway (L04)
            page_vis.set_viewport_size({"width": 844, "height": 390})
            page_vis.click('[data-testid="start-L04-first-riff-highway"]')
            page_vis.click('[data-testid="lesson-to-demo-btn"]')
            page_vis.click('[data-testid="lesson-start-practice-btn"]')
            page_vis.wait_for_selector('[data-testid="tab-highway-svg"]')
            lane_labels = [
                page_vis.text_content(f'[data-testid="tab-lane-label-{i}"]') for i in range(6)
            ]
            shot4 = str(SHOTS_DIR / "04-tab-highway-landscape.png")
            page_vis.screenshot(path=shot4, full_page=False)
            report["screenshots"].append(shot4)
            page_vis.click('[data-testid="lesson-exit-btn"]')

            # Shot 5: Mobile Portrait 390x844 Learn screen
            page_vis.set_viewport_size({"width": 390, "height": 844})
            page_vis.wait_for_selector('[data-testid="learn-screen"]')
            shot5 = str(SHOTS_DIR / "05-learn-portrait-mobile.png")
            page_vis.screenshot(path=shot5, full_page=False)
            report["screenshots"].append(shot5)

            report["audits"]["tab_lane_order_e_to_E"] = {
                "passed": lane_labels == ["e", "B", "G", "D", "A", "E"],
                "labels": lane_labels,
            }
            browser_vis.close()

            # =========================================================
            # AUDITS 6, 7, 8: FF-15 Import Studio (Audio -> Tab, Silence Negative, ASCII Tab + Editor)
            # =========================================================
            browser_imp = p.chromium.launch(
                executable_path=CHROME_PATH,
                headless=True,
                args=["--autoplay-policy=no-user-gesture-required"],
            )
            ctx_imp = browser_imp.new_context(viewport={"width": 1280, "height": 800})
            page_imp = ctx_imp.new_page()
            attach_guards(page_imp, external_reqs, console_errors, page_errors)
            page_imp.goto(BASE_URL, wait_until="networkidle")
            complete_onboarding(page_imp)

            # Audit 6: Upload WAV -> Rust WASM full-song transcription -> Save -> Reload persistence
            page_imp.click('[data-testid="nav-import"]')
            page_imp.wait_for_selector('[data-testid="import-studio-screen"]')
            page_imp.set_input_files('[data-testid="import-audio-input"]', riff_wav)
            page_imp.select_option('[data-testid="import-audio-mode-select"]', "notes")
            page_imp.click('[data-testid="import-audio-run-btn"]')
            page_imp.wait_for_selector('[data-testid="tab-event-editor"]', timeout=10000)
            audio_status = page_imp.text_content('[data-testid="import-status-msg"]') or ""
            editor_heading = page_imp.text_content('[data-testid="tab-event-editor"]') or ""
            backing_btn_present = page_imp.is_visible('[data-testid="highway-backing-toggle"]')
            shot7 = str(SHOTS_DIR / "07-import-audio-to-tab.png")
            page_imp.screenshot(path=shot7, full_page=True)
            report["screenshots"].append(shot7)

            page_imp.click('[data-testid="import-save-song-btn"]')
            page_imp.wait_for_selector('[data-testid="songs-screen"]')
            page_imp.reload(wait_until="networkidle")
            page_imp.click('[data-testid="nav-songs"]')
            songs_text = page_imp.text_content('[data-testid="songs-screen"]') or ""
            report["audits"]["import_audio_wav_to_tab"] = {
                "passed": (
                    "events" in audio_status
                    and "EDITABLE TAB EVENTS" in editor_heading
                    and backing_btn_present
                    and "first_riff" in songs_text
                ),
                "status_msg": audio_status,
                "backing_toggle_visible": backing_btn_present,
                "persisted_in_songs": "first_riff" in songs_text,
            }

            # Audit 7: Negative silence.wav upload -> 0 events
            page_imp.click('[data-testid="nav-import"]')
            page_imp.set_input_files('[data-testid="import-audio-input"]', silence_wav)
            page_imp.select_option('[data-testid="import-audio-mode-select"]', "hybrid")
            page_imp.click('[data-testid="import-audio-run-btn"]')
            page_imp.wait_for_function(
                """() => {
                    const el = document.querySelector('[data-testid="import-status-msg"]');
                    return el && el.textContent && el.textContent.includes('no confident');
                }""",
                timeout=8000,
            )
            silence_status = page_imp.text_content('[data-testid="import-status-msg"]') or ""
            editor_after_sil = page_imp.is_visible('[data-testid="tab-event-editor"]')
            report["audits"]["import_audio_silence_negative"] = {
                "passed": ("no confident" in silence_status.lower()) and (not editor_after_sil),
                "status_msg": silence_status,
                "editor_visible": editor_after_sil,
            }

            # Audit 8: ASCII Tab Paste -> Audible Guide TabHighway + Editor
            page_imp.click('[data-testid="import-tab-ascii"]')
            page_imp.click('[data-testid="import-ascii-example-btn"]')
            page_imp.click('[data-testid="import-ascii-convert-btn"]')
            page_imp.wait_for_selector('[data-testid="tab-highway-svg"]')
            guide_btn_text = page_imp.text_content('[data-testid="highway-guide-toggle"]') or ""
            shot8 = str(SHOTS_DIR / "08-import-ascii-tab-editor.png")
            page_imp.screenshot(path=shot8, full_page=True)
            report["screenshots"].append(shot8)
            report["audits"]["import_ascii_tab_playable"] = {
                "passed": ("Guide Sound: On" in guide_btn_text) and page_imp.is_visible('[data-testid="tab-event-editor"]'),
                "guide_button": guide_btn_text,
            }

            # Audit 9: Songs -> Speed 0-100% slider, Volume 0-100% slider, Tab + Notation switch, MusicXML export
            page_imp.click('[data-testid="nav-songs"]')
            page_imp.wait_for_selector('[data-testid="song-freeplay-song-iron-porch"]')
            page_imp.click('[data-testid="song-freeplay-song-iron-porch"]')
            page_imp.wait_for_selector('[data-testid="highway-speed-slider"]')
            speed_min = page_imp.get_attribute('[data-testid="highway-speed-slider"]', "min")
            speed_max = page_imp.get_attribute('[data-testid="highway-speed-slider"]', "max")
            page_imp.fill('[data-testid="highway-speed-slider"]', "0")
            speed_zero_txt = page_imp.text_content('[data-testid="highway-speed-readout"]') or ""
            page_imp.fill('[data-testid="highway-speed-slider"]', "65")
            speed_65_txt = page_imp.text_content('[data-testid="highway-speed-readout"]') or ""
            page_imp.fill('[data-testid="highway-volume-slider"]', "40")
            vol_40_txt = page_imp.text_content('[data-testid="highway-volume-readout"]') or ""

            both_visible = page_imp.is_visible('[data-testid="tab-highway-svg"]') and page_imp.is_visible('[data-testid="staff-notation-svg"]')
            page_imp.click('[data-testid="view-mode-notation"]')
            notation_only_ok = page_imp.is_visible('[data-testid="staff-notation-svg"]') and (not page_imp.is_visible('[data-testid="tab-highway-svg"]'))
            page_imp.click('[data-testid="view-mode-both"]')
            xml_btn_visible = page_imp.is_visible('[data-testid="export-musicxml-btn"]')
            shot9 = str(SHOTS_DIR / "09-songs-notation-controls.png")
            page_imp.screenshot(path=shot9, full_page=True)
            report["screenshots"].append(shot9)

            report["audits"]["songs_volume_speed_notation"] = {
                "passed": (
                    speed_min == "0"
                    and speed_max == "100"
                    and "0%" in speed_zero_txt
                    and "65%" in speed_65_txt
                    and "40%" in vol_40_txt
                    and both_visible
                    and notation_only_ok
                    and xml_btn_visible
                ),
                "speed_zero": speed_zero_txt,
                "speed_65": speed_65_txt,
                "volume_40": vol_40_txt,
                "both_visible": both_visible,
                "notation_only_ok": notation_only_ok,
                "xml_btn_visible": xml_btn_visible,
            }

            # Audit 10: Learn Musical Notation (L07 unlocked -> staff + fretboard) + NotationTrainer Explore & Drill
            page_imp.click('[data-testid="nav-learn"]')
            page_imp.wait_for_selector('[data-testid="start-L07-notation-open-strings"]')
            page_imp.click('[data-testid="start-L07-notation-open-strings"]')
            page_imp.click('[data-testid="lesson-to-demo-btn"]')
            page_imp.click('[data-testid="explain-ack-btn"]')
            page_imp.click('[data-testid="lesson-to-demo-btn"]')
            l07_staff_and_fret = page_imp.is_visible('[data-testid="staff-notation-svg"]') and page_imp.is_visible('[data-testid="fretboard-svg"]')
            page_imp.click('[data-testid="lesson-exit-btn"]')

            page_imp.click('[data-testid="open-notation-trainer-shortcut"]')
            page_imp.wait_for_selector('[data-testid="notation-trainer"]')
            page_imp.click('[data-testid="explore-note-G3"]')
            explore_visible = page_imp.is_visible('[data-testid="staff-notation-svg"]') and page_imp.is_visible('[data-testid="fretboard-svg"]')
            page_imp.click('[data-testid="notation-mode-drill"]')
            page_imp.wait_for_selector('[data-testid="drill-note-btn-E"]')
            page_imp.click('[data-testid="drill-note-btn-E"]')
            drill_feedback = page_imp.text_content('[data-testid="drill-feedback"]') or ""
            shot10 = str(SHOTS_DIR / "10-notation-trainer.png")
            page_imp.screenshot(path=shot10, full_page=True)
            report["screenshots"].append(shot10)

            report["audits"]["learn_musical_notation_trainer"] = {
                "passed": (
                    l07_staff_and_fret
                    and explore_visible
                    and len(drill_feedback) > 10
                ),
                "l07_staff_and_fret": l07_staff_and_fret,
                "explore_visible": explore_visible,
                "drill_feedback": drill_feedback,
            }

            # Audit 11: Full-band multi-track WASM separation (Lead Solo + Chords + Bass) + Multi-Pass + Sustain + IndexedDB reload
            page_imp.click('[data-testid="nav-import"]')
            page_imp.wait_for_selector('[data-testid="import-tab-audio"]')
            page_imp.click('[data-testid="import-tab-audio"]')
            page_imp.set_input_files('[data-testid="import-audio-input"]', full_band_wav)
            page_imp.select_option('[data-testid="import-engine-select"]', "wasm")
            page_imp.select_option('[data-testid="import-passes-select"]', "2")
            page_imp.select_option('[data-testid="import-audio-mode-select"]', "hybrid")
            page_imp.click('[data-testid="import-audio-run-btn"]')
            page_imp.wait_for_selector('[data-testid="track-selector"]', timeout=15000)

            multi_status_txt = page_imp.text_content('[data-testid="import-status-msg"]') or ""
            has_passes_status = "Passes: 2" in multi_status_txt
            sustain_bar_visible = page_imp.locator('[data-testid^="tab-sustain-"]').count() >= 1

            has_lead_btn = page_imp.is_visible('[data-testid="track-btn-lead"]')
            has_chords_btn = page_imp.is_visible('[data-testid="track-btn-chords"]')
            has_bass_btn = page_imp.is_visible('[data-testid="track-btn-bass"]')

            page_imp.click('[data-testid="track-btn-chords"]')
            chords_editor_txt = page_imp.text_content('[data-testid="tab-event-editor"]') or ""
            chords_match = re.search(r"EDITABLE TAB EVENTS \((\d+)\)", chords_editor_txt)
            chords_count = int(chords_match.group(1)) if chords_match else 0

            page_imp.click('[data-testid="track-btn-lead"]')
            lead_editor_txt = page_imp.text_content('[data-testid="tab-event-editor"]') or ""
            lead_match = re.search(r"EDITABLE TAB EVENTS \((\d+)\)", lead_editor_txt)
            lead_count = int(lead_match.group(1)) if lead_match else 0

            shot11 = str(SHOTS_DIR / "11-multitrack-import-solo.png")
            page_imp.screenshot(path=shot11, full_page=True)
            report["screenshots"].append(shot11)

            page_imp.click('[data-testid="import-save-song-btn"]')
            page_imp.wait_for_selector('[data-testid="songs-screen"]')
            page_imp.reload(wait_until="networkidle")
            page_imp.click('[data-testid="nav-songs"]')
            page_imp.wait_for_selector('[data-testid="songs-screen"]')
            full_band_card = page_imp.locator('article[data-testid^="song-card-"]', has_text="full_band_solo").first
            full_band_card.locator('button[data-testid^="song-freeplay-"]').click()
            page_imp.wait_for_selector('[data-testid="songs-freeplay-view"]')
            songs_tracks_visible = page_imp.is_visible('[data-testid="songs-track-selector"]')
            if songs_tracks_visible:
                page_imp.click('[data-testid="songs-track-btn-chords"]')
                page_imp.click('[data-testid="songs-track-btn-lead"]')
            page_imp.wait_for_selector('[data-testid="highway-backing-toggle"]', timeout=8000)
            idb_backing_visible = page_imp.is_visible('[data-testid="highway-backing-toggle"]')

            shot12 = str(SHOTS_DIR / "12-songs-multitrack-freeplay.png")
            page_imp.screenshot(path=shot12, full_page=True)
            report["screenshots"].append(shot12)

            report["audits"]["import_full_band_multitrack_solo"] = {
                "passed": (
                    has_lead_btn
                    and has_chords_btn
                    and has_bass_btn
                    and has_passes_status
                    and sustain_bar_visible
                    and chords_count >= 3
                    and lead_count >= 6
                    and songs_tracks_visible
                    and idb_backing_visible
                ),
                "has_passes_status": has_passes_status,
                "sustain_bar_visible": sustain_bar_visible,
                "has_lead_btn": has_lead_btn,
                "has_chords_btn": has_chords_btn,
                "has_bass_btn": has_bass_btn,
                "chords_count": chords_count,
                "lead_count": lead_count,
                "songs_tracks_visible": songs_tracks_visible,
                "idb_backing_visible": idb_backing_visible,
            }

            # Audit 13 (Unit 9): Pre-transcribe Clip-Trim (negative + positive), A-B Loop markers, MIDI export
            page_imp.click('[data-testid="nav-import"]')
            page_imp.click('[data-testid="import-tab-audio"]')
            page_imp.set_input_files('[data-testid="import-audio-input"]', full_band_wav)
            page_imp.fill('[data-testid="import-clip-start"]', "0:05")
            page_imp.fill('[data-testid="import-clip-end"]', "0:02")
            page_imp.click('[data-testid="import-audio-run-btn"]')
            page_imp.wait_for_selector('[data-testid="import-error-msg"]', timeout=5000)
            neg_clip_err = page_imp.text_content('[data-testid="import-error-msg"]') or ""

            page_imp.fill('[data-testid="import-clip-start"]', "0:01")
            page_imp.fill('[data-testid="import-clip-end"]', "0:04")
            page_imp.select_option('[data-testid="import-engine-select"]', "wasm")
            page_imp.select_option('[data-testid="import-passes-select"]', "1")
            page_imp.click('[data-testid="import-audio-run-btn"]')
            page_imp.wait_for_selector('[data-testid="tab-highway"]', timeout=15000)
            trim_status = page_imp.text_content('[data-testid="import-status-msg"]') or ""
            midi_btns_ok = (
                page_imp.is_visible('[data-testid="import-export-midi-btn"]')
                and page_imp.is_visible('[data-testid="export-midi-btn"]')
            )

            page_imp.click('[data-testid="highway-set-a-btn"]')
            page_imp.click('[data-testid="highway-play-btn"]')
            page_imp.wait_for_timeout(1900)
            page_imp.click('[data-testid="highway-set-b-btn"]')
            page_imp.click('[data-testid="highway-play-btn"]')
            page_imp.wait_for_selector('[data-testid="highway-ab-readout"]', timeout=3000)
            ab_readout = page_imp.text_content('[data-testid="highway-ab-readout"]') or ""

            shot13 = str(SHOTS_DIR / "13-solo-isolation-ab-loop.png")
            page_imp.screenshot(path=shot13, full_page=True)
            report["screenshots"].append(shot13)

            page_imp.click('[data-testid="highway-clear-ab-btn"]')
            ab_cleared = page_imp.locator('[data-testid="highway-ab-readout"]').count() == 0

            report["audits"]["unit9_solo_isolation_trim_ab_midi"] = {
                "passed": (
                    ("0.5s" in neg_clip_err or "after Clip Start" in neg_clip_err)
                    and ("3.0s" in trim_status or "2.9s" in trim_status)
                    and midi_btns_ok
                    and ("A–B: Beat" in ab_readout)
                    and ab_cleared
                ),
                "neg_clip_err": neg_clip_err,
                "trim_status": trim_status,
                "midi_btns_ok": midi_btns_ok,
                "ab_readout": ab_readout,
                "ab_cleared": ab_cleared,
            }

            # Audit 14 (Unit 10): M:SS timestamp segment isolation, strict one-shot play-only-segment, & persistent bookmarks
            page_imp.click('[data-testid="nav-songs"]')
            page_imp.wait_for_selector('[data-testid="songs-screen"]')
            seg_song_card = page_imp.locator('article[data-testid^="song-card-"]', has_text="full_band_solo").first
            seg_song_card.locator('button[data-testid^="song-freeplay-"]').click()
            page_imp.wait_for_selector('[data-testid="songs-freeplay-view"]')
            lead_btn_txt = page_imp.text_content('[data-testid="songs-track-btn-lead"]') or ""
            lead_tot_m = re.search(r"\((\d+)\)", lead_btn_txt)
            full_lead_cnt = int(lead_tot_m.group(1)) if lead_tot_m else 0

            page_imp.fill('[data-testid="highway-seg-start"]', "0:08")
            page_imp.fill('[data-testid="highway-seg-end"]', "0:02")
            page_imp.click('[data-testid="highway-seg-apply-btn"]')
            page_imp.wait_for_selector('[data-testid="highway-seg-error"]', timeout=3000)
            neg_seg_err = page_imp.text_content('[data-testid="highway-seg-error"]') or ""
            neg_pill_absent = page_imp.locator('[data-testid="highway-isolated-pill"]').count() == 0

            page_imp.fill('[data-testid="highway-seg-start"]', "0:01")
            page_imp.fill('[data-testid="highway-seg-end"]', "0:04")
            page_imp.click('[data-testid="highway-seg-apply-btn"]')
            page_imp.wait_for_selector('[data-testid="highway-isolated-pill"]', timeout=3000)
            iso_pill = page_imp.text_content('[data-testid="highway-isolated-pill"]') or ""
            iso_start_readout = page_imp.text_content('[data-testid="highway-time-readout"]') or ""
            iso_cnt_m = re.search(r"\((\d+)\s+notes\)", iso_pill)
            iso_cnt = int(iso_cnt_m.group(1)) if iso_cnt_m else 0

            # Play strictly one-shot inside isolated 0:01-0:04 (Loop: Off default) -> must auto-stop at 0:04
            page_imp.click('[data-testid="highway-play-btn"]')
            page_imp.wait_for_timeout(3700)
            play_btn_after = page_imp.text_content('[data-testid="highway-play-btn"]') or ""
            end_readout = page_imp.text_content('[data-testid="highway-time-readout"]') or ""

            # Save segment bookmark -> reload -> verify persistence -> screenshot -> clear to Full Song
            page_imp.fill('[data-testid="highway-seg-name"]', "Middle Riff")
            page_imp.click('[data-testid="highway-save-segment-btn"]')
            page_imp.wait_for_selector('[data-testid="solo-sections-bar"]', timeout=3000)
            page_imp.reload(wait_until="networkidle")
            page_imp.click('[data-testid="nav-songs"]')
            page_imp.wait_for_selector('[data-testid="songs-screen"]')
            seg_song_card2 = page_imp.locator('article[data-testid^="song-card-"]', has_text="full_band_solo").first
            seg_song_card2.locator('button[data-testid^="song-freeplay-"]').click()
            page_imp.wait_for_selector('[data-testid="solo-sections-bar"]', timeout=5000)
            saved_bar_txt = page_imp.text_content('[data-testid="solo-sections-bar"]') or ""
            page_imp.locator('[data-testid^="solo-jump-seg-"]').first.click()
            page_imp.wait_for_selector('[data-testid="highway-isolated-pill"]', timeout=3000)

            shot14 = str(SHOTS_DIR / "14-timestamp-segment-isolation.png")
            page_imp.screenshot(path=shot14, full_page=True)
            report["screenshots"].append(shot14)

            page_imp.click('[data-testid="highway-seg-clear-btn"]')
            full_song_restored = page_imp.locator('[data-testid="highway-isolated-pill"]').count() == 0

            report["audits"]["unit10_timestamp_segment_isolation"] = {
                "passed": (
                    ("after Clip Start" in neg_seg_err or "0.5s" in neg_seg_err)
                    and neg_pill_absent
                    and ("0:01–0:04" in iso_pill)
                    and (iso_start_readout.startswith("0:01 /"))
                    and (0 < iso_cnt < full_lead_cnt)
                    and (play_btn_after.strip() == "Start")
                    and (end_readout.startswith("0:04 /"))
                    and ("Middle Riff" in saved_bar_txt)
                    and full_song_restored
                ),
                "neg_seg_err": neg_seg_err,
                "iso_pill": iso_pill,
                "iso_cnt": iso_cnt,
                "full_lead_cnt": full_lead_cnt,
                "play_btn_after": play_btn_after,
                "end_readout": end_readout,
                "saved_bar_txt": saved_bar_txt,
                "full_song_restored": full_song_restored,
            }

            browser_imp.close()

            report["external_requests"] = external_reqs
            report["console_errors"] = console_errors
            report["page_errors"] = page_errors
            report["audits"]["offline_zero_errors"] = {
                "passed": len(external_reqs) == 0 and len(console_errors) == 0 and len(page_errors) == 0,
                "external_count": len(external_reqs),
                "console_error_count": len(console_errors),
                "page_error_count": len(page_errors),
            }

            report["all_passed"] = all(a["passed"] for a in report["audits"].values())
    finally:
        kill_proc_tree(server)

    out_path = EVIDENCE_DIR / "e2e-browser-report.json"
    out_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))
    return 0 if report["all_passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
