#!/usr/bin/env node
/**
 * Локальный сервер для проверки сайта и анкеты без Google Таблицы.
 *
 *   node scripts/dev-server.mjs
 *   http://127.0.0.1:4173/
 *
 * Форма в этом режиме:
 *   http://127.0.0.1:4173/?open=1&api=http://127.0.0.1:4173/api
 * Админка:
 *   http://127.0.0.1:4173/admin.html?api=http://127.0.0.1:4173/api
 *   пароль: demo
 *
 * Ответы складываются в .local/submissions.json (не коммитится).
 */
import http from "node:http";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import crypto from "node:crypto";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA_DIR = path.join(ROOT, ".local");
const DATA_FILE = path.join(DATA_DIR, "submissions.json");
const PORT = Number(process.env.PORT || 4173);
const HOST = process.env.HOST || "127.0.0.1";
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || "demo";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8"
};

/* ------------------------------------------------------------------ */
/* данные                                                              */
/* ------------------------------------------------------------------ */
async function readRows() {
  try {
    const text = await fsp.readFile(DATA_FILE, "utf8");
    const rows = JSON.parse(text);
    return Array.isArray(rows) ? rows : [];
  } catch (error) {
    return [];
  }
}

async function writeRows(rows) {
  await fsp.mkdir(DATA_DIR, { recursive: true });
  await fsp.writeFile(DATA_FILE, JSON.stringify(rows, null, 2), "utf8");
}

function normalizeName(value) {
  return String(value || "")
    .replace(/\s+/g, " ")
    .replace(/ё/g, "е")
    .replace(/Ё/g, "Е")
    .trim()
    .toLowerCase();
}

