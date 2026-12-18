"""Run against an isolated copy of the installed Web host, never a live home."""

from playwright.sync_api import sync_playwright, expect
from pathlib import Path
import json, os, shutil, socket, subprocess, sys, tempfile, time, urllib.request
from contextlib import contextmanager

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "tmp"
OUT.mkdir(exist_ok=True)
WEATHER = """---
name: weather
description: Get current conditions and forecasts from the Bureau of Meteorology. Use this when someone asks about weather in Australia.
argument-hint: "[location]"
metadata:
  source: bom # keep this
---

## Sydney weather

Use the Bureau of Meteorology (BOM) as the primary source. Default to **Sydney, NSW** unless a different location is specified.

### Get the forecast

1. Resolve the location using [stations.json](assets/stations.json).
2. Run [forecast.py](scripts/forecast.py) with the nearest station.
3. Check the observation time before reporting conditions.

```bash
python3 scripts/forecast.py "$ARGUMENTS"
```

### Format the reply

Include temperature, chance of rain and any active warnings.
"""


def seed(skills):
    def write(p, text):
        file = skills / p
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_bytes(text if isinstance(text, bytes) else text.encode())
        return file

    write("weather/SKILL.md", WEATHER)
    write(
        "weather/scripts/forecast.py",
        '#!/usr/bin/env python3\n# Get the current forecast\nimport sys\n\ndef forecast(city):\n    return f"Weather for {city}"\n\nprint(forecast(sys.argv[1]))\n',
    ).chmod(0o755)
    write("weather/references/format.md", "## Reply style\n\nBe brief.\n")
    write(
        "weather/references/alerts.md",
        "## Alerts\n\nPrioritise severe weather warnings.\n",
    )
    write("weather/assets/stations.json", '{"Sydney": "066062"}\n')
    write("weather/assets/map.bin", bytes([0, 255, 42, 12]))
    for n in [
        "ai-papers",
        "code-review",
        "google-calendar",
        "google-maps",
        "jobs",
        "memory",
        "podcasts",
        "repo-work",
        "playwright",
        "sonos",
        "wine-cellar",
    ]:
        write(
            n + "/SKILL.md",
            "---\nname: "
            + n
            + "\ndescription: Working with "
            + n
            + "\n---\n\n# Test\n\nTry $ARGUMENTS.\n",
        )
    write("broken/SKILL.md", "---\nname: broken\ndescription: [\n---\n\nHelp!\n")
    write(
        "charts/SKILL.md",
        "---\nname: charts\ndescription: table data\n---\n\n| Left | Right |\n| --- | --- |\n| 1 | 2 |\n",
    )


@contextmanager
def fixture():
    with tempfile.TemporaryDirectory(dir=OUT) as raw:
        home = Path(raw)
        root = home / "config/term-llm"
        ext = root / "extensions"
        tree = root / "skills"
        ext.mkdir(parents=True)
        seed(tree)
        shutil.copytree(ROOT / "dist", ext / "term-skills/dist")
        shutil.copyfile(ROOT / "extension.yaml", ext / "term-skills/extension.yaml")
        (ext / "extensions.yaml").write_text("enabled: [term-skills]\n")
        (root / "config.yaml").write_text(
            "default_provider: debug\nproviders:\n  debug:\n    model: fast\n    fast_model: fast\nskills:\n  enabled: true\n  auto_invoke: true\n"
        )
        other = home / ".agents/skills/library"
        other.mkdir(parents=True)
        (other / "SKILL.md").write_text(
            "---\nname: library\ndescription: Read-only library\n---\n\n# Guide\n"
        )
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        url = f"http://127.0.0.1:{port}/studio/"
        env = dict(
            HOME=raw,
            XDG_CONFIG_HOME=str(home / "config"),
            XDG_DATA_HOME=str(home / "data"),
            XDG_CACHE_HOME=str(home / "cache"),
            PATH=os.environ["PATH"],
            TERM_LLM_SKIP_UPDATE_CHECK="1",
        )
        with (OUT / "web.log").open("w") as log:
            host = subprocess.Popen(
                [
                    "term-llm",
                    "serve",
                    "web",
                    "--no-auth",
                    "--host",
                    "127.0.0.1",
                    "--port",
                    str(port),
                    "--no-projects",
                    "--base-path",
                    "/studio",
                ],
                env=env,
                cwd=home,
                stdout=log,
                stderr=subprocess.STDOUT,
            )
            try:
                for _ in range(100):
                    if host.poll() is not None:
                        raise RuntimeError("Test host unavailable")
                    try:
                        with urllib.request.urlopen(url + "healthz", timeout=1) as r:
                            break
                    except OSError:
                        time.sleep(0.1)
                yield url, tree
            finally:
                host.terminate()
                try:
                    host.wait(6)
                except subprocess.TimeoutExpired:
                    host.kill()
                    host.wait()


