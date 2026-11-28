// Pictures of UwUMail's main screens, for looking over the interface (.github/workflows/screenshots.yml).
// The app runs as the browser demo (made-up sample data, no mailbox) from a Vite dev server, and this
// script drives Chrome over the DevTools protocol: a headless Chrome on this machine pretending to be
// phones and foldables ("chrome"), or Chrome on a running Android emulator ("android"). It is not the
// installed app: system bars, safe areas and the Android-only settings are missing. Needs Node 24.
//
//   node scripts/screenshots.mjs chrome|android [output folder]
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, openSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const APP = "http://localhost:1420/";
const DEVTOOLS = "http://127.0.0.1:9222";
const USER_AGENT =
  "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";

// CSS pixels and density. The foldables' sizes come from third-party lists; Samsung gives none.
export const SIZES = [
  { name: "phone-360x800", width: 360, height: 800, scale: 3 },
  { name: "fold7-outer-412x960", width: 412, height: 960, scale: 2.625 },
  { name: "fold7-inner-750x832", width: 750, height: 832, scale: 2.625 },
  { name: "fold7-inner-984x1092", width: 984, height: 1092, scale: 2 },
  { name: "fold8-outer-416x657", width: 416, height: 657, scale: 3 },
  { name: "fold8-inner-landscape-816x616", width: 816, height: 616, scale: 3 },
  { name: "fold8-inner-book-616x816", width: 616, height: 816, scale: 3 },
  { name: "fold8ultra-inner-645x715", width: 645, height: 715, scale: 3.5 },
  { name: "fold8ultra-inner-715x645", width: 715, height: 645, scale: 3.5 },
];

// `run` happens in the page once the app is up (see `inPage` for what it gets); it returns "skip"
// where the layout has no such screen. `ready` says when the screen is there.
export const SCREENS = [
  { name: "list", run: () => {}, ready: ({ $ }) => !!$("[data-thread-id]") },
  {
    name: "mail",
    run: ({ $, ui }) => ui.selectThread($("[data-thread-id]").dataset.threadId),
    ready: ({ button }) => !!button("Reply"),
  },
  {
    name: "compose",
    run: ({ ui }) =>
      ui.openCompose({
        mode: "new",
        to: [{ name: "Leni Wanders", email: "leni@wanders.example" }],
        subject: "Weekend plans",
        body: "Hi Leni,\n\nshall we meet on Saturday?\n\nMini",
      }),
    ready: ({ button }) => !!button("Send"),
  },
  {
    name: "mailboxes",
    // The phone layout only: tapping the mail tab again shows the overview.
    run: ({ $ }) => {
      const mail = $("nav.uwu-tabbar .uwu-tab");
      if (!mail) return "skip";
      mail.click();
    },
    ready: ({ $ }) => !$("[data-thread-id]"),
  },
  {
    name: "settings",
    // The phone has a settings tab with the list of sections; wider windows open the dialog.
    run: ({ all, ui }) => {
      const tab = all("nav.uwu-tabbar .uwu-tab").at(-1);
      if (tab) tab.click();
      else ui.openSettings();
    },
    ready: () => document.body.textContent.includes("Appearance"),
  },
  {
    name: "settings-appearance",
    run: ({ ui }) => ui.openSettings("appearance"),
    ready: () => document.body.textContent.includes("Theme"),
  },
  {
    name: "settings-accounts",
    run: ({ ui }) => ui.openSettings("accounts"),
    ready: () => document.body.textContent.includes("mini@pixelstudio.example"),
  },
  { name: "add-account", run: ({ ui }) => ui.setAddAccountOpen(true), ready: ({ $ }) => !!$('input[type="email"]') },
  {
    name: "calendar",
    run: ({ ui }) => ui.setSection("calendar"),
    ready: ({ button }) => !!button("Today"),
  },
  {
    name: "contacts",
    run: ({ ui }) => ui.setSection("contacts"),
    ready: ({ $ }) => !$("[data-thread-id]") && document.body.textContent.includes("Leni"),
  },
  { name: "welcome", welcome: true, run: () => {}, ready: ({ button }) => !!button("Get started") },
  {
    name: "welcome-account",
    welcome: true,
    run: async ({ $, button, sleep }) => {
      for (let step = 0; step < 6 && !$('input[type="email"]'); step++) {
        (button("Get started") ?? button("Continue"))?.click();
        await sleep(700);
      }
    },
    ready: ({ $ }) => !!$('input[type="email"]'),
  },
];

