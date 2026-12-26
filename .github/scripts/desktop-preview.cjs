// Exercise the real Electron renderer and xterm without launching a user's shell.
const { chromium } = require("playwright");
const { freshWorkspace } = require("../../Windows/src/workspace.cjs");
const { pathToFileURL } = require("node:url");
const path = require("node:path");
const fs = require("node:fs");
(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: {width: 1280, height: 800} });
    await page.route(/^https?:/, route => route.abort());
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.addInitScript(workspace => {
      const noop = async () => {};
      let write;
      window.omux = {
        electronVersion: "preview", platform: "linux",
        workspace: {load: async () => workspace, save: noop, branch: async () => ({}),
          commands: async () => [], appearance: async () => ({})},
        terminal: {onOutput: fn => { write = fn; }, onExit: noop, resize: noop, close: noop,
          wslProfiles: async () => [], runningCount: async () => 1,
          start: async ({id}) => {
            window.feed = chunk => write(id, chunk);
            write(id, "\x1b[32momux\x1b[0m ~/project $ git status\r\nOn branch main\r\n" +
              "nothing to commit, working tree clean\r\n\r\n\x1b[32momux\x1b[0m ~/project $ ");
            return {name: "Bash"};
          }}
      };
    }, freshWorkspace());
    const started = performance.now();
    await page.goto(pathToFileURL(path.resolve("Windows/dist/index.html")).href);
    await page.waitForSelector(".xterm-screen", { timeout: 10000 });
    await page.waitForFunction(() => document.querySelector("#shell-count").textContent.includes("1"),
      null, {timeout: 10000});
    if (errors.length) throw Error(errors.join("\n"));
    fs.mkdirSync("reports/screenshots", {recursive: true});
    await page.screenshot({path: "reports/screenshots/terminal.png"});
    await require("./renderer-budget.cjs")(page, "Terminal", started, async () => {
      await page.evaluate(() => new Promise(resolve => {
        window.feed("Checking repository status\r\n".repeat(500));
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }));
    });
    if (errors.length) throw Error(errors.join("\n"));
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
