#!/usr/bin/env node
/**
 * Tiny Chrome DevTools Protocol helper used only for local visual checks.
 * No npm dependencies: uses Node 24's built-in WebSocket + fetch.
 *
 * Usage (Chrome must be launchable outside the sandbox):
 *   node scripts/cdp-shots.mjs
 */
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";

const CHROME = process.env.CHROME_PATH || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const PORT = Number(process.env.CDP_PORT || 9333);
const BASE = process.env.SITE_URL || "http://127.0.0.1:4173";
const OUT = path.resolve("shots");
const PROFILE = path.resolve(`.chrome-cdp-${Date.now()}`);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForHttp(url, timeout = 20000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    try {
      const response = await fetch(url);
      if (response.ok) return response;
    } catch (error) {
      /* not yet */
    }
    await sleep(120);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

class CDP {
  constructor(socket) {
    this.socket = socket;
    this.id = 0;
    this.pending = new Map();
    this.listeners = new Map();
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      if (message.id && this.pending.has(message.id)) {
        const { resolve, reject } = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) reject(new Error(message.error.message));
        else resolve(message.result);
      } else if (message.method) {
        const callbacks = this.listeners.get(message.method) || [];
        this.listeners.delete(message.method);
        callbacks.forEach((callback) => callback(message.params));
      }
    });
  }

  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  once(method, timeout = 30000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Timeout: ${method}`)), timeout);
      const callbacks = this.listeners.get(method) || [];
      callbacks.push((params) => {
        clearTimeout(timer);
        resolve(params);
      });
      this.listeners.set(method, callbacks);
    });
  }
}

async function main() {
  await fs.mkdir(OUT, { recursive: true });
  const chrome = spawn(CHROME, [
    "--headless=new",
    "--no-sandbox",
    "--disable-gpu",
    "--hide-scrollbars",
    "--disable-crash-reporter",
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${PROFILE}`,
    "about:blank"
  ], { stdio: "ignore" });

  let socket;
  try {
    await waitForHttp(`http://127.0.0.1:${PORT}/json/version`);
    const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    const page = targets.find((target) => target.type === "page");
    if (!page) throw new Error("No page target");

    socket = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      socket.addEventListener("open", resolve, { once: true });
      socket.addEventListener("error", reject, { once: true });
    });
    const cdp = new CDP(socket);
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");

    async function evaluate(expression) {
      const result = await cdp.send("Runtime.evaluate", {
        expression,
        awaitPromise: true,
        returnByValue: true
      });
      if (result.exceptionDetails) {
        throw new Error(result.exceptionDetails.text + " " + (result.exceptionDetails.exception?.description || ""));
      }
      return result.result.value;
    }

    async function viewport(width, height, mobile = false) {
      await cdp.send("Emulation.setDeviceMetricsOverride", {
        width,
        height,
        deviceScaleFactor: 1,
        mobile,
        screenWidth: width,
        screenHeight: height
      });
    }

    async function navigate(url) {
      const loaded = cdp.once("Page.loadEventFired", 30000);
      await cdp.send("Page.navigate", { url });
      try { await loaded; } catch (error) { /* hash navigation may skip the event */ }
      await evaluate("document.readyState");
      await evaluate("document.fonts.ready.then(() => true)");
      await sleep(900);
    }

    async function primePage() {
      await evaluate(`(async () => {
        const step = Math.max(420, Math.round(window.innerHeight * 0.7));
        for (let y = 0; y < document.documentElement.scrollHeight; y += step) {
          window.scrollTo(0, y);
          await new Promise((resolve) => setTimeout(resolve, 90));
        }
        window.scrollTo(0, 0);
        await new Promise((resolve) => setTimeout(resolve, 350));
        document.querySelectorAll(".reveal").forEach((el) => {
          el.style.transition = "none";
          el.classList.add("is-inview");
        });
        return true;
      })()`);
      await sleep(400);
    }

    async function sectionShot(id, name) {
      await evaluate(`document.getElementById(${JSON.stringify(id)})?.scrollIntoView({ behavior: "instant", block: "start" })`);
      await sleep(1300);
      await shot(name);
    }

    async function shot(name) {
      const { data } = await cdp.send("Page.captureScreenshot", { format: "png", fromSurface: true });
      await fs.writeFile(path.join(OUT, name), Buffer.from(data, "base64"));
      console.log("shot", name);
    }

    async function fullShot(name) {
      const metrics = await cdp.send("Page.getLayoutMetrics");
      const size = metrics.cssContentSize || metrics.contentSize;
      const { data } = await cdp.send("Page.captureScreenshot", {
        format: "png",
        fromSurface: true,
        captureBeyondViewport: true,
        clip: { x: 0, y: 0, width: Math.ceil(size.width), height: Math.ceil(size.height), scale: 1 }
      });
      await fs.writeFile(path.join(OUT, name), Buffer.from(data, "base64"));
      console.log("full", name, size.width, size.height);
    }

    await viewport(1440, 1000);
    await navigate(`${BASE}/`);
    await shot("gate-desktop.png");

    await navigate(`${BASE}/?open=1&name=${encodeURIComponent("Анна Иванова")}&scroll=invitation`);
    console.log("debug", await evaluate("JSON.stringify({scrollY: window.scrollY, state: document.body.dataset.state, href: location.href, top: document.getElementById('invitation')?.offsetTop, err: window.__err || null})"));
    await shot("debug-invitation.png");

    await viewport(390, 844, true);
    await navigate(`${BASE}/`);
    await shot("gate-mobile.png");

    await viewport(1440, 1000);
    await navigate(`${BASE}/?open=1&name=${encodeURIComponent("Анна Иванова")}`);
    await primePage();
    await sectionShot("hero", "sec-hero.png");
    for (const id of ["invitation", "details", "timeline", "dress", "bouquets", "rsvp"]) {
      await sectionShot(id, `sec-${id}.png`);
    }
    await evaluate(`document.querySelector(".postcard")?.scrollIntoView({ block: "center" })`);
    await sleep(600);
    await shot("sec-postcard.png");
    await evaluate("window.scrollTo(0, 0)");
    await sleep(400);
    await fullShot("site-full.png");

    await viewport(390, 844, true);
    await navigate(`${BASE}/?open=1&name=${encodeURIComponent("Анна Иванова")}`);
    await primePage();
    for (const id of ["hero", "invitation", "details", "timeline", "dress", "bouquets", "rsvp"]) {
      await sectionShot(id, `mob-${id}.png`);
    }
    await fullShot("site-mobile-full.png");

    await viewport(1440, 1000);
    await navigate(`${BASE}/admin.html?api=${encodeURIComponent(BASE + "/api")}`);
    await shot("admin-login.png");

    await navigate(`${BASE}/admin.html?demo=1`);
    await sleep(900);
    await shot("admin.png");
    await evaluate(`document.querySelector("#tableBody tr")?.click()`);
    await sleep(500);
    await shot("admin-dialog.png");
    await evaluate(`document.getElementById("guestDialog")?.close()`);
    await sleep(300);

    await viewport(390, 844, true);
    await navigate(`${BASE}/admin.html?demo=1`);
    await sleep(900);
    await shot("admin-mobile.png");

    await viewport(1440, 1000);
    await navigate(`${BASE}/credits.html`);
    await shot("credits.png");
  } finally {
    try { socket?.close(); } catch (error) { /* ignore */ }
    chrome.kill();
    await sleep(300);
    await fs.rm(PROFILE, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