/** What `run` and `ready` get, built inside the page (it is sent there as source text). */
export function helpers() {
  const all = (selector) => [...document.querySelectorAll(selector)];
  return {
    $: (selector) => document.querySelector(selector),
    all,
    button: (label) =>
      all("button").find((each) => (each.getAttribute("aria-label") || each.textContent).trim() === label),
    sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
  };
}

// The Vite dev server hands out the same module the app uses, so this is the app's own UI state.
const inPage = (step) => `
  const { useUi } = await import("/src/state/ui.ts");
  return (${step})({ ...(${helpers})(), ui: useUi.getState() });`;

// A clean start for every picture: English, and onboarded unless the welcome is wanted.
const SEED = `if (window === top && location.origin === ${JSON.stringify(new URL(APP).origin)}) {
  localStorage.clear();
  const state = { language: "en", onboarded: !location.search.includes("welcome") };
  localStorage.setItem("uwumail.settings", JSON.stringify({ state, version: 1 }));
}`;

const CLOSED = "DevTools connection closed";
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function until(check, patience, what) {
  const deadline = Date.now() + patience;
  let last = "";
  for (;;) {
    try {
      if (await check()) return;
    } catch (error) {
      // Without a connection there is nothing left to wait for.
      if (error.message === CLOSED) throw error;
      last = ` (${error.message})`;
    }
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}${last}`);
    await sleep(500);
  }
}

/** One DevTools session with a page. Every command gives up after 30 s. */
function connect(url) {
  return new Promise((connected, refused) => {
    const socket = new WebSocket(url);
    const waiting = new Map();
    const errors = [];
    let last = 0;
    const opening = setTimeout(() => refused(new Error("DevTools didn't answer")), 10_000);
    const send = (method, params = {}) =>
      new Promise((done, fail) => {
        if (socket.readyState !== WebSocket.OPEN) return fail(new Error(CLOSED));
        const id = ++last;
        const timer = setTimeout(() => fail(new Error(`${method} timed out`)), 30_000);
        waiting.set(id, { done, fail, timer });
        socket.send(JSON.stringify({ id, method, params }));
      });
    socket.onopen = () => {
      clearTimeout(opening);
      connected({ send, errors, close: () => socket.close() });
    };
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(data);
      if (message.method === "Runtime.exceptionThrown") {
        const details = message.params.exceptionDetails;
        errors.push(details.exception?.description ?? details.text);
      }
      const command = waiting.get(message.id);
      if (!command) return;
      waiting.delete(message.id);
      clearTimeout(command.timer);
      if (message.error) command.fail(new Error(message.error.message));
      else command.done(message.result);
    };
    socket.onerror = () => {};
    socket.onclose = () => {
      clearTimeout(opening);
      for (const command of waiting.values()) {
        clearTimeout(command.timer);
        command.fail(new Error(CLOSED));
      }
      waiting.clear();
      refused(new Error(CLOSED));
    };
  });
}

async function evaluate(cdp, body) {
  const { result, exceptionDetails } = await cdp.send("Runtime.evaluate", {
    expression: `(async () => { ${body} })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  return result.value;
}