def page(b, url, phone=False, dark=False):
    ctx = b.new_context(
        viewport={"width": 390, "height": 844}
        if phone
        else {"width": 1380, "height": 860},
        is_mobile=phone,
        has_touch=phone,
        color_scheme="dark" if dark else "light",
        service_workers="block",
    )
    p = ctx.new_page()
    p.set_default_timeout(6000)
    p.errors = []

    def report(err):
        p.errors.append(str(err))
        print("error:", str(err)[:230], flush=True)

    p.on("pageerror", report)
    p.on(
        "console",
        lambda msg: print("console:", msg.text[:210]) if msg.type == "error" else None,
    )
    p.on("dialog", lambda d: (report(d.message), d.dismiss()))
    p.on(
        "response",
        lambda res: (
            print("HTTP", res.status, res.url.split("/")[-1][:64])
            if res.status >= 400
            else None
        ),
    )
    p.goto(url, timeout=12000, wait_until="domcontentloaded")
    return p


def shot(p, name):
    p.wait_for_timeout(250)
    p.screenshot(path=OUT / (name + ".png"), animations="disabled")
    print(
        name, p.locator("#termSkillsWindow #body").count(), "editor active", flush=True
    )


def start(p):
    w = p.locator("#termSkillsWindow")
    expect(w.locator("#hero h1")).to_contain_text("weather")
    expect(w.locator("#status")).to_contain_text("Valid skill")
    return w


def inspect(p):
    w = start(p)
    print(
        "Rich",
        w.locator(".tiptap").count(),
        "Markdown",
        w.locator(".cm-editor").count(),
    )
    shot(p, "desktop")
    w.locator("[data-a=view][data-v=raw]").click()
    shot(p, "raw")
    w.locator('[data-a=open][data-v="scripts/forecast.py"]:visible').first.click()
    shot(p, "script")
    w.locator("[data-a=try]").click()
    w.locator("#args").fill("Bondi")
    expect(w.locator(".sampleout")).to_contain_text("Bondi")
    shot(p, "preview")
    p.keyboard.press("Escape")
    w.locator("[data-a=create]").click()
    shot(p, "create")


def run(mode):
    if mode == "webkit":
        with fixture() as (url, tree):
            subprocess.run(["node", "test/webkit.cjs", url], check=True, timeout=40)
            assert "Changed from WebKit" in (tree / "wine-cellar/SKILL.md").read_text()
            return
    with fixture() as (url, tree), sync_playwright() as pw:
        phone = mode == "phone"
        dark = mode in ("phone", "dark")
        b = pw.chromium.launch(
            executable_path=shutil.which("chromium"), args=["--no-sandbox"]
        )
        p = page(
            b,
            url + ("?skills=weather" if mode not in ("flows", "ai") else ""),
            phone,
            dark,
        )
        try:
            if mode == "inspect":
                inspect(p)
            elif mode == "flows":
                flows(p, tree)
            elif mode == "ai":
                ai(p, tree)
            else:
                mobile(p, mode)
            assert not p.errors, p.errors
        except:
            shot(p, "failure")
            print(
                "dialogs", p.locator("dialog[open] #dialog[open]").all_text_contents()
            )
            raise
        finally:
            b.close()


