/** Electron-rendered zero-external-request smoke for the Standalone build. */
const { app, BrowserWindow, session } = require("electron");

const targetUrl = process.env.YANFIELD_OFFLINE_URL;
const profile = process.env.YANFIELD_OFFLINE_PROFILE;
if (profile) app.setPath("userData", profile);
app.disableHardwareAcceleration();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

app.whenReady().then(async () => {
  const externalRequests = [];
  const failedRequests = [];
  const pageErrors = [];
  const window = new BrowserWindow({
    show: false,
    width: 1440,
    height: 900,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  const webSession = session.defaultSession;
  webSession.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*"] }, (details, callback) => {
    try {
      const host = new URL(details.url).hostname;
      if (host === "127.0.0.1" || host === "localhost" || host === "[::1]" || host === "::1") return callback({ cancel: false });
      externalRequests.push(details.url);
      return callback({ cancel: true });
    } catch {
      return callback({ cancel: false });
    }
  });
  webSession.webRequest.onErrorOccurred({ urls: ["http://*/*", "https://*/*"] }, (details) => {
    failedRequests.push({ url: details.url, error: details.error });
  });
  webSession.webRequest.onCompleted({ urls: ["http://*/*", "https://*/*"] }, (details) => {
    if (details.statusCode >= 400) failedRequests.push({ url: details.url, status: details.statusCode });
  });
  window.webContents.on("page-error", (_event, error) => pageErrors.push(error.message));

  const evaluate = (code) => window.webContents.executeJavaScript(code, true);
  const clickLabel = async (label, attribute = "text") => evaluate(`(() => {
    function all(root, out = []) { for (const el of root.querySelectorAll('*')) { out.push(el); if (el.shadowRoot) all(el.shadowRoot, out); } return out; }
    const node = all(document).find((el) => el.tagName === 'BUTTON' && el.getAttribute(${JSON.stringify(attribute)}) === ${JSON.stringify(label)});
    if (!node) return false; node.click(); return true;
  })()`);
  const clickText = async (text, tag = "BUTTON") => evaluate(`(() => {
    function all(root, out = []) { for (const el of root.querySelectorAll('*')) { out.push(el); if (el.shadowRoot) all(el.shadowRoot, out); } return out; }
    const node = all(document).find((el) => el.tagName === ${JSON.stringify(tag)} && el.textContent?.trim() === ${JSON.stringify(text)});
    if (!node) return false; node.click(); return true;
  })()`);

  try {
    await window.loadURL(targetUrl);
    await sleep(700);
    await clickText("跳过，稍后配置");
    await clickText("Skip for now");
    await sleep(500);

    const novel = await evaluate(`fetch('/yanfield/api/novels').then((response) => response.json()).then((data) => data.items[0])`);
    if (!novel?.id) throw new Error("no seeded novel");
    await clickText(novel.title, "A");
    await sleep(600);
    await clickText("打开编辑器", "A");
    await clickText("Open editor", "A");
    await sleep(900);

    await clickLabel("切换主题");
    await clickLabel("Switch theme");
    await sleep(200);
    await clickLabel("切换目录栏");
    await clickLabel("Toggle contents panel");
    await sleep(250);
    await clickText("关闭");
    await clickText("Close");
    await sleep(200);
    await clickLabel("AI 面板");
    await clickLabel("AI panel");
    await sleep(300);
    await clickLabel("关闭 AI 面板");
    await clickLabel("Close AI panel");
    await sleep(200);

    await evaluate(`window.dispatchEvent(new CustomEvent('yanfield:open-review-workbench', { detail: { novelId: ${JSON.stringify(novel.id)}, tab: 'reader' } }))`);
    await sleep(600);
    await clickText("关闭");
    await clickText("Close");
    await sleep(200);
    await evaluate(`window.dispatchEvent(new CustomEvent('yanfield:open-settings', { detail: { section: 'data' } }))`);
    await sleep(600);
    await clickLabel("关闭设置");
    await clickLabel("Close settings");
    await sleep(1500);

    const ok = externalRequests.length === 0 && failedRequests.length === 0 && pageErrors.length === 0;
    console.log(JSON.stringify({
      event: "yanfield-offline-smoke",
      ok,
      externalRequests,
      failedRequests,
      pageErrors,
    }));
    window.destroy();
    app.exit(ok ? 0 : 1);
  } catch (error) {
    console.log(JSON.stringify({
      event: "yanfield-offline-smoke",
      ok: false,
      externalRequests,
      failedRequests,
      pageErrors: [...pageErrors, error instanceof Error ? error.message : String(error)],
    }));
    window.destroy();
    app.exit(1);
  }
});