async function main(mode, folder) {
  const android = mode === "android";
  const out = resolve(folder);
  const desktop = fileURLToPath(new URL("../apps/desktop", import.meta.url));
  mkdirSync(out, { recursive: true });
  const note = (text) => {
    console.log(text);
    appendFileSync(join(out, "report.txt"), `${text}\n`);
  };

  const children = [];
  process.on("exit", () => children.forEach((child) => child.kill()));
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => process.exit(1));
  const start = (command, args, log, options = {}) => {
    const file = openSync(join(out, log), "w");
    const child = spawn(command, args, { ...options, stdio: ["ignore", file, file] });
    child.on("error", (error) => note(`${command}: ${error.message}`));
    children.push(child);
  };

  const adb = (...args) => execFileSync("adb", args, { timeout: 60_000, maxBuffer: 64 * 1024 * 1024 });
  const tryAdb = (...args) => {
    try {
      adb(...args);
    } catch (error) {
      note(`adb ${args.join(" ")}: ${error.message}`);
    }
  };
  const openChrome = () => {
    const chrome = "com.android.chrome/com.google.android.apps.chrome.Main";
    tryAdb("shell", "am", "start", "-n", chrome, "-a", "android.intent.action.VIEW", "-d", APP);
  };

  const vite = ["node_modules/vite/bin/vite.js", "--host", "127.0.0.1", "--port", "1420", "--strictPort"];
  start(process.execPath, vite, "vite.log", { cwd: desktop });
  await until(async () => (await fetch(APP, { signal: AbortSignal.timeout(5000) })).ok, 60_000, "the dev server");

  if (android) {
    // Awake, without "isn't responding" dialogs, and Chrome without its first-run screens (it reads
    // the flags from this file as the debug app).
    tryAdb("shell", "input", "keyevent", "KEYCODE_WAKEUP");
    tryAdb("shell", "svc", "power", "stayon", "true");
    tryAdb("shell", "wm", "dismiss-keyguard");
    tryAdb("shell", "settings", "put", "global", "hide_error_dialogs", "1");
    const flags = "chrome --disable-fre --no-first-run --no-default-browser-check";
    tryAdb("shell", `echo '${flags}' > /data/local/tmp/chrome-command-line`);
    tryAdb("shell", "am", "set-debug-app", "--persistent", "com.android.chrome");
    tryAdb("shell", "pm", "grant", "com.android.chrome", "android.permission.POST_NOTIFICATIONS");
    tryAdb("shell", "am", "force-stop", "com.android.chrome");
    adb("reverse", "tcp:1420", "tcp:1420");
    adb("forward", "tcp:9222", "localabstract:chrome_devtools_remote");
    openChrome();
  } else {
    const profile = mkdtempSync(join(tmpdir(), "uwumail-chrome-"));
    start(
      process.env.CHROME || "google-chrome",
      [
        "--headless=new",
        "--remote-debugging-port=9222",
        `--user-data-dir=${profile}`,
        "--no-first-run",
        "--no-default-browser-check",
        // Only the demo from this machine is ever loaded, on a runner that is thrown away.
        "--no-sandbox",
        "--disable-gpu",
        "--hide-scrollbars",
        "about:blank",
      ],
      "chrome.log",
    );
  }

  const pageTarget = async () => {
    const answer = await fetch(`${DEVTOOLS}/json/list`, { signal: AbortSignal.timeout(5000) });
    const pages = (await answer.json()).filter((each) => each.type === "page" && each.webSocketDebuggerUrl);
    const page = pages.find((each) => each.url.startsWith(APP)) ?? pages[0];
    if (!page) throw new Error("Chrome has no page to drive");
    return page.webSocketDebuggerUrl;
  };

  const save = async (cdp, path) => {
    let picture;
    try {
      picture = Buffer.from((await cdp.send("Page.captureScreenshot", { format: "png" })).data, "base64");
    } catch (error) {
      if (!android) throw error;
      note(`Chrome gave no picture (${error.message}), taking the device's screen`);
      picture = adb("exec-out", "screencap", "-p");
    }
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, picture);
  };

  let visits = 0;
  /** Loads the app afresh, goes to one screen and saves its picture. False: no such screen here. */
  const visit = async (screen, size, theme, file, patience) => {
    const cdp = await connect(await pageTarget());
    try {
      await cdp.send("Page.enable");
      await cdp.send("Runtime.enable");
      // The emulator keeps its own screen; only the headless Chrome pretends to be another device.
      if (size.width) {
        const { width, height, scale: deviceScaleFactor } = size;
        await cdp.send("Emulation.setUserAgentOverride", { userAgent: USER_AGENT });
        const metrics = { width, height, deviceScaleFactor, mobile: true, screenWidth: width, screenHeight: height };
        await cdp.send("Emulation.setDeviceMetricsOverride", metrics);
        await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
      }
      const features = [
        { name: "prefers-color-scheme", value: theme },
        { name: "prefers-reduced-motion", value: "reduce" },
      ];
      await cdp.send("Emulation.setEmulatedMedia", { features });
      await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: SEED });
      await cdp.send("Page.bringToFront");
      // A new address each time, so nothing is read from the page that is about to go.
      const query = `?visit=${++visits}${screen.welcome ? "&welcome" : ""}`;
      const { errorText } = await cdp.send("Page.navigate", { url: APP + query });
      if (errorText) throw new Error(errorText);
      const first = screen.welcome ? "h1" : "[data-thread-id]";
      const up = `return location.search === "${query}" && !!document.querySelector("${first}");`;
      await until(() => evaluate(cdp, up), patience, "the app");
      if ((await evaluate(cdp, inPage(screen.run))) === "skip") return false;
      await until(() => evaluate(cdp, inPage(screen.ready)), 30_000, `the ${screen.name} screen`);
      await evaluate(cdp, "await document.fonts.ready;");
      await sleep(1500);
      await save(cdp, `${file}.png`);
      return true;
    } catch (error) {
      await save(cdp, `${file}.FAILED.png`).catch(() => {});
      throw error;
    } finally {
      for (const error of cdp.errors) note(`  page error on ${screen.name}: ${error}`);
      cdp.close();
    }
  };

  const sizes = android ? [{ name: "emulator" }] : SIZES;
  // The first load takes long (Chrome starts, Vite prepares every module): wait it out.
  const deadline = Date.now() + 240_000;
  for (;;) {
    try {
      await visit(SCREENS[0], sizes[0], "light", join(out, "warm-up"), 90_000);
      break;
    } catch (error) {
      note(`Warm-up: ${error.message}`);
      if (Date.now() > deadline) break;
      if (android) openChrome();
      await sleep(5000);
    }
  }

  let taken = 0;
  let failed = 0;
  let inARow = 0;
  // All light pictures first: if time runs out, every size has been seen once.
  const shots = ["light", "dark"].flatMap((theme) =>
    sizes.flatMap((size) => SCREENS.map((screen, index) => ({ theme, size, screen, index }))),
  );
  for (const { theme, size, screen, index } of shots) {
    const name = `${size.name}/${theme}/${String(index + 1).padStart(2, "0")}-${screen.name}`;
    try {
      if (await visit(screen, size, theme, join(out, name), android ? 90_000 : 45_000)) {
        taken++;
        note(`ok ${name}`);
      } else {
        note(`skipped ${name}`);
      }
      inARow = 0;
    } catch (error) {
      failed++;
      inARow++;
      note(`FAILED ${name}: ${error.message}`);
      if (inARow >= 8) {
        note("Giving up: 8 failures in a row");
        break;
      }
      if (android) openChrome();
    }
  }

  note(`${taken} screenshots, ${failed} failed`);
  if (failed || !taken) console.log("::error::Not every screenshot was taken, see report.txt in the artifact");
  process.exit(failed || !taken ? 1 : 0);
}

if (import.meta.main) {
  const [mode, folder = "screenshots"] = process.argv.slice(2);
  if (mode !== "chrome" && mode !== "android") {
    console.error("Usage: node scripts/screenshots.mjs chrome|android [output folder]");
    process.exit(2);
  }
  await main(mode, folder).catch((error) => {
    console.log(`::error::${error.message}`);
    mkdirSync(folder, { recursive: true });
    appendFileSync(join(folder, "report.txt"), `${error.stack}\n`);
    process.exit(1);
  });
}
