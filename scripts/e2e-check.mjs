#!/usr/bin/env node
/**
 * Локальная проверка полного сценария: анкета → API → админка.
 * Запускать при работающем `npm run dev` и вне песочницы (нужен Chrome).
 */
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";

const CHROME = process.env.CHROME_PATH || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const PORT = 9444;
const BASE = "http://127.0.0.1:4173";
const PROFILE = path.resolve(`.chrome-e2e-${Date.now()}`);
const OUT = path.resolve("shots");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForHttp(url, timeout = 20000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    try {
      const response = await fetch(url);
      if (response.ok) return response;
    } catch (error) { /* not yet */ }
    await sleep(120);
  }
  throw new Error("Chrome DevTools did not start");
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
      const timer = setTimeout(() => reject(new Error(`Timeout ${method}`)), timeout);
      const callbacks = this.listeners.get(method) || [];
      callbacks.push((params) => {
        clearTimeout(timer);
        resolve(params);
      });
      this.listeners.set(method, callbacks);
    });
  }
}

const results = [];
function check(name, condition, details = "") {
  results.push({ name, ok: Boolean(condition), details });
  console.log(condition ? "PASS" : "FAIL", name, details);
}

async function main() {
  await fs.mkdir(OUT, { recursive: true });
  const chrome = spawn(CHROME, [
    "--headless=new", "--no-sandbox", "--disable-gpu", "--hide-scrollbars",
    "--disable-crash-reporter", `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${PROFILE}`, "about:blank"
  ], { stdio: "ignore" });

  let socket;
  try {
    await waitForHttp(`http://127.0.0.1:${PORT}/json/version`);
    const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    const page = targets.find((target) => target.type === "page");
    socket = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      socket.addEventListener("open", resolve, { once: true });
      socket.addEventListener("error", reject, { once: true });
    });
    const cdp = new CDP(socket);
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");

    const evaluate = async (expression) => {
      const result = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
      if (result.exceptionDetails) {
        throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      }
      return result.result.value;
    };

    const navigate = async (url) => {
      const loaded = cdp.once("Page.loadEventFired", 30000);
      await cdp.send("Page.navigate", { url });
      try { await loaded; } catch (error) { /* hash */ }
      await evaluate("document.fonts.ready.then(() => true)");
      await sleep(900);
    };

    const shot = async (name) => {
      const { data } = await cdp.send("Page.captureScreenshot", { format: "png", fromSurface: true });
      await fs.writeFile(path.join(OUT, name), Buffer.from(data, "base64"));
      console.log("shot", name);
    };

    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });

    // 1. Конверт-вход
    await navigate(`${BASE}/#details`);
    await evaluate(`(() => {
      document.getElementById("guestName").value = "Тест Тестов";
      document.getElementById("gateForm").requestSubmit();
      return true;
    })()`);
    await sleep(1800);
    const gateState = JSON.parse(await evaluate(`JSON.stringify({
      bodyState: document.body.dataset.state,
      ariaHidden: document.getElementById("site").getAttribute("aria-hidden"),
      guest: document.getElementById("topbarGuest").textContent,
      scrollY: window.scrollY,
      hash: window.location.hash
    })`));
    check("Envelope gate opens the site", gateState.bodyState === "open" && gateState.ariaHidden === "false", JSON.stringify(gateState));
    check("Gate opens at the top, not at #details", gateState.scrollY === 0 && gateState.hash === "", JSON.stringify(gateState));

    // 2. Анкета через тестовый API
    await navigate(`${BASE}/?open=1&api=${encodeURIComponent(BASE + "/api")}&name=${encodeURIComponent("Тест Тестов")}`);

    const initialState = JSON.parse(await evaluate("JSON.stringify(window.weddingApp.state())"));
    check("API override is active (not demo)", initialState.demo === false, JSON.stringify(initialState));

    // Проверяем «только в ЗАГСе»: и нормальную разметку, и старую (value="no").
    const ceremonyState = JSON.parse(await evaluate(`(() => {
      const cards = document.querySelectorAll(".choice-card");
      cards[3].click();
      const afterNo = document.getElementById("attendingFields").hidden;
      const ceremonyInput = document.querySelector('input[name="attendance"][value="ceremony"]');
      ceremonyInput.value = "no";
      cards[1].click();
      const afterLegacy = document.getElementById("attendingFields").hidden;
      const legacyChecked = ceremonyInput.checked;
      ceremonyInput.value = "ceremony";
      return JSON.stringify({
        checked: legacyChecked,
        afterNo,
        afterCeremony: afterLegacy
      });
    })()`));
    check("Ceremony option behaves like no", ceremonyState.checked && ceremonyState.afterNo === true && ceremonyState.afterCeremony === true, JSON.stringify(ceremonyState));

    await evaluate(`(() => {
      const form = document.getElementById("rsvpForm");
      document.getElementById("rsvpName").value = "Тест Тестов";
      document.getElementById("consent").checked = true;
      const choice = document.querySelector('input[name="attendance"][value="buffet"]');
      choice.checked = true;
      choice.dispatchEvent(new Event("change", { bubbles: true }));
      const drink = document.querySelector('input[name="drinks"][value="Шампанское"]');
      drink.checked = true;
      document.getElementById("song").value = "Тестовая песня";
      form.requestSubmit();
      return true;
    })()`);

    await sleep(5000);
    const state = JSON.parse(await evaluate(`JSON.stringify({
      successHidden: document.getElementById("rsvpSuccess").hidden,
      formHidden: document.getElementById("rsvpForm").hidden,
      error: document.getElementById("rsvpError").textContent,
      summary: document.getElementById("successSummary").textContent
    })`));
    check("Form submitted and confirmed", state.successHidden === false && state.formHidden === true, JSON.stringify(state));
    await shot("e2e-success.png");

    const firstList = await (await fetch(`${BASE}/api?action=list&token=demo`)).json();
    check("API stored exactly one row", firstList.rows.length === 1, JSON.stringify(firstList.rows));
    check("Guest count defaults to 1", Number(firstList.rows[0]?.guests) === 1, String(firstList.rows[0]?.guests));
    check("Attendance format is buffet", firstList.rows[0]?.visit === "buffet", String(firstList.rows[0]?.visit));

    // Изменение ответа: «только в ЗАГСе» должно сохраниться как «Нет» + формат.
    await evaluate(`document.getElementById("editResponse").click()`);
    await sleep(400);
    const editUiState = JSON.parse(await evaluate(`(() => {
      const cards = document.querySelectorAll(".choice-card");
      cards[1].click();
      return JSON.stringify({
        hidden: document.getElementById("attendingFields").hidden,
        checked: document.querySelector('input[name="attendance"][value="ceremony"]').checked
      });
    })()`));
    check("Ceremony hides attending fields on edit", editUiState.checked && editUiState.hidden === true, JSON.stringify(editUiState));

    await evaluate(`document.getElementById("rsvpForm").requestSubmit()`);
    await sleep(4500);

    const editResult = JSON.parse(await evaluate(`JSON.stringify({
      success: !document.getElementById("rsvpSuccess").hidden,
      summary: document.getElementById("successSummary").textContent,
      successText: document.getElementById("successText").textContent
    })`));
    check("Ceremony shows its confirmation", editResult.success && editResult.summary.indexOf("Только ЗАГС") !== -1, JSON.stringify(editResult));
    await shot("e2e-ceremony-success.png");

    const secondList = await (await fetch(`${BASE}/api?action=list&token=demo`)).json();
    check("Edited answer updates the same row", secondList.rows.length === 1, String(secondList.rows.length));
    check("Ceremony is stored as not attending", secondList.rows[0]?.attendance === "no", String(secondList.rows[0]?.attendance));
    check("Ceremony format is preserved", secondList.rows[0]?.visit === "ceremony", String(secondList.rows[0]?.visit));
    check("Ceremony does not count as a guest", Number(secondList.rows[0]?.guests) === 0, String(secondList.rows[0]?.guests));

    await navigate(`${BASE}/admin.html?api=${encodeURIComponent(BASE + "/api")}`);
    const loginVisible = await evaluate(`!document.getElementById("loginView").hidden`);
    check("Admin asks for password", loginVisible === true);

    await evaluate(`(() => {
      document.getElementById("adminPassword").value = "demo";
      document.getElementById("loginForm").requestSubmit();
      return true;
    })()`);
    await sleep(2500);

    const adminState = JSON.parse(await evaluate(`JSON.stringify({
      dashboardHidden: document.getElementById("dashboardView").hidden,
      rows: document.querySelectorAll("#tableBody tr").length,
      loginError: document.getElementById("loginError").textContent,
      firstName: document.querySelector("#tableBody tr .guest-name")?.textContent || "",
      format: document.querySelector("#tableBody tr .guest-format")?.textContent || "",
      badge: document.querySelector("#tableBody tr .badge")?.textContent || ""
    })`));
    check("Admin logged in", adminState.dashboardHidden === false, JSON.stringify(adminState));
    check("Admin table shows the response", adminState.rows === 1, String(adminState.rows));
    check("Admin shows attendance format", adminState.format === "Только ЗАГС", String(adminState.format));
    check("Admin counts ceremony as not attending", adminState.badge === "Не сможет", String(adminState.badge));
    const drinkHeaders = JSON.parse(await evaluate(`JSON.stringify(Array.from(document.querySelectorAll("#rsvpTable thead th")).map((th) => th.textContent.trim()))`));
    const drinkCells = await evaluate(`document.querySelectorAll("#tableBody tr:first-child td.drink-cell").length`);
    check(
      "Admin has separate drink columns",
      ["Шампанское", "Белое вино", "Красное вино", "Коньяк", "Водка", "Б/а"].every((label) => drinkHeaders.includes(label)) && Number(drinkCells) === 6,
      JSON.stringify({ headers: drinkHeaders, cells: drinkCells })
    );
    check("SheetJS is loaded", await evaluate("Boolean(window.XLSX && XLSX.utils && XLSX.writeFile)"));
    await shot("e2e-admin.png");

    await evaluate(`document.querySelector("#tableBody tr")?.click()`);
    await sleep(400);
    await shot("e2e-admin-dialog.png");

    await navigate(`${BASE}/admin.html?demo=1`);
    await sleep(1800);
    const demoDrinks = JSON.parse(await evaluate(`JSON.stringify({
      totalsHidden: document.getElementById("drinkTotals").hidden,
      totals: document.getElementById("drinkTotals").textContent,
      cells: document.querySelectorAll("#tableBody tr:first-child td.drink-cell").length
    })`));
    check(
      "Admin drink totals show counts",
      demoDrinks.totalsHidden === false &&
        demoDrinks.totals.indexOf("Шампанское") !== -1 &&
        demoDrinks.totals.indexOf("Белое вино") !== -1 &&
        demoDrinks.cells === 6,
      JSON.stringify(demoDrinks)
    );
  } finally {
    try { socket?.close(); } catch (error) { /* ignore */ }
    chrome.kill();
    await sleep(300);
    await fs.rm(PROFILE, { recursive: true, force: true }).catch(() => {});
  }

  const failed = results.filter((result) => !result.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
