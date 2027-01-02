"""Exercise the built plugin in an isolated, installed DSH web profile. No model calls."""
import json
import os
import re
import shutil
import subprocess
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import TimeoutError as PlaywrightTimeout, expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]


@contextmanager
def host():
    with tempfile.TemporaryDirectory(prefix="yanfield-") as temp:
        home = Path(temp)
        dest = home / "profiles/web/node_modules/dsh-yanfield"
        dest.mkdir(parents=True)
        for name in ("dist", "locale"):
            shutil.copytree(ROOT / name, dest / name)
        for name in ("package.json", "icon.svg", "cordis.patch.yml"):
            shutil.copy(ROOT / name, dest)
        env = {**os.environ, "DSH_HOME": temp, "YANFIELD_DB_PATH": str(home / "test.db")}
        env.pop("DEEPSEEK_API_KEY", None)
        args = [shutil.which("dsh"), "web", "--patch", str(dest / "cordis.patch.yml"),
                "--no-open", "--host", "127.0.0.1", "--port", "0"]
        with (home / "server.log").open("w+") as log:
            process = subprocess.Popen(args, env=env, cwd=home, stdout=log, stderr=log)
            try:
                for _ in range(240):
                    if process.poll() is not None:
                        raise RuntimeError("DSH exited before startup")
                    output = Path(log.name).read_text(errors="replace")
                    url = re.search(r"http://127\.0\.0\.1:\d+/\?token=\S+", output)
                    if url:
                        yield url.group()
                        return
                    time.sleep(.25)
                raise TimeoutError("DSH did not start")
            finally:
                if process.poll() is None:
                    if os.name == "nt":
                        subprocess.run(["taskkill", "/PID", str(process.pid), "/T", "/F"],
                                       stdout=subprocess.DEVNULL, check=True)
                    else:
                        process.terminate()
                    process.wait(timeout=15)
                    # taskkill can return before the last SQLite handle is released.
                    if os.name == "nt":
                        time.sleep(1)