def flows(p, tree):
    p.locator("#promptInput").fill("This stays in the chat composer.")
    p.locator("#termSkillsButton").click()
    w = start(p)
    L = w.locator

    def click(cmd, value=""):
        sel = (
            f'[data-a="{cmd}"]' + (f'[data-v="{value}"]' if value else "") + ":visible"
        )
        L(sel).first.click()

    def select(n):
        click("select", n)
        expect(L("#hero h1")).to_contain_text(n)

    def done():
        expect(L("#dialog")).not_to_be_visible()
        expect(L("#save")).to_contain_text("Saved")
        expect(w).not_to_have_attribute("aria-busy", "true")

    def raw(text):
        click("view", "raw")
        cm = L(".cm-content")
        cm.click()
        p.keyboard.press("Control+a")
        p.keyboard.insert_text(text)

    def asserttext(n, text):
        expect(L(n)).to_contain_text(text)

    assert (tree / "weather/SKILL.md").read_text() == WEATHER
    L("#desc").fill("Real draft")
    click("more")
    click("pin")
    click("chat")
    expect(p.locator("#promptInput")).to_have_value("This stays in the chat composer.")
    expect(p.locator("#termSkillsButton .new-chat-draft-dot")).to_be_visible()
    p.locator("#termSkillsButton").click()
    expect(L("#desc")).to_have_value("Real draft")
    click("view", "raw")
    asserttext(".cm-content", "Real draft")
    click("view", "preview")
    asserttext(".discovery", "Real draft")
    click("view", "editor")
    print(
        "PASS launcher, composer and draft survive chat / rich / raw / preview switches"
    )
    click("diff")
    asserttext(".diff", "Real draft")
    click("confirm")
    done()
    stored = (tree / "weather/SKILL.md").read_text()
    assert (
        "Real draft" in stored
        and "# keep this" in stored
        and stored.split("---\n\n")[1] == WEATHER.split("---\n\n")[1]
    ), stored[:260]
    print("PASS YAML metadata update preserves Markdown and unknown fields")
    click("open", "assets/map.bin")
    asserttext("#body", "Binary file")
    click("replace")
    L("#upload").set_input_files(
        {
            "name": "new.bin",
            "mimeType": "application/octet-stream",
            "buffer": b"\x00\x82X",
        }
    )
    click("confirm")
    click("open", "scripts/forecast.py")
    asserttext(".cm-content", "forecast")
    cm = L(".cm-content")
    cm.click()
    p.keyboard.press("Control+End")
    p.keyboard.insert_text("# corrected\n")
    click("add")
    L("#filename").fill("references/storm.md")
    L("#filetext").fill("# Storms\n")
    click("confirm")
    click("filemenu", "references/storm.md")
    click("renamefile")
    L("#filename").fill("references/storms.md")
    click("confirm")
    click("filemenu", "references/alerts.md")
    click("removefile")
    click("confirm")
    click("diff")
    asserttext(".dbody", "Binary file")
    shot(p, "changes")
    click("confirm")
    done()
    assert (tree / "weather/assets/map.bin").read_bytes() == b"\x00\x82X"
    assert (tree / "weather/references/storms.md").is_file()
    assert not (tree / "weather/references/alerts.md").exists()
    assert "# corrected" in (
        tree / "weather/scripts/forecast.py"
    ).read_text() and os.access(tree / "weather/scripts/forecast.py", os.X_OK)
    print(
        "PASS file tree, binary replacement, script editing, mode, add/rename/delete, sparse save"
    )
    click("root")
    L('[data-prop="context"]').select_option("fork")
    L('[data-prop="agent"]').fill("developer")
    L('[data-prop="disable-model-invocation"]').click()
    click("advanced")
    L("#mcp").fill("maps, calendar")
    click("confirm")
    click("view", "raw")
    asserttext(".cm-content", "developer")
    asserttext(".cm-content", "calendar")
    click("try")
    L("#args").fill("Kyoto")
    asserttext(".sampleout", "Kyoto")
    p.keyboard.press("Escape")
    click("save")
    done()
    stored = (tree / "weather/SKILL.md").read_text()
    assert (
        "disable-model-invocation: true" in stored
        and "fork" in stored
        and "calendar" in stored
    )
    print("PASS fork/agent, invocation controls, MCP and native preview")
    click("create")
    click("createTab", "blank")
    L("#newName").fill("quick-sum")
    L("#newDesc").fill("Summarize a list")
    click("confirm")
    asserttext("#hero", "quick-sum")
    assert not (tree / "quick-sum").exists()
    raw(
        "---\nname: quick-sum\ndescription: Summarize a list\n---\n\n## Topic\n\nSummarise $ARGUMENTS.\n"
    )
    click("view", "editor")
    asserttext("#body", "Summarise")
    L(".tiptap").click()
    p.keyboard.press("Control+End")
    p.keyboard.insert_text(" Use bullets.")
    p.keyboard.press("Control+s")
    done()
    assert "Use bullets." in (tree / "quick-sum/SKILL.md").read_text()
    click("more")
    click("rename")
    L("#newName").fill("sum-things")
    click("confirm")
    asserttext("#hero", "sum-things")
    assert "sum-things" in (tree / "sum-things/SKILL.md").read_text()
    print("PASS new skill draft, raw to rich, Ctrl+S, actual rename")
    L("#desc").fill("Tab A")
    target = tree / "sum-things/SKILL.md"
    target.write_text(target.read_text() + "\nEdited outside.\n")
    click("save")
    asserttext("#dialogTitle", "Changed on disk")
    click("close")
    expect(L("#desc")).to_have_value("Tab A")
    assert "Edited outside." in target.read_text() and "Tab A" not in target.read_text()
    click("more")
    click("revert")
    click("confirm")
    done()
    asserttext("#body", "Edited outside.")
    click("more")
    click("remove")
    L("#confirmName").fill("wrong")
    click("confirm")
    asserttext("#err", "exactly")
    L("#confirmName").fill("sum-things")
    click("confirm")
    expect(L("#dialog")).not_to_be_visible()
    assert not target.exists()
    print("PASS stale write rejected, draft preserved, reload, typed removal")
    select("broken")
    asserttext("#status", "Needs attention")
    raw("---\nname: broken\ndescription: repaired\n---\n\nHello")
    click("save")
    done()
    assert "repaired" in (tree / "broken/SKILL.md").read_text()
    select("charts")
    asserttext(".tiptap table", "Left")
    L(".tiptap td").first.click()
    p.keyboard.insert_text("7")
    click("save")
    done()
    asserttext(".tiptap table", "7")
    click("view", "preview")
    asserttext("table", "Right")
    select("library")
    asserttext("#save", "Read-only")
    click("view", "raw")
    expect(L(".cm-content")).to_have_attribute("contenteditable", "false")
    click("duplicate")
    L("#newName").fill("library-copy")
    click("confirm")
    click("save")
    done()
    assert "library-copy" in (tree / "library-copy/SKILL.md").read_text()
    print(
        "PASS repair broken YAML, preserve table, read-only skill and editable duplicate"
    )
    click("create")
    click("createTab", "raw")
    L("#paste").fill("---\nname: pasted\ndescription: raw\n---\n\nHello")
    click("confirm")
    click("save")
    done()
    assert (tree / "pasted/SKILL.md").exists()
    L("#query").fill("repo-work")
    p.keyboard.press("Enter")
    asserttext("#hero", "repo-work")
    p.keyboard.press("Escape")
    p.keyboard.press("Escape")
    expect(w).not_to_be_visible()
    print("PASS paste, search and exit")