function hasFullName(value) {
  const parts = cleanText(value, 120).split(" ");
  const validPart = /^[A-Za-zА-Яа-яЁё]+(?:[-'’][A-Za-zА-Яа-яЁё]+)*$/;
  if (parts.length < 2 || !parts.every((part) => validPart.test(part))) return false;
  return parts.filter((part) => part.replace(/[^A-Za-zА-Яа-яЁё]/g, "").length >= 2).length >= 2;
}

function cleanText(value, max = 1000) {
  return String(value == null ? "" : value)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function publicRow(row) {
  return {
    id: row.id,
    date: row.date,
    name: row.name,
    attendance: row.attendance,
    visit: row.visit || "",
    guests: row.guests,
    companions: row.companions,
    drinks: row.drinks,
    food: row.food,
    transfer: row.transfer,
    song: row.song,
    message: row.message,
    source: row.source,
    clientId: row.clientId,
    submissionId: row.submissionId,
    updated: row.updated
  };
}

/* ------------------------------------------------------------------ */
/* ответы                                                              */
/* ------------------------------------------------------------------ */
function cors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Cache-Control", "no-store");
}

function json(res, payload, status = 200) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(body);
}

function jsonp(req, res, payload) {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const callback = url.searchParams.get("callback") || "";
  if (!/^[A-Za-z_$][0-9A-Za-z_$]*(\.[A-Za-z_$][0-9A-Za-z_$]*)*$/.test(callback)) {
    json(res, payload);
    return;
  }
  res.writeHead(200, {
    "Content-Type": "text/javascript; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(`${callback}(${JSON.stringify(payload)});`);
}

function body(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error("too-large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

async function handleApi(req, res) {
  cors(res);
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.method === "GET") {
    const action = url.searchParams.get("action") || "ping";

    if (action === "status") {
      const id = url.searchParams.get("id") || "";
      const rows = await readRows();
      const found = rows.some((row) => row.submissionId === id);
      jsonp(req, res, { ok: true, found });
      return;
    }

    if (action === "list") {
      if (url.searchParams.get("token") !== ADMIN_TOKEN) {
        jsonp(req, res, { ok: false, error: "Неверный пароль" });
        return;
      }
      const rows = await readRows();
      jsonp(req, res, { ok: true, rows: rows.map(publicRow), updatedAt: new Date().toISOString() });
      return;
    }

    jsonp(req, res, { ok: true, service: "wedding-rsvp-dev", time: new Date().toISOString() });
    return;
  }

  if (req.method === "POST") {
    let data;
    try {
      data = JSON.parse(await body(req));
    } catch (error) {
      json(res, { ok: false, error: "Некорректный JSON" }, 400);
      return;
    }

    if (data.action === "list") {
      if (String(data.token || "") !== ADMIN_TOKEN) {
        json(res, { ok: false, error: "Неверный пароль" }, 403);
        return;
      }
      const rows = await readRows();
      json(res, { ok: true, rows: rows.map(publicRow) });
      return;
    }

    if (data.action !== "submit") {
      json(res, { ok: false, error: "Неизвестное действие" }, 400);
      return;
    }

    const name = cleanText(data.name, 120);
    const attendance = data.attendance === "yes" ? "yes" : data.attendance === "no" ? "no" : "";
    if (name.length < 2) {
      json(res, { ok: false, error: "Укажите имя" }, 400);
      return;
    }
    if (!hasFullName(name)) {
      json(res, { ok: false, error: "Укажите имя и фамилию — одного имени или одной фамилии недостаточно." }, 400);
      return;
    }
    if (!attendance) {
      json(res, { ok: false, error: "Не указано присутствие" }, 400);
      return;
    }
    if (data.consent !== true) {
      json(res, { ok: false, error: "Нет согласия" }, 400);
      return;
    }

    const guests = attendance === "yes" ? Math.max(1, Math.min(10, Number(data.guests) || 1)) : 0;
    const visit = attendance === "yes"
      ? (["full", "buffet"].includes(data.visit) ? data.visit : "full")
      : (data.visit === "ceremony" ? "ceremony" : "");
    const drinks = attendance === "yes" && Array.isArray(data.drinks) ? data.drinks.join(", ") : "";
    const now = new Date().toISOString();
    const rows = await readRows();
    const clientId = cleanText(data.clientId, 80);
    const submissionId = cleanText(data.submissionId, 80) || crypto.randomUUID();
    const nameKey = normalizeName(name);

    let index = rows.findIndex((row) => row.submissionId === submissionId);
    if (index < 0 && clientId) {
      index = rows.findIndex((row) => row.clientId === clientId && normalizeName(row.name) === nameKey);
    }
    if (index < 0) {
      index = rows.findIndex((row) => normalizeName(row.name) === nameKey);
    }

    const row = {
      id: index >= 0 ? rows[index].id : crypto.randomUUID(),
      date: index >= 0 ? rows[index].date : now,
      name,
      attendance,
      visit,
      guests,
      companions: attendance === "yes" ? cleanText(data.companions, 300) : "",
      drinks: attendance === "yes" ? drinks : "",
      food: attendance === "yes" ? cleanText(data.food, 500) : "",
      transfer: attendance === "yes" ? cleanText(data.transfer, 10) : "",
      song: attendance === "yes" ? cleanText(data.song, 200) : "",
      message: cleanText(data.message, 1000),
      source: cleanText(data.page, 300),
      clientId: clientId || crypto.randomUUID(),
      submissionId,
      updated: now
    };

    if (index >= 0) rows[index] = row;
    else rows.push(row);

    await writeRows(rows);

    // Небольшая задержка, как у настоящего Apps Script, — чтобы проверить статус.
    await new Promise((resolve) => setTimeout(resolve, 150));
    json(res, { ok: true, updated: index >= 0, id: row.id, submissionId });
    return;
  }

  json(res, { ok: false, error: "Метод не поддерживается" }, 405);
}

/* ------------------------------------------------------------------ */
/* статика                                                             */
/* ------------------------------------------------------------------ */
async function serveStatic(req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Method not allowed");
    return;
  }

  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch (error) {
    res.writeHead(400);
    res.end("Bad request");
    return;
  }

  if (pathname === "/") pathname = "/index.html";
  if (pathname === "/admin") pathname = "/admin.html";

  const filePath = path.normalize(path.join(ROOT, pathname));
  if (filePath !== ROOT && !filePath.startsWith(ROOT + path.sep)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  let stat;
  try {
    stat = await fsp.stat(filePath);
  } catch (error) {
    res.writeHead(404, { "Content-Type": "text/html; charset=utf-8" });
    res.end("<!doctype html><meta charset='utf-8'><title>404</title><p style='font-family:Georgia;padding:40px'>Страница не найдена. <a href='/'>На главную</a></p>");
    return;
  }

  if (stat.isDirectory()) {
    res.writeHead(302, { Location: url.pathname.replace(/\/?$/, "/") + "index.html" });
    res.end();
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    "Content-Type": MIME[ext] || "application/octet-stream",
    "Content-Length": stat.size,
    "Cache-Control": "no-store"
  });

  if (req.method === "HEAD") {
    res.end();
    return;
  }

  fs.createReadStream(filePath).pipe(res);
}

/* ------------------------------------------------------------------ */
/* запуск                                                              */
/* ------------------------------------------------------------------ */
const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  if (url.pathname === "/api") {
    handleApi(req, res).catch((error) => {
      console.error("API error", error);
      if (!res.headersSent) json(res, { ok: false, error: "Внутренняя ошибка" }, 500);
    });
    return;
  }
  serveStatic(req, res).catch((error) => {
    console.error("Static error", error);
    if (!res.headersSent) {
      res.writeHead(500);
      res.end("Internal error");
    }
  });
});

server.listen(PORT, HOST, () => {
  console.log(`\n  Приглашение:  http://${HOST}:${PORT}/`);
  console.log(`  С анкетой:    http://${HOST}:${PORT}/?open=1&api=http://${HOST}:${PORT}/api`);
  console.log(`  Админка:      http://${HOST}:${PORT}/admin.html?api=http://${HOST}:${PORT}/api`);
  console.log(`  Пароль:       ${ADMIN_TOKEN}\n`);
});
