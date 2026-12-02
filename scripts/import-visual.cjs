/** Import dialog visual capture for review. Run with Electron against a standalone server. */
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

const target = process.env.IMPORT_VISUAL_URL || "http://127.0.0.1:3211";
const outDir = process.env.IMPORT_VISUAL_OUT || path.join(process.cwd(), "import-visual");
const profile = process.env.IMPORT_VISUAL_PROFILE;
if (profile) app.setPath("userData", profile);
app.commandLine.appendSwitch("force-device-scale-factor", "1");
app.disableHardwareAcceleration();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const txt = [
  "第一章 空信",
  "退潮比账本上记的早了两刻。周晚把油布账本摊在石阶上，潮气从纸页里慢慢退出去。",
  "第二章 回潮",
  "入夜后潮水回来，沿着旧码头一寸寸爬高。她听见木桩在暗处发出细小的开裂声。",
  "第三章 归舟",
  "天亮前最后一条船进了港，船头挂着熄灭的灯。",
  "第四章 旧账",
  "账本最后一页写着祖父的名字，墨迹被水浸开，像一小片退不掉的潮痕。",
].join("\n\n");
const txtBase64 = Buffer.from(txt, "utf8").toString("base64");

app.whenReady().then(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  const win = new BrowserWindow({
    show: true,
    width: 1440,
    height: 900,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  const errors = [];
  win.webContents.on("page-error", (_event, error) => errors.push(error.message));
  win.show();
  await sleep(800);

  const evaluate = (code) => win.webContents.executeJavaScript(code, true);
  const shot = async (name) => {
    await sleep(250);
    let image;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      try {
        image = await win.webContents.capturePage();
        break;
      } catch {
        await sleep(500);
      }
    }
    if (!image) throw new Error(`capture failed: ${name}`);
    fs.writeFileSync(path.join(outDir, name), image.toPNG());
    console.log("shot", name);
  };
  const size = async (width, height) => {
    win.setContentSize(width, height);
    await sleep(500);
  };
  const waitForText = async (text, timeout = 8000) => {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      const found = await evaluate(`(() => {
        function all(root, out = []) { for (const el of root.querySelectorAll('*')) { out.push(el); if (el.shadowRoot) all(el.shadowRoot, out); } return out; }
        return all(document).some((el) => (el.textContent || '').includes(${JSON.stringify(text)}));
      })()`);
      if (found) return true;
      await sleep(150);
    }
    return false;
  };
  const waitForAny = async (texts, timeout = 8000) => {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      const found = await evaluate(`(() => {
        function all(root, out = []) { for (const el of root.querySelectorAll('*')) { out.push(el); if (el.shadowRoot) all(el.shadowRoot, out); } return out; }
        const texts = ${JSON.stringify(texts)};
        return all(document).some((el) => texts.some((text) => (el.textContent || '').includes(text)));
      })()`);
      if (found) return true;
      await sleep(150);
    }
    return false;
  };
  const clickSelector = async (selector) => evaluate(`(() => {
    function all(root, out = []) { for (const el of root.querySelectorAll('*')) { out.push(el); if (el.shadowRoot) all(el.shadowRoot, out); } return out; }
    const node = all(document).find((el) => el.matches && el.matches(${JSON.stringify(selector)}));
    if (!node) return false; node.click(); return true;
  })()`);
  const clickImportEntry = async (where) => evaluate(`(() => {
    function all(root, out = []) { for (const el of root.querySelectorAll('*')) { out.push(el); if (el.shadowRoot) all(el.shadowRoot, out); } return out; }
    const nodes = all(document).filter((el) => el.getAttribute && el.getAttribute('data-yf-import-entry') === ${JSON.stringify(where)});
    const visible = nodes.find((el) => { const rect = el.getBoundingClientRect(); return rect.width > 0 && rect.right > 0 && rect.left < window.innerWidth; });
    const node = visible || nodes[0];
    if (!node) return false; node.click(); return true;
  })()`);
  const waitForImportDialog = async (timeout = 3000) => {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      const found = await evaluate(`(() => {
        function all(root, out = []) { for (const el of root.querySelectorAll('*')) { out.push(el); if (el.shadowRoot) all(el.shadowRoot, out); } return out; }
        return all(document).some((el) => el.getAttribute && el.getAttribute('data-yf-layout') === 'import-dialog');
      })()`);
      if (found) return true;
      await sleep(150);
    }
    return false;
  };
  const clickText = async (text) => evaluate(`(() => {
    function all(root, out = []) { for (const el of root.querySelectorAll('*')) { out.push(el); if (el.shadowRoot) all(el.shadowRoot, out); } return out; }
    const node = all(document).find((el) => el.tagName === 'BUTTON' && (el.textContent || '').trim() === ${JSON.stringify(text)});
    if (!node) return false; node.click(); return true;
  })()`);
  const openLibrary = async () => {
    await win.loadURL(`${target}/`);
    await sleep(500);
    await evaluate(`sessionStorage.setItem('yanfield:dsh-path', '/library')`);
    await win.loadURL(`${target}/`);
    await dismissOnboarding();
    await waitForAny(["我的书架", "My library"]);
    await waitForAny(["导入书稿", "Import manuscript"]);
    await sleep(400);
  };
  const openPath = async (pathname, marker, englishMarker) => {
    await win.loadURL(`${target}/`);
    await sleep(500);
    await evaluate(`sessionStorage.setItem('yanfield:dsh-path', ${JSON.stringify(pathname)})`);
    await win.loadURL(`${target}/`);
    await dismissOnboarding();
    return waitForText(locale === "en" && englishMarker ? englishMarker : marker, 8000);
  };
  const openDialog = async () => {
    const clicked = await clickSelector('[data-yf-import-entry="library"]');
    if (!clicked) throw new Error("library import entry not found");
    await waitForText("拖放文件到这里");
    await sleep(250);
  };
  const closeDialog = async () => {
    await evaluate(`(() => {
      function all(root, out = []) { for (const el of root.querySelectorAll('*')) { out.push(el); if (el.shadowRoot) all(el.shadowRoot, out); } return out; }
      const dialogs = all(document).filter((el) => el.getAttribute && el.getAttribute('role') === 'dialog');
      const dialog = dialogs.find((el) => el.querySelector('[data-yf-layout="import-dialog"]')) || dialogs[dialogs.length - 1];
      const button = dialog && [...dialog.querySelectorAll('button')].find((el) => ['关闭', 'Close'].includes(el.getAttribute('aria-label')));
      if (!button) return false; button.click(); return true;
    })()`);
    await sleep(400);
  };
  const injectFile = async () => {
    const ok = await evaluate(`(() => {
      function all(root, out = []) { for (const el of root.querySelectorAll('*')) { out.push(el); if (el.shadowRoot) all(el.shadowRoot, out); } return out; }
      const input = all(document).find((el) => el.tagName === 'INPUT' && el.type === 'file');
      if (!input) return false;
      const bytes = Uint8Array.from(atob(${JSON.stringify(txtBase64)}), (c) => c.charCodeAt(0));
      const file = new File([bytes], '潮信.txt', { type: 'text/plain' });
      const transfer = new DataTransfer();
      transfer.items.add(file);
      input.files = transfer.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    if (!ok) throw new Error("file input not found");
    await waitForText("第二章 回潮");
    await sleep(3600);
  };
  const partialSelection = async () => {
    await evaluate(`(() => {
      function all(root, out = []) { for (const el of root.querySelectorAll('*')) { out.push(el); if (el.shadowRoot) all(el.shadowRoot, out); } return out; }
      const dialog = all(document).find((el) => el.getAttribute && el.getAttribute('data-yf-layout') === 'import-dialog');
      if (!dialog) return false;
      const boxes = [...dialog.querySelectorAll('input[type=checkbox]')];
      if (boxes[2]) boxes[2].click();
      const expand = dialog.querySelector('button[aria-expanded="false"]');
      if (expand) expand.click();
      return true;
    })()`);
    await sleep(300);
  };
  const dialogOverflow = () => evaluate(`(() => {
    function all(root, out = []) { for (const el of root.querySelectorAll('*')) { out.push(el); if (el.shadowRoot) all(el.shadowRoot, out); } return out; }
    const dialog = all(document).find((el) => el.getAttribute && el.getAttribute('data-yf-layout') === 'import-dialog');
    const panel = all(document).find((el) => el.getAttribute && el.getAttribute('role') === 'dialog');
    const rect = panel?.getBoundingClientRect();
    return { dialog: dialog ? { scrollWidth: dialog.scrollWidth, clientWidth: dialog.clientWidth } : null, panel: rect ? { width: rect.width, left: rect.left, right: rect.right } : null };
  })()`);
  const setLocale = async (locale) => {
    await evaluate(`localStorage.setItem('yanfield:locale', ${JSON.stringify(locale)})`);
  };
  const dismissOnboarding = async () => {
    await evaluate(`(() => {
      function all(root, out = []) { for (const el of root.querySelectorAll('*')) { out.push(el); if (el.shadowRoot) all(el.shadowRoot, out); } return out; }
      const node = all(document).find((el) => el.tagName === 'BUTTON' && ['跳过，稍后配置', 'Skip for now'].includes((el.textContent || '').trim()));
      if (!node) return false; node.click(); return true;
    })()`);
    await sleep(500);
  };
  const openSettings = async () => {
    await openPath("/settings", "设置", "Settings");
    await sleep(800);
    const clicked = await clickText("数据");
    if (!clicked && locale === "en") await clickText("Data");
    await sleep(800);
    await evaluate(`(() => {
      function all(root, out = []) { for (const el of root.querySelectorAll('*')) { out.push(el); if (el.shadowRoot) all(el.shadowRoot, out); } return out; }
      for (const el of all(document)) {
        if (el.scrollHeight > el.clientHeight + 4) el.scrollTop = 0;
      }
      return true;
    })()`);
    const ready = await waitForAny(["本地备份", "Local backup", "导入书稿", "Import manuscript"], 5000);
    await evaluate(`(() => {
      function all(root, out = []) { for (const el of root.querySelectorAll('*')) { out.push(el); if (el.shadowRoot) all(el.shadowRoot, out); } return out; }
      const entry = all(document).find((el) => el.getAttribute && el.getAttribute('data-yf-import-entry') === 'settings');
      if (entry && entry.scrollIntoView) entry.scrollIntoView({ block: 'center' });
      return Boolean(entry);
    })()`);
    await sleep(400);
    return ready;
  };
  const openEditor = async (novelId, mobile) => {
    await openPath(`/editor/${novelId}`, "目录", "Contents");
    await sleep(700);
    if (mobile) {
      await evaluate(`(() => {
        function all(root, out = []) { for (const el of root.querySelectorAll('*')) { out.push(el); if (el.shadowRoot) all(el.shadowRoot, out); } return out; }
        const left = all(document).find((el) => el.getAttribute && el.getAttribute('data-yf-drawer-side') === 'left');
        const rect = left?.getBoundingClientRect();
        if (rect && rect.width > 0 && rect.height > 0 && rect.right > 0) return true;
        const node = all(document).find((el) => el.tagName === 'BUTTON' && (el.getAttribute('aria-label') === '切换目录栏' || el.getAttribute('aria-label') === 'Toggle contents panel'));
        if (!node) return false; node.click(); return true;
      })()`);
      await sleep(1200);
    }
  };

  let locale = "zh";
  try {
    await win.loadURL(`${target}/`);
    await sleep(700);
    await dismissOnboarding();

    const novels = await evaluate(`fetch('/yanfield/api/novels').then((response) => response.json())`);
    const novelId = novels?.items?.[0]?.id;
    if (!novelId) throw new Error("no seeded novel for editor capture");

    for (const [code, label] of [["zh", "zh"], ["en", "en"]]) {
      locale = code;
      await win.loadURL(`${target}/`);
      await sleep(500);
      await setLocale(code);
      await openLibrary();
      await waitForText(code === "en" ? "My library" : "我的书架");
      await sleep(500);

      for (const [width, height] of [[1440, 900], [1440, 390], [860, 900], [390, 844]]) {
        await size(width, height);
        await shot(`${label}-library-${width}x${height}.png`);
      }

      for (const [width, height] of [[1440, 900], [860, 900], [390, 844], [1440, 390]]) {
        await size(width, height);
        await openDialog();
        await injectFile();
        await partialSelection();
        if (width === 390) {
          const mobile = await dialogOverflow();
          console.log(label, "mobile dialog", JSON.stringify(mobile));
        }
        await shot(`${label}-import-${width}x${height}.png`);
        await closeDialog();
      }

      await size(1440, 900);
      const settingsOk = await openSettings();
      await shot(`${label}-settings-1440x900.png`);
      await size(390, 844);
      await clickSelector('[data-yf-import-entry="settings"]');
      await waitForText(code === "en" ? "Drop a file here" : "拖放文件到这里");
      await shot(`${label}-settings-dialog-390x844.png`);
      await closeDialog();
      await size(1440, 900);

      await openEditor(novelId, false);
      await shot(`${label}-editor-1440x900.png`);
      await size(390, 844);
      await openEditor(novelId, true);
      const treeEntry = await evaluate(`(() => {
        function all(root, out = []) { for (const el of root.querySelectorAll('*')) { out.push(el); if (el.shadowRoot) all(el.shadowRoot, out); } return out; }
        const node = all(document).find((el) => el.getAttribute && el.getAttribute('data-yf-import-entry') === 'chapter-tree');
        const rect = node?.getBoundingClientRect();
        return { found: Boolean(node), rect: rect ? { width: rect.width, height: rect.height, left: rect.left, right: rect.right } : null };
      })()`);
      console.log(label, "tree entry", JSON.stringify(treeEntry), "settings", settingsOk);
      await shot(`${label}-editor-390x844.png`);
      await clickImportEntry("chapter-tree");
      if (!(await waitForImportDialog(2000))) {
        await clickImportEntry("chapter-tree");
        await waitForImportDialog(3000);
      }
      await shot(`${label}-editor-dialog-390x844.png`);
    }

    if (errors.length) throw new Error(`page errors: ${errors.join(" | ")}`);
    console.log("import visual ok", outDir);
    app.quit();
  } catch (error) {
    console.error("import visual FAILED:", error.stack || error.message);
    app.exit(1);
  }
});