def check(browser, url, locale, width):
    zh = locale.startswith("zh")
    errors = []
    responses = []

    def observe(response):
        path = urlsplit(response.url).path
        if path.startswith("/yanfield/api/"):
            responses.append((path, response.status))
            if response.status >= 400:
                errors.append((path, response.status))

    def open_page():
        page = browser.new_page(locale=locale, viewport={"width": width, "height": 900})
        page.set_default_timeout(9000)
        page.on("response", observe)
        page.on("pageerror", lambda error: errors.append(error.name))

        try:
            page.goto(url, wait_until="domcontentloaded")
        except Exception:
            raise RuntimeError("Could not open DSH") from None
        # First-run onboarding may finish loading after the sidebar.
        notice = page.get_by_text(re.compile(r"^(继续|Continue)$")).first
        try:
            notice.wait_for(timeout=4000)
        except PlaywrightTimeout:
            pass
        if notice.is_visible():
            notice.click()
            notice.wait_for(state="hidden")
        page.wait_for_timeout(1200)
        page.keyboard.press("Escape")
        return page

    def role(kind, cn, en):
        return page.get_by_role(kind, name=cn if zh else en, exact=True).first

    def click(cn, en):
        role("button", cn, en).click()

    def capture(label):
        if os.environ.get("YANFIELD_QA_IMAGES"):
            page.wait_for_timeout(350)
            page.screenshot(path=str(Path(os.environ["YANFIELD_QA_IMAGES"]) / f"{locale}-{width}-{label}.png"))

    def shelf():
        click("砚田", "Yanfield")
        role("heading", "我的书架", "My library").wait_for()
        role("button", "新建作品", "New book").wait_for()
        page.locator("article").first.wait_for()
        assert any(path == "/yanfield/api/novels" and status == 200
                   for path, status in responses), responses

    page = open_page()
    shelf()
    print(locale, width, "shelf OK", flush=True)
    page.keyboard.press("Escape")
    click("切换主题", "Switch theme")
    click("设置", "Settings")
    for cn, en in [("模型服务", "Model services"), ("提示词预设", "Prompt presets"),
                   ("智能体", "Agent"), ("AI 与上下文", "AI & context"),
                   ("编辑器", "Editor"), ("外观", "Appearance"), ("数据", "Data"), ("关于", "About")]:
        click(cn, en)
        assert role("button", cn, en).get_attribute("aria-current") == "page"
        advanced = {
            "Model services": ("高级设置 · 写手模型", "Advanced · Writing model", "writer"),
            "AI & context": ("高级设置 · 上下文与输出", "Advanced · Context and output", "context"),
            "Editor": ("高级设置 · 页边距与行宽", "Advanced · Margins and line width", "layout"),
        }
        if en in advanced:
            label, english, section = advanced[en]
            toggle = role("button", label, english)
            expect(toggle).to_have_attribute("aria-expanded", "false")
            toggle.scroll_into_view_if_needed()
            capture(section + "-closed")
            toggle.click()
            expect(toggle).to_have_attribute("aria-expanded", "true")
            toggle.evaluate("el => el.scrollIntoView({block:'start'})")
            capture(section + "-open")
            click("数据", "Data")
            click(cn, en)
            expect(toggle).to_have_attribute("aria-expanded", "true")
            toggle.click()
        if en == "Prompt presets":
            click("内置", "Built-in")
            role("button", "查看内置预设", "View built-in preset").click()
            page.get_by_role("dialog").last.get_by_role("textbox").first.wait_for()
            page.keyboard.press("Escape")
        elif en == "Agent":
            name = role("textbox", "名称", "Name")
            with page.expect_response(lambda r: r.request.method == "PATCH" and urlsplit(r.url).path == "/yanfield/api/settings") as saved:
                name.fill("Review fixture")
            assert saved.value.json()["agentOverrides"]["supervisor"]["name"] == "Review fixture"
            with page.expect_response(lambda r: r.request.method == "PATCH" and urlsplit(r.url).path == "/yanfield/api/settings"):
                name.fill("")
        elif en == "Editor":
            slider = role("slider", "字号", "Font size")
            original = slider.input_value()
            with page.expect_response(lambda r: r.request.method == "PATCH" and urlsplit(r.url).path == "/yanfield/api/settings") as saved:
                slider.press("ArrowRight")
            assert int(original) < saved.value.json()["editorFontSize"]
            with page.expect_response(lambda r: r.request.method == "PATCH" and urlsplit(r.url).path == "/yanfield/api/settings"):
                slider.press("ArrowLeft")
        elif en == "Appearance":
            autosave = role("switch", "自动保存", "Auto-save")
            with page.expect_response(lambda r: r.request.method == "PATCH" and urlsplit(r.url).path == "/yanfield/api/settings") as saved:
                autosave.click()
            assert saved.value.json()["autoSave"] is False
            with page.expect_response(lambda r: r.request.method == "PATCH" and urlsplit(r.url).path == "/yanfield/api/settings"):
                autosave.click()
        elif en == "About":
            expect(page.get_by_role("dialog").last).to_contain_text("v" + json.loads((ROOT / "package.json").read_text(encoding="utf8"))["version"])
        if not zh and en in ("Appearance", "Agent"):
            settings = page.get_by_role("dialog").last
            expect(settings).to_contain_text("Extra large" if en == "Appearance" else "Supervisor")
            assert not re.search(r"[一-鿿]", settings.inner_text())
            assert not settings.locator("input, textarea").evaluate_all(
                r"els => els.some(el => /[一-鿿]/.test(el.placeholder + el.value))")
    click("数据", "Data")
    click("导出备份", "Export backup")
    with page.expect_download() as backup:
        click("下载备份", "Download backup")
    assert backup.value.path().stat().st_size > 0
    click("导入备份", "Import backup")
    page.get_by_role("dialog").last.locator("input[type=file]").set_input_files({
        "name": backup.value.suggested_filename, "mimeType": "application/octet-stream",
        "buffer": backup.value.path().read_bytes(),
    })
    click("预览备份", "Preview backup")
    role("button", "恢复整库", "Restore full library").wait_for()
    page.keyboard.press("Escape")
    # The settings overlay must release the new book after a successful import.
    story = "潮水退去，渡船下露出一块刻着母亲名字的木牌。"
    page.locator('input[accept*=".txt"]').set_input_files({
        "name": f"归港-{locale}.txt", "mimeType": "text/plain",
        "buffer": ("第一章 木牌\n" + story).encode(),
    })
    click("确认导入", "Import")
    role("button", "关闭设置", "Close settings").wait_for(state="hidden")
    role("link", "打开编辑器", "Open editor").click()
    page.locator(".ProseMirror").get_by_text(story, exact=True).wait_for()
    print(locale, "TXT import and navigation OK", flush=True)
    page.close()
    page = open_page()
    shelf()
    click("新建作品", "New book")
    title = "渡船来信 " + locale
    dialog = page.get_by_role("dialog").last
    dialog.get_by_role("textbox").first.fill(title)
    dialog.get_by_role("textbox").last.fill("第一卷 归航")
    click("创建作品", "Create book")
    page.get_by_text(title, exact=True).first.wait_for()
    first = role("link", "创建第一章", "Create first chapter")
    first.wait_for()
    role("link", "写第一章", "Write chapter one").wait_for()
    capture("overview")
    first.click()
    chapter_dialog = role("dialog", "创建第一章", "Create first chapter")
    expect(chapter_dialog).to_contain_text("第一卷 归航")
    capture("first")
    page.keyboard.press("Escape")
    chapter_dialog.wait_for(state="hidden")
    start = role("button", "创建第一章", "Create first chapter")
    start.wait_for()
    capture("empty")
    start.click()
    dialog.get_by_role("textbox").first.fill("潮痕")
    with page.expect_response(lambda r: urlsplit(r.url).path == "/yanfield/api/chapters" and r.request.method == "POST") as created:
        dialog.get_by_role("textbox").first.press("Enter")
    novel_id = created.value.json()["novelId"]
    location = page.request.post(url.split("?")[0] + "yanfield/api/locations",
                                 data={"novelId": novel_id, "name": "渡船", "kind": "town", "summary": "归航"})
    assert location.ok
    prose = page.locator(".ProseMirror").first
    prose.click()
    sentence = "渡船靠岸时，信封上的潮痕已经漫过了落款。"
    page.keyboard.insert_text(sentence)
    page.keyboard.press("Control+s")
    page.wait_for_timeout(1300)

    # Typography changes must survive closing the popover and leave prose untouched.
    page.get_by_text("作品已创建" if zh else "Book created", exact=True).first.wait_for(state="hidden")
    click("正文排版", "Typography")
    typography = role("dialog", "正文排版", "Typography")
    expect(typography).to_be_visible()
    slider = typography.get_by_role("slider").first
    original_size = int(slider.input_value())
    slider.press("ArrowRight")
    expect(slider).to_have_value(str(original_size + 1))
    if width >= 1400:
        box = typography.bounding_box()
        assert box["x"] + box["width"] <= prose.bounding_box()["x"]
    capture("typography")
    click("还原本次调整", "Reset changes")
    expect(slider).to_have_value(str(original_size))
    page.keyboard.press("Escape")
    expect(typography).to_be_hidden()
    expect(prose).to_have_text(sentence)
    capture("writing-desk")

    prose.click()
    page.keyboard.press("Control+Home")
    page.keyboard.press("Shift+ArrowRight")
    expect(role("toolbar", "选区工具条", "Selection toolbar")).to_be_visible()
    page.keyboard.press("ArrowRight")
    expect(role("toolbar", "选区工具条", "Selection toolbar")).to_be_hidden()

    # Opening or canceling an editor task must not start a paid request.
    for cn, en in [("去 AI 味", "De-AI the Prose"), ("双写手盲选", "Compare two writers")]:
        prose.click()
        page.keyboard.press("Control+Home")
        page.keyboard.press("Control+Shift+End")
        click("AI 快捷任务", "AI quick tasks")
        page.get_by_text(cn if zh else en, exact=True).last.click()
        task = role("dialog", cn, en)
        expect(task).to_be_visible()
        if cn == "去 AI 味":
            options = task.get_by_role("radio")
            expect(options).to_have_count(3)
            expect(options.nth(1)).to_be_checked()
            options.last.check()
            expect(options.last).to_be_checked()
        capture("deai" if cn == "去 AI 味" else "compare")
        task.get_by_role("button", name="取消" if zh else "Cancel", exact=True).click()
        expect(task).to_be_hidden()
        expect(prose).to_have_text(sentence)
    prose.click()
    page.keyboard.press("ArrowRight")
    assert all("/ai/compare" not in path and "/ai/agent" not in path for path, _ in responses)

    # Writing preferences are optional. Verify local analysis, persistence and
    # dismissal without invoking a model or changing the source manuscript.
    preferences = role("button", "写作偏好", "Writing preferences")
    collapsed = not preferences.is_visible()
    if collapsed:
        page.keyboard.press("Alt+j")
    composer = page.locator(".ai-surface textarea").first
    shortcut = role("button", "接着写", "Continue writing")
    shortcut.wait_for()
    click("任务模式 · 智能协作", "Task mode · Collaborate")
    page.get_by_text("轻量聊天" if zh else "Quick chat", exact=True).last.click()
    expect(role("button", "任务模式 · 轻量聊天", "Task mode · Quick chat")).to_be_visible()
    expect(shortcut).to_be_hidden()
    capture("quick")
    click("任务模式 · 轻量聊天", "Task mode · Quick chat")
    page.get_by_text("智能协作" if zh else "Collaborate", exact=True).last.click()
    shortcut.click()
    remove_task = role("button", "移除任务", "Remove task")
    expect(remove_task).to_be_visible()
    role("button", "移除引用：潮痕", "Remove reference: 潮痕").click()
    expect(remove_task).to_have_count(0)
    composer.fill("Keep my draft.")
    shortcut.click()
    expect(remove_task).to_have_count(0)
    combined = composer.input_value()
    assert combined.startswith("Keep my draft.\n") and combined.splitlines()[-1].strip()
    shortcut.click()
    expect(composer).to_have_value(combined)
    reference = role("button", "移除引用：潮痕", "Remove reference: 潮痕")
    expect(reference).to_have_count(1)
    capture("shortcut-reference")
    reference.click()
    expect(reference).to_have_count(0)
    expect(composer).to_have_value(combined)
    assert all("/ai/agent" not in path for path, _ in responses)
    composer.fill("")
    preferences.click()
    prefs = role("dialog", "写作偏好", "Writing preferences")
    fields = prefs.locator("textarea")
    expect(fields.nth(1)).to_be_enabled()
    book_rule = "本书只用第一人称。" if zh else "Use first person in this book."
    style_rule = "少用形容词。" if zh else "Keep this rule."
    fields.nth(0).fill("Prefer dialogue.")
    fields.nth(1).fill(book_rule)
    fields.nth(2).fill(style_rule)
    page.keyboard.press("Escape")
    click("继续编辑", "Keep editing")
    expect(fields.nth(2)).to_have_value(style_rule)
    prefs.locator("summary").click()
    sample = "灯灭了。\n“谁在外面？”\n我摸到门闩，手上沾了油。\n“是我。”" if zh else "The lantern went out.\n“Who is there?”"
    fields.nth(3).fill(sample)
    click("追加到文风指南", "Append to style guide")
    guide = fields.nth(2).input_value()
    assert guide.startswith(style_rule) and sample.splitlines()[0] not in guide and "%" in guide
    toggles = prefs.get_by_role("checkbox")
    expect(toggles).to_have_count(2)
    expect(toggles.nth(0)).not_to_be_checked()
    if zh:
        expect(toggles.nth(1)).not_to_be_checked()
        toggles.nth(1).check()
    else:
        # Same profile as the first book. This is a global preference.
        expect(toggles.nth(1)).to_be_checked()
        toggles.nth(1).uncheck()
    assert ("独立对白段" if zh else "dialogue alone") in guide
    assert prefs.evaluate("el => el.scrollWidth <= el.clientWidth + 1")
    if os.environ.get("YANFIELD_QA_IMAGES"):
        prefs.get_by_role("button", name="保存" if zh else "Save", exact=True).focus()
        page.screenshot(animations="disabled", path=str(Path(os.environ["YANFIELD_QA_IMAGES"]) / f"{locale}-{width}-prefs.png"))
    prefs.get_by_role("button", name="保存" if zh else "Save", exact=True).click()
    prefs.wait_for(state="hidden")
    preferences.click()
    expect(fields.nth(0)).to_have_value("Prefer dialogue.")
    expect(fields.nth(1)).to_have_value(book_rule)
    expect(fields.nth(2)).to_have_value(guide)
    if zh:
        expect(toggles.nth(1)).to_be_checked()
    else:
        expect(toggles.nth(1)).not_to_be_checked()
    expect(fields.nth(3)).to_have_value("")
    fields.nth(1).fill("Discard this change.")
    page.keyboard.press("Escape")
    click("放弃修改", "Discard changes")
    prefs.wait_for(state="hidden")
    preferences.click()
    expect(fields.nth(1)).to_have_value(book_rule)
    page.keyboard.press("Escape")
    prefs.wait_for(state="hidden")
    drawer = role("dialog", "AI 协作面板", "AI collaboration panel")
    if drawer.is_visible():
        click("关闭 AI 面板", "Close AI Panel")
        drawer.wait_for(state="hidden")
    expect(prose).to_have_text(sentence)
    print(locale, width, "writing preferences, style sample and unchanged manuscript OK", flush=True)

    def history():
        click("更多操作", "More actions")
        role("menuitem", "章节版本历史", "Chapter version history").click()

    history()
    click("保存版本快照", "Save snapshot")
    page.get_by_text(re.compile("手动快照|Manual snapshot")).first.wait_for()
    page.keyboard.press("Escape")
    prose.click()
    page.keyboard.press("Control+f")
    role("textbox", "查找内容", "Find text").fill("潮痕")
    role("textbox", "替换内容", "Replacement").fill("水印")
    click("全部替换", "Replace all")
    assert "水印" in prose.inner_text()
    click("关闭查找替换", "Close find and replace")
    history()
    click("恢复此版本", "Restore version")
    page.get_by_role("button", name="恢复此版本" if zh else "Restore version", exact=True).last.click()
    page.get_by_text("已恢复正文版本" if zh else "Manuscript version restored", exact=True).first.wait_for()
    expect(page.get_by_role("button", name="恢复此版本" if zh else "Restore version", exact=True)).to_have_count(1)
    expect(role("button", "保存版本快照", "Save snapshot")).to_be_enabled()
    page.keyboard.press("Escape")
    page.get_by_role("dialog").first.wait_for(state="hidden")
    expect(prose).to_have_text(sentence)
    page.keyboard.press("Control+Shift+f")
    search = role("textbox", "搜索正文和资料", "Search manuscript and notes")
    expect(page.get_by_role("dialog").last).to_contain_text("全部资料类型" if zh else "All material types")
    search.fill("潮痕")
    page.locator("button").filter(has=page.locator("mark")).first.click()
    page.locator(".yf-find-active").first.wait_for()
    page.get_by_role("button", name="搜索结果 · 潮痕" if zh else "Results · 潮痕").first.click()
    expect(search).to_have_value("潮痕")
    expect(page.get_by_role("dialog").locator('button[aria-current="true"] mark')).to_have_text("潮痕")
    page.keyboard.press("Escape")
    click("返回阅读位置", "Back to reading")
    click("更多操作", "More actions")
    role("menuitem", "一致性检查", "Consistency check").click()
    click("最近报告", "Recent reports")
    expect(page.get_by_text("暂无已完成的检查报告" if zh else "No completed reports yet", exact=True)).to_be_visible()
    click("新检查", "New check")
    expect(role("button", "开始检查", "Start check")).to_be_visible()
    # Native scroll inside the plugin shadow root does not reach window.
    viewport = page.viewport_size
    page.set_viewport_size({**viewport, "height": 320})
    role("button", "章节范围", "Chapter range").click()
    role("option", "指定章节范围", "Custom range").click()
    anchor = role("button", "起始章节", "First chapter")
    anchor.click()
    menu = page.get_by_role("listbox").last
    expect(menu).to_be_visible()
    page.wait_for_timeout(300)
    before = anchor.bounding_box()["y"]
    body = page.get_by_role("dialog").last.locator(".overflow-y-auto").first
    body.evaluate("el => el.scrollBy(0, 32)")
    page.wait_for_timeout(300)
    a, m = anchor.bounding_box(), menu.bounding_box()
    assert before - a["y"] > 20
    assert min(abs(m["y"] - a["y"] - a["height"] - 6), abs(a["y"] - m["y"] - m["height"] - 6)) < 2
    body.evaluate("el => el.scrollTop = el.scrollHeight")
    page.wait_for_timeout(250)
    assert anchor.bounding_box()["y"] + a["height"] <= body.bounding_box()["y"]
    expect(menu).to_be_hidden()
    page.set_viewport_size(viewport)
    page.keyboard.press("Escape")
    page.get_by_role("dialog").first.wait_for(state="hidden")
    if not role("tab", "目录", "Contents").is_visible() and preferences.is_visible():
        click("关闭 AI 面板", "Close AI Panel")
        expect(preferences).to_be_hidden()
    prose.click()
    page.keyboard.press("Control+Home")
    page.keyboard.press("Shift+ArrowRight")
    page.keyboard.press("Shift+ArrowRight")
    lookup = role("button", "查找相关设定", "Find in codex")
    lookup.wait_for()
    capture("selection-link")
    lookup.click()
    codex = role("textbox", "搜索设定", "Search codex")
    expect(codex).to_have_value("渡船")
    locate = role("button", "在正文中查找「渡船」", "Find “渡船” in manuscript")
    locate.wait_for()
    capture("codex-link")
    locate.click()
    expect(search).to_have_value("渡船")
    hit = page.locator("button").filter(has=page.locator("mark")).first
    hit.wait_for()
    expect(page.get_by_role("dialog").last.locator("mark")).to_have_count(1)
    capture("prose-results")
    hit.click()
    expect(page.locator(".yf-find-active").first).to_have_text("渡船")
    capture("prose-highlight")
    click("返回阅读位置", "Back to reading")
    page.keyboard.press("Control+Shift+f")
    expect(search).to_have_value("潮痕")
    expect(page.get_by_role("dialog").last).to_contain_text("全部资料类型" if zh else "All material types")
    page.keyboard.press("Escape")
    page.get_by_role("dialog").first.wait_for(state="hidden")
    click("清空设定搜索", "Clear codex search")
    expect(codex).to_have_value("")
    expect(prose).to_have_text(sentence)
    print(locale, width, "codex round trip and unchanged manuscript OK", flush=True)

    left = role("separator", "拖拽调整左栏宽度", "Drag to resize the left panel")
    right = role("separator", "拖拽调整右栏宽度", "Drag to resize the right panel")
    if width >= 1400:
        for grip, delta in [(left, -32), (right, -32)]:
            box = grip.bounding_box()
            page.mouse.move(box["x"] + 2, box["y"] + 120)
            page.mouse.down()
            page.mouse.move(box["x"] + delta + 2, box["y"] + 120, steps=4)
            page.mouse.up()
        expect(left).to_have_attribute("aria-valuenow", "256")
        expect(right).to_have_attribute("aria-valuenow", "416")
        right.press("ArrowLeft")
        expect(right).to_have_attribute("aria-valuenow", "424")
        right.press("ArrowRight")
        page.set_viewport_size({"width": 860, "height": 900})
        # The host may collapse its own sidebar here. Test the plugin's available width.
        page.wait_for_timeout(450)
        if prose.evaluate("el => el.getRootNode().host.clientWidth") >= 760:
            expect(right).to_be_visible()
            expect(left).to_be_hidden()
            assert prose.bounding_box()["x"] + prose.bounding_box()["width"] <= right.bounding_box()["x"]
            capture("two-column")
        page.set_viewport_size({"width": 700, "height": 900})
        expect(right).to_be_hidden()
        page.set_viewport_size({"width": width, "height": 900})
        expect(right).to_have_attribute("aria-valuenow", "416")
        expect(left).to_have_attribute("aria-valuenow", "256")
        capture("resized")
    for cn, en in [("章纲", "Outline"), ("设定", "Codex"), ("档案", "Archives")]:
        role("tab", cn, en).click()
        assert role("tab", cn, en).get_attribute("aria-selected") == "true"
    click("跨章追溯", "Trace across chapters")
    click("正文线索", "Manuscript matches")
    page.get_by_placeholder("搜索人物、物件或事件" if zh else "Search people, objects, or events").fill("潮痕")
    expect(role("button", "定位原文", "Go to passage")).to_be_visible()
    capture("trace")
    click("定位原文", "Go to passage")
    expect(role("button", "返回阅读位置", "Back to reading")).to_be_visible()
    print(locale, width, "editing intensity, writer comparison, quick chat and archive trace OK", flush=True)
    page.reload(wait_until="domcontentloaded")
    page.wait_for_timeout(1800)
    page.keyboard.press("Escape")
    click("砚田", "Yanfield")
    page.wait_for_timeout(1200)
    if role("heading", "我的书架", "My library").is_visible():
        page.get_by_text(title, exact=True).first.click()
    if role("link", "打开编辑器", "Open editor").is_visible():
        role("link", "打开编辑器", "Open editor").click()
    page.get_by_text(sentence, exact=True).first.wait_for()
    if width >= 1400:
        expect(left).to_have_attribute("aria-valuenow", "256")
        expect(right).to_have_attribute("aria-valuenow", "416")
        capture("restored")
        click("更多操作", "More actions")
        reset = role("menuitem", "恢复默认面板布局", "Reset panel layout")
        reset.wait_for()
        capture("reset-menu")
        reset.click()
        expect(left).to_have_attribute("aria-valuenow", "288")
        expect(right).to_have_attribute("aria-valuenow", "384")
        capture("reset")
        left.press("ArrowLeft")
        expect(left).to_have_attribute("aria-valuenow", "280")
        left.dblclick()
        expect(left).to_have_attribute("aria-valuenow", "288")
        print(locale, width, "resize, reload and reset OK", flush=True)
    assert not errors, errors
    print(locale, width, "settings, backup preview, search, version restore and reopen OK", flush=True)
    if zh:
        role("tab", "目录", "Contents").click()
        click("沉浸模式", "Immersive mode")
        role("button", "沉浸模式", "Immersive mode").wait_for(state="hidden")
        page.keyboard.press("Escape")
        role("button", "沉浸模式", "Immersive mode").wait_for()
        if width >= 1400:
            expect(right).to_be_visible()
        click("新建卷", "New volume")
        dialog.get_by_role("textbox").first.fill("归港")
        dialog.get_by_role("textbox").first.press("Enter")
        page.get_by_text("归港", exact=True).first.wait_for()
        click("章节操作", "Chapter actions")
        page.get_by_role("menuitem", name=re.compile("移入.*归港")).click()
        page.get_by_role("button", name=re.compile("第2卷.*归港.*1 章")).wait_for()
        click("新建章", "New chapter")
        dialog.get_by_role("textbox").first.fill("未发出的信")
        dialog.get_by_role("textbox").first.press("Enter")
        page.get_by_text("未发出的信", exact=True).first.wait_for()
        page.get_by_role("button", name="章节操作", exact=True).last.click()
        role("menuitem", "删除章节", "Delete chapter").click()
        click("删除", "Delete")
        page.get_by_text("未发出的信", exact=True).first.wait_for(state="hidden")
        page.get_by_text(sentence, exact=True).first.wait_for()
        print("chapter move, create and delete OK", flush=True)
    print(locale, width, "settings, create, edit, save and reopen OK")
    # A toast must leave the assistant input and footer clickable.
    click("更多操作", "More actions")
    role("menuitem", "恢复默认面板布局", "Reset panel layout").click()
    if not preferences.is_visible():
        page.keyboard.press("Alt+j")
    preferences.wait_for()
    toast = page.locator(".yf-toast-stack")
    expect(toast).to_contain_text("已恢复默认面板布局" if zh else "Panel layout reset")
    input_area = page.locator(".ai-surface [data-yf-assistant-input]").first
    assert toast.bounding_box()["y"] + toast.bounding_box()["height"] <= input_area.bounding_box()["y"] - 7
    capture("assistant-notice")
    # Replay the running state without a provider, network cost or timing races.
    if not preferences.is_visible():
        page.keyboard.press("Alt+j")
    preferences.wait_for()
    patch_settings = lambda r: r.request.method == "PATCH" and urlsplit(r.url).path == "/yanfield/api/settings"
    click("更多操作", "More actions")
    role("menuitem", "设置", "Settings").click()
    click("AI 与上下文", "AI & context")
    context_options = role("button", "高级设置 · 上下文与输出", "Advanced · Context and output")
    context_options.click()
    output = role("slider", "单次输出上限", "Max output per call")
    tokens = role("slider", "单任务用量上限", "Tokens per task")
    cost = role("slider", "单任务预估费用上限", "Estimated cost per task")
    with page.expect_response(patch_settings) as limit_response:
        output.press("ArrowRight")
        tokens.press("ArrowRight")
        cost.press("ArrowRight")
    limits = limit_response.value.json()
    assert limits["defaultContext"]["maxTokens"] == 250
    assert limits["agentTokenLimit"] == 1000
    assert limits["agentCostLimit"] == 0.01
    budget = role("combobox", "上下文预算", "Context budget")
    budget.select_option("custom")
    custom = role("spinbutton", "自定义上限（tokens）", "Custom limit (tokens)")
    custom.fill("2000001")
    expect(role("button", "应用", "Apply")).to_be_disabled()
    custom.fill("24000")
    with page.expect_response(patch_settings) as budget_response:
        click("应用", "Apply")
    assert budget_response.value.json()["defaultContext"]["contextBudget"] == 24000
    capture("settings-limits")
    click("关闭设置", "Close settings")
    expect(role("button", "关闭设置", "Close settings")).to_be_hidden()

    preview = "船靠岸了。" if zh else "The ferry arrived."
    run = {}

    def progress(route):
        request = route.request.post_data_json
        assert request["context"]["maxTokens"] == 250
        assert request["context"]["contextBudget"] == 24000
        run.update(id="run_progress", novelId=request["novelId"], chapterId=request["chapterId"],
                   request=request["message"], status="running", summary="", error="", preview=preview,
                   changes=[], references=[], model="local", provider="Test", updatedAt="2026-01-01T00:00:00Z",
                   usage=dict(promptTokens=300, completionTokens=50, totalTokens=350, latencyMs=1200,
                              cachedInputTokens=100, cacheReportedInputTokens=300,
                              reportedCost=dict(amount=0.000402, currency="CNY", complete=True,
                                                source="deepseek-pricing")),
                   steps=[dict(id="a", tool="read", label="读取材料", status="complete", detail=""),
                          dict(id="b", tool="edit_prose", label="写作与修订", status="running", detail="")])
        action = dict(id=run["id"], type="agent-run", label="任务与改动", payload=dict(runId=run["id"]))
        events = [dict(type="action", action=action), dict(type="agent", run=run)]
        route.fulfill(content_type="text/event-stream", body="".join(
            "data: " + json.dumps(event) + "\n\n" for event in events))

    page.route("**/yanfield/api/ai/agent", progress)
    page.route("**/yanfield/api/ai/agent/run_progress**", lambda route: route.fulfill(json=run))
    composer.fill("接着写。" if zh else "Continue writing.")
    click("发送", "Send")
    show = role("button", "查看执行详情", "Show task details")
    expect(show).to_have_attribute("aria-expanded", "false")
    expect(show).to_contain_text("已生成" if zh else "generated")
    ai = page.locator(".ai-surface").first
    notice = ai.locator("[data-yf-model-notice]")
    row = ai.locator("[data-yf-session-row]")
    session = row.get_by_role("button", name="接着写。" if zh else "Continue writing.", exact=True)
    session.wait_for()
    settings_link = notice.get_by_role("link")
    settings_link.wait_for()
    new_session = row.get_by_role("button", name="新建会话" if zh else "New Session", exact=True)
    new_session.wait_for()
    notice_rect = notice.bounding_box()
    row_rect = row.bounding_box()
    assert row_rect["y"] - (notice_rect["y"] + notice_rect["height"]) >= 7
    message_rect = notice.locator("span").bounding_box()
    link_rect = settings_link.bounding_box()
    assert link_rect["x"] - (message_rect["x"] + message_rect["width"]) >= 7
    assert session.bounding_box()["y"] >= row_rect["y"]
    assert row.evaluate("el => el.scrollWidth <= el.clientWidth")
    capture("assistant-spacing")
    expect(page.get_by_text(preview, exact=True)).to_have_count(0)
    capture("progress")
    show.click()
    page.get_by_text(preview, exact=True).wait_for()
    capture("details")
    click("收起执行详情", "Hide task details")
    expect(page.get_by_text(preview, exact=True)).to_have_count(0)
    expect(prose).to_have_text(sentence)
    assert not errors, errors
    usage = role("button", "查看本次用量与费用", "View This run usage and cost")
    usage.click()
    detail = role("dialog", "本次用量明细", "This run usage details")
    expect(detail).to_contain_text("¥0.000402")
    expect(detail).to_contain_text("按 DeepSeek 公示价计算" if zh else "At DeepSeek published rates")
    expect(detail).to_contain_text("300 tokens")
    expect(detail).to_contain_text("100 tokens")
    assert detail.evaluate("(el) => el.getBoundingClientRect().top >= 0 && el.getBoundingClientRect().bottom <= innerHeight")
    expect(detail).to_contain_text("200 tokens")
    capture("usage-cost")
    assert page.request.patch(url.split("?")[0] + "yanfield/api/settings",
                              data={"agentTokenLimit": 0, "agentCostLimit": 0,
                                    "defaultContext": {"maxTokens": 0, "contextBudget": 0}}).ok
    print(locale, width, "compact progress and in-place settings updates OK", flush=True)

    # Reuse the isolated stream fixture to review edits without calling a model.
    page.keyboard.press("Escape")
    expect(detail).to_be_hidden()
    chapter_url = url.split("?")[0] + "yanfield/api/chapters/" + run["chapterId"]
    chapter = page.request.get(chapter_url).json()
    revised = chapter["content"].replace("潮痕", "水印") + "<p>岸边的灯灭了。</p>"
    change = dict(id="revision", kind="chapter", state="pending", targetId=chapter["id"],
                  title=chapter["title"], before=chapter, after=dict(content=revised))
    change["check"] = dict(generated=18, forbidden=[], missing=[], changedNumbers=["840"], dialogueChanged=True)
    conflict = "前文提到船头的灯，建议核对位置。" if zh else "Check the location of the light against the original."
    change["drafts"] = [dict(content=revised.replace("岸边", "船头"), review=[dict(conflict=conflict, evidence="船头只挂着一盏灯。")])]
    run.update(status="ready", preview="", changes=[change])
    run["steps"][-1]["status"] = "complete"
    page.evaluate("""run => {
        window.dispatchEvent(new CustomEvent("yanfield:agent-updated", { detail: run }))
    }""", run)
    suggestion = page.get_by_text("查看复核建议" if zh else "Compare suggested edits", exact=True)
    expect(ai.get_by_text("数字或出现次数有变化，请核对「840」" if zh else
                          "Check “840” for changes in value or frequency.", exact=True)).to_be_visible()
    expect(ai.get_by_text("引语有变化，请核对原话和顺序。" if zh else
                          "Quoted text changed. Check the wording and order.", exact=True)).to_be_visible()
    capture("preservation")
    suggestion.click()
    expect(page.get_by_text(conflict, exact=True)).to_be_visible()
    page.evaluate("() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))")
    expect(suggestion).to_be_in_viewport(ratio=1)
    expect(page.get_by_text(conflict, exact=True)).to_be_in_viewport(ratio=1)
    expect(prose).to_have_text(sentence)
    capture("suggestion")
    suggestion.click()
    # Collapsing at the bottom must resume following new messages. A short
    # disclosure can close without a native scroll event.
    viewport = role("region", "对话消息", "Chat messages")
    def bottom_gap():
        page.evaluate("() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))")
        return viewport.evaluate("el => el.scrollHeight - el.scrollTop - el.clientHeight")

    assert bottom_gap() <= 2
    update = dict(run, incomplete=1, summary=("完成。" if zh else "Done. ") * 150)
    page.evaluate("""run => {
        window.dispatchEvent(new CustomEvent("yanfield:agent-updated", { detail: run }))
    }""", update)
    expect(ai.get_by_text(update["summary"].strip(), exact=True)).to_be_visible()
    gap = bottom_gap()
    assert gap <= 2, ("follow after collapse", gap)
    page.evaluate("""run => {
        window.dispatchEvent(new CustomEvent("yanfield:agent-updated", { detail: run }))
    }""", run)
    click("在正文中审阅改动", "Review changes in text")
    review = page.get_by_test_id("agent-inline-review")
    expect(review).to_be_visible()
    expect(review.locator("ins")).to_have_text(["水印", "岸边的灯灭了。"])
    expect(review.locator("del")).to_have_text(["潮痕"])

    def rgb(token):
        return "rgb(%d, %d, %d)" % tuple(bytes.fromhex(token.lstrip("#")))

    for theme in ["light", "dark"]:
        page.wait_for_timeout(300)
        colors = review.locator("ins, del").evaluate_all("""elements => elements.map(el => {
            const style = getComputedStyle(el)
            const token = name => style.getPropertyValue(name).trim()
            return [el.tagName, style.color, style.backgroundColor, style.textDecorationLine,
                    token("--jade"), token("--jade-soft"), token("--danger")]
        })""")
        for tag, color, background, decoration, jade, jade_soft, danger in colors:
            if tag == "INS":
                assert color == rgb(jade) and background == rgb(jade_soft)
                assert "line-through" not in decoration
            else:
                assert color == rgb(danger) and "line-through" in decoration
        capture("review-" + theme)
        click("切换主题", "Switch theme")
    click("返回正文编辑", "Back to editing")
    expect(prose).to_have_text(sentence)
    assert page.request.get(chapter_url).json()["content"] == chapter["content"]
    assert not errors, errors
    print(locale, width, "jade insertions, red deletions and unchanged manuscript OK", flush=True)

    run.update(status="complete", changes=[], summary="> " + sentence.replace("潮痕", "水印"),
               unverifiedQuotes=True, citations=[dict(chapterId=chapter["id"], title=chapter["title"],
               updatedAt=chapter["updatedAt"], occurrence=0, quote=sentence, before="", after="")])
    page.evaluate("""run => {
        window.dispatchEvent(new CustomEvent("yanfield:agent-updated", { detail: run }))
    }""", run)
    warning = page.get_by_text("部分引文未能逐字核对，请以正文为准。" if zh else
                               "Some quotes could not be matched exactly. Check the manuscript for the original wording.", exact=True)
    expect(warning).to_be_visible()
    warning.scroll_into_view_if_needed()
    capture("quote-check")
    assert not errors, errors
    print(locale, width, "quotation warning OK", flush=True)

    # Hold the first save while the author adjusts the font again and leaves.
    pending_saves = []
    def hold_first_save(route):
        if route.request.method == "PATCH" and "editorFontSize" in route.request.post_data_json and not pending_saves:
            pending_saves.append(route)
        else:
            route.continue_()

    page.route("**/yanfield/api/settings", hold_first_save)
    click("正文排版", "Typography")
    size = role("slider", "字号", "Font size")
    original = int(size.input_value())
    with page.expect_request(lambda r: r.method == "PATCH" and "editorFontSize" in (r.post_data_json or {})):
        size.press("ArrowRight")
    size.press("ArrowRight")
    page.keyboard.press("Escape")
    click("返回概览", "Back to overview")
    expect(prose).to_be_hidden()
    with page.expect_response(lambda r: patch_settings(r) and r.request.post_data_json.get("editorFontSize") == original + 2):
        pending_saves[0].continue_()
    assert page.request.get(url.split("?")[0] + "yanfield/api/settings").json()["editorFontSize"] == original + 2
    assert not errors, errors
    print(locale, width, "queued typography saved on exit OK", flush=True)
    page.close()


if __name__ == "__main__":
    with host() as url, sync_playwright() as playwright:
        anonymous = playwright.request.new_context()
        try:
            assert anonymous.get(url.split("?")[0] + "yanfield/api/novels").status in (401, 403)
        finally:
            anonymous.dispose()
        browser = playwright.chromium.launch(channel="chrome")
        try:
            for locale, width in [("zh-CN", 1440), ("en-US", 860)]:
                check(browser, url, locale, width)
        finally:
            browser.close()
