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
  const layoutChecks = {};
  const layoutSamples = [];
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
  const clickLabel = async (label, attribute = "aria-label") => evaluate(`(() => {
    function all(root, out = []) { for (const el of root.querySelectorAll('*')) { out.push(el); if (el.shadowRoot) all(el.shadowRoot, out); } return out; }
    const node = all(document).find((el) => el.tagName === 'BUTTON' && el.getAttribute(${JSON.stringify(attribute)}) === ${JSON.stringify(label)});
    if (!node) return false; node.click(); return true;
  })()`);
  const clickText = async (text, tag = "BUTTON") => evaluate(`(() => {
    function all(root, out = []) { for (const el of root.querySelectorAll('*')) { out.push(el); if (el.shadowRoot) all(el.shadowRoot, out); } return out; }
    const node = all(document).find((el) => el.tagName === ${JSON.stringify(tag)} && el.textContent?.trim() === ${JSON.stringify(text)});
    if (!node) return false; node.click(); return true;
  })()`);

  const setContainer = (width, height) => evaluate(`(() => {
    const root = document.getElementById('root');
    if (!root) return null;
    root.style.width = '${width}px';
    root.style.height = '${height}px';
    root.style.overflow = 'hidden';
    document.body.style.margin = '0';
    document.body.style.overflow = 'hidden';
    return { width: root.clientWidth, height: root.clientHeight };
  })()`);
  const resetContainer = () => evaluate(`(() => {
    const root = document.getElementById('root');
    if (!root) return null;
    root.style.width = '';
    root.style.height = '';
    root.style.overflow = '';
    document.body.style.overflow = '';
    return { width: root.clientWidth, height: root.clientHeight };
  })()`);
  const measureLayout = (label) => evaluate(`(() => {
    function all(root, out = []) { for (const el of root.querySelectorAll('*')) { out.push(el); if (el.shadowRoot) all(el.shadowRoot, out); } return out; }
    const nodes = all(document);
    const app = nodes.find((el) => el.classList && el.classList.contains('yf-app'));
    const root = document.getElementById('root');
    const visible = (el) => { const rect = el.getBoundingClientRect(); return rect.width > 0 && rect.height > 0; };
    const measure = (el) => el ? { scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, overflow: el.scrollWidth > el.clientWidth + 1 } : null;
    const targets = {};
    for (const el of nodes) {
      const key = el.getAttribute && el.getAttribute('data-yf-layout');
      if (key && visible(el)) targets[key] = measure(el);
    }
    return { label: ${JSON.stringify(label)}, document: measure(document.documentElement), root: measure(root), app: measure(app), targets };
  })()`);
  const rootOk = (sample) => Boolean(sample) && ["document", "root", "app"].every((key) => !sample[key] || !sample[key].overflow);
  const targetOk = (sample, name) => Boolean(sample && sample.targets && sample.targets[name]) && !sample.targets[name].overflow;
  const waitForLayout = async (name, timeout = 2500) => {
    const start = Date.now();
    let sample = await measureLayout(`wait-${name}`);
    while (!sample.targets[name] && Date.now() - start < timeout) {
      await sleep(150);
      sample = await measureLayout(`wait-${name}`);
    }
    return sample;
  };
  const waitForNoLayout = async (name, timeout = 2000) => {
    const start = Date.now();
    let sample = await measureLayout(`wait-no-${name}`);
    while (sample.targets[name] && Date.now() - start < timeout) {
      await sleep(150);
      sample = await measureLayout(`wait-no-${name}`);
    }
    return !sample.targets[name];
  };
  const openSettings = async (section) => {
    await evaluate(`window.dispatchEvent(new CustomEvent('yanfield:open-settings', { detail: { section: ${JSON.stringify(section)} } }))`);
    return waitForLayout("settings");
  };
  const openReview = async (novelId, tab) => {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await evaluate(`window.dispatchEvent(new CustomEvent('yanfield:open-review-workbench', { detail: { novelId: ${JSON.stringify(novelId)}, tab: ${JSON.stringify(tab)} } }))`);
      const sample = await waitForLayout("review", 1200);
      if (sample.targets.review) return sample;
    }
    return waitForLayout("review", 1000);
  };
  const openCompare = async () => {
    await ensureAi();
    await clickLabel("多模型对比");
    return waitForLayout("compare", 3500);
  };
  const closeSettings = async () => {
    await clickLabel("关闭设置");
    await clickLabel("Close settings");
    await waitForNoLayout("settings");
  };
  const closeSheet = async (name) => {
    await clickLabel("关闭");
    await clickLabel("Close");
    await waitForNoLayout(name);
  };
  const aiVisible = () => evaluate(`(() => {
    function all(root, out = []) { for (const el of root.querySelectorAll('*')) { out.push(el); if (el.shadowRoot) all(el.shadowRoot, out); } return out; }
    const aside = all(document).find((el) => el.tagName === 'ASIDE' && el.getAttribute('aria-label') === 'AI 协作面板');
    const rect = aside?.getBoundingClientRect();
    return Boolean(rect && rect.width > 0 && rect.height > 0);
  })()`);
  const ensureAi = async () => {
    if (!(await aiVisible())) await clickLabel("AI 面板");
    await sleep(350);
  };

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

    // N06/N09/N10/N11: 1440×900 window with a 390px plugin container.
    await setContainer(390, 844);
    await sleep(400);
    const containerRoot = await measureLayout("1440x390-root");
    layoutSamples.push(containerRoot);
    layoutChecks.N06 = rootOk(containerRoot);

    const containerSettings = await openSettings("data");
    await sleep(200);
    layoutSamples.push(containerSettings);
    const scrollBefore = await evaluate(`(() => {
      function all(root, out = []) { for (const el of root.querySelectorAll('*')) { out.push(el); if (el.shadowRoot) all(el.shadowRoot, out); } return out; }
      const target = all(document).find((el) => el.getAttribute && el.getAttribute('data-yf-layout') === 'settings');
      if (!target) return -1;
      target.scrollTop = 1000;
      return target.scrollTop;
    })()`);
    await clickText("关于", "BUTTON");
    await sleep(400);
    const scrollAfter = await evaluate(`(() => {
      function all(root, out = []) { for (const el of root.querySelectorAll('*')) { out.push(el); if (el.shadowRoot) all(el.shadowRoot, out); } return out; }
      const target = all(document).find((el) => el.getAttribute && el.getAttribute('data-yf-layout') === 'settings');
      return target ? target.scrollTop : -1;
    })()`);
    layoutChecks.N10 = scrollBefore > 0 && scrollAfter === 0;
    layoutChecks.N11 = targetOk(containerSettings, "settings");
    await closeSettings();

    const containerReader = await openReview(novel.id, "reader");
    await sleep(200);
    layoutSamples.push(containerReader);
    layoutChecks.N11 = layoutChecks.N11 && targetOk(containerReader, "review") && targetOk(containerReader, "reader");
    await closeSheet("review");

    const containerAudit = await openReview(novel.id, "audit");
    await sleep(200);
    layoutSamples.push(containerAudit);
    layoutChecks.N11 = layoutChecks.N11 && targetOk(containerAudit, "review") && targetOk(containerAudit, "audit");
    await closeSheet("review");

    const containerCompare = await openCompare();
    await sleep(200);
    layoutSamples.push(containerCompare);
    layoutChecks.N11 = layoutChecks.N11 && targetOk(containerCompare, "compare");
    await closeSheet("compare");

    // N09: hand-off from the left drawer atomically switches to the AI drawer.
    await clickLabel("切换目录栏");
    await sleep(400);
    const leftBefore = await evaluate(`(() => {
      function all(root, out = []) { for (const el of root.querySelectorAll('*')) { out.push(el); if (el.shadowRoot) all(el.shadowRoot, out); } return out; }
      const left = all(document).find((el) => el.getAttribute && el.getAttribute('data-yf-drawer-side') === 'left');
      const rect = left?.getBoundingClientRect();
      return Boolean(rect && rect.width > 0 && rect.height > 0);
    })()`);
    await evaluate(`window.dispatchEvent(new CustomEvent('yanfield:hand-off'))`);
    await sleep(900);
    const handoff = await evaluate(`(() => {
      function all(root, out = []) { for (const el of root.querySelectorAll('*')) { out.push(el); if (el.shadowRoot) all(el.shadowRoot, out); } return out; }
      const left = all(document).find((el) => el.getAttribute && el.getAttribute('data-yf-drawer-side') === 'left');
      const leftRect = left?.getBoundingClientRect();
      const aside = all(document).find((el) => el.tagName === 'ASIDE' && el.getAttribute('aria-label') === 'AI 协作面板');
      const rightRect = aside?.getBoundingClientRect();
      return { left: Boolean(leftRect && leftRect.width > 0 && leftRect.height > 0), right: Boolean(rightRect && rightRect.width > 0 && rightRect.height > 0) };
    })()`);
    layoutChecks.N09 = leftBefore && !handoff.left && handoff.right;

    // N07: 390×844 mobile viewport.
    window.setContentSize(390, 844);
    await resetContainer();
    await sleep(500);
    const mobileRoot = await measureLayout("390x844-root");
    layoutSamples.push(mobileRoot);
    const mobileSettings = await openSettings("data");
    await sleep(200);
    layoutSamples.push(mobileSettings);
    await closeSettings();
    const mobileReader = await openReview(novel.id, "reader");
    await sleep(200);
    layoutSamples.push(mobileReader);
    await closeSheet("review");
    const mobileAudit = await openReview(novel.id, "audit");
    await sleep(200);
    layoutSamples.push(mobileAudit);
    await closeSheet("review");
    layoutChecks.N07 = rootOk(mobileRoot)
      && targetOk(mobileSettings, "settings")
      && targetOk(mobileReader, "reader")
      && targetOk(mobileAudit, "audit");

    // N08: 430×932 mobile viewport + compare.
    window.setContentSize(430, 932);
    await resetContainer();
    await sleep(500);
    const mobile430Root = await measureLayout("430x932-root");
    layoutSamples.push(mobile430Root);
    const mobile430Compare = await openCompare();
    await sleep(200);
    layoutSamples.push(mobile430Compare);
    layoutChecks.N08 = rootOk(mobile430Root) && targetOk(mobile430Compare, "compare");
    await closeSheet("compare");
    await clickLabel("关闭 AI 面板");
    await clickLabel("Close AI panel");
    await sleep(300);

    window.setContentSize(1440, 900);
    await resetContainer();
    await sleep(500);

    const ok = externalRequests.length === 0 && failedRequests.length === 0 && pageErrors.length === 0
      && Object.values(layoutChecks).every(Boolean);
    console.log(JSON.stringify({
      event: "yanfield-offline-smoke",
      ok,
      externalRequests,
      failedRequests,
      pageErrors,
      layoutChecks,
      layoutSamples,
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