def mobile(p, mode):
    w = start(p)
    L = w.locator
    shot(p, mode)
    assert p.evaluate("document.documentElement.scrollWidth<=innerWidth")
    assert L("#app").evaluate("e=>e.scrollWidth<=e.clientWidth")
    if mode == "dark":
        return
    L("[data-a=files]:visible").first.click()
    L('[data-a=open][data-v="scripts/forecast.py"]:visible').first.click()
    expect(L(".cm-content")).to_contain_text("forecast")
    shot(p, mode + "-code")
    L(".expand").click()
    L("#query").fill("wine")
    L('.skill[data-v="wine-cellar"]').click()
    expect(L("#hero")).to_contain_text("wine-cellar")
    L(".smallback").click()
    expect(w).not_to_be_visible()
    print("PASS phone drawer, files, source, search and return")


def ai(p, tree):
    calls = []

    def answer(route):
        payload = route.request.post_data_json
        calls.append(payload)
        editing = len(calls) > 1
        if editing:
            d = json.loads(payload["input"])
            assert d["path"] == "SKILL.md" and "current" in d and "refs" not in d
            files = {
                "SKILL.md": d["current"] + "\nA reviewed edit.\n",
                "references/hints.md": "# Reference\n",
            }
        else:
            files = {
                "SKILL.md": "---\nname: sample\ndescription: Test example\n---\n\n## Plan\n\nA short plan.\n",
                "references/list.md": "# Tasks\n",
            }
        route.fulfill(
            json={"text": json.dumps({"files": files}), "model": "fixture:fast"}
        )

    p.route("**/admin/ai/generate", answer)
    p.locator("#termSkillsButton").click()
    w = start(p)
    L = w.locator
    act = lambda a: L(f'[data-a="{a}"]:visible').first.click()
    act("create")
    act("sample")
    act("confirm")
    expect(L("#dialogTitle")).to_have_text("Review draft")
    expect(L(".diff")).to_have_count(2)
    shot(p, "ai-review")
    act("confirm")
    expect(L("#hero")).to_contain_text("sample")
    assert not (tree / "sample").exists()
    act("assist")
    act("suggest")
    act("confirm")
    expect(L("#dialogTitle")).to_have_text("Review changes")
    expect(L(".added").first).to_be_visible()
    act("confirm")
    expect(L("#body")).to_contain_text("A reviewed edit.")
    assert not (tree / "sample").exists()
    act("save")
    expect(L("#save")).to_contain_text("Saved")
    assert (tree / "sample/references/hints.md").is_file()
    assert len(calls) == 2
    print("PASS AI review, explicit apply, no persistence until save (stub generation)")


if __name__ == "__main__":
    run(sys.argv[1] if len(sys.argv) > 1 else "inspect")
