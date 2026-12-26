/* =========================================================================
   Админ-панель: загрузка ответов, статистика, таблица и выгрузка в Excel.
   ========================================================================= */
(function () {
  "use strict";

  const CFG = window.WEDDING_CONFIG || {};
  const $ = (sel, ctx = document) => ctx.querySelector(sel);
  const $$ = (sel, ctx = document) => Array.from(ctx.querySelectorAll(sel));
  const params = new URLSearchParams(window.location.search);

  function safeApiOverride(value) {
    if (!value) return "";
    try {
      const url = new URL(value, window.location.href);
      const local = ["localhost", "127.0.0.1", "::1"].indexOf(url.hostname) !== -1;
      return url.origin === window.location.origin || local ? url.href : "";
    } catch (error) {
      return "";
    }
  }

  const API_OVERRIDE = safeApiOverride(params.get("api"));
  const DEMO = params.get("demo") === "1" || (!CFG.apiUrl && !API_OVERRIDE);
  const TOKEN_KEY = "wedding.adminToken";
  const DEMO_KEY = "wedding.demoResponses";
  const DRINKS = ["Шампанское", "Белое вино", "Красное вино", "Коньяк", "Водка", "Безалкогольные"];

  const state = {
    rows: [],
    visible: [],
    token: "",
    query: "",
    filter: "all",
    loading: false,
    demo: DEMO
  };

  /* ------------------------------------------------------------------ */
  /* утилиты                                                             */
  /* ------------------------------------------------------------------ */
  const MONTHS = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];

  function escapeHtml(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[ch]));
  }

  function formatDate(value, withTime = true) {
    if (!value) return "—";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    const day = String(date.getDate()).padStart(2, "0");
    const month = MONTHS[date.getMonth()] || "";
    const year = date.getFullYear();
    if (!withTime) return `${day} ${month} ${year}`;
    const hours = String(date.getHours()).padStart(2, "0");
    const minutes = String(date.getMinutes()).padStart(2, "0");
    return `${day} ${month} ${year}, ${hours}:${minutes}`;
  }

  function formatDateTimeShort(value) {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    return `${String(date.getDate()).padStart(2, "0")}.${String(date.getMonth() + 1).padStart(2, "0")}.${date.getFullYear()} · ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  }

  function parseDate(value) {
    const date = new Date(value || 0);
    return Number.isNaN(date.getTime()) ? 0 : date.getTime();
  }

  function plural(n, forms) {
    const abs = Math.abs(n) % 100;
    const last = abs % 10;
    if (abs > 10 && abs < 20) return forms[2];
    if (last === 1) return forms[0];
    if (last >= 2 && last <= 4) return forms[1];
    return forms[2];
  }

  function transferLabel(value, attendance) {
    if (attendance === "no") return "—";
    if (value === "yes") return "Нужен";
    if (value === "car") return "На машине";
    if (value === "no") return "Не нужен";
    return "—";
  }

  function drinkList(value) {
    return String(value || "")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
  }

  function hasDrink(row, drink) {
    return drinkList(row.drinks).indexOf(drink) !== -1;
  }

  function attendanceLabel(value) {
    return value === "no" ? "Не сможет" : "Придёт";
  }

  function visitLabel(value) {
    return {
      full: "Весь день",
      ceremony: "Только ЗАГС",
      buffet: "С фуршета"
    }[value] || "";
  }

  function visitCode(value) {
    if (value === "full" || value === "ceremony" || value === "buffet") return value;
    if (value === "Весь день") return "full";
    if (value === "Только ЗАГС") return "ceremony";
    if (value === "С фуршета") return "buffet";
    return "";
  }

  function safeCell(value) {
    const text = String(value == null ? "" : value);
    if (/^[=+\-@\t\r]/.test(text)) return "\u200B" + text;
    return text;
  }

  function getDemoRows() {
    try {
      const raw = localStorage.getItem(DEMO_KEY);
      const rows = raw ? JSON.parse(raw) : [];
      return Array.isArray(rows) ? rows : [];
    } catch (error) {
      return [];
    }
  }

  function setDemoRows(rows) {
    try {
      localStorage.setItem(DEMO_KEY, JSON.stringify(rows));
    } catch (error) {
      /* приватный режим */
    }
  }

  function seedDemo() {
    const rows = [
      {
        clientId: "demo-guest-1",
        submissionId: "demo-sub-1",
        name: "Анна Иванова",
        attendance: "yes",
        visit: "full",
        guests: 2,
        companions: "Пётр Иванов",
        drinks: ["Шампанское", "Белое вино"],
        food: "Без лактозы",
        transfer: "yes",
        song: "Dancing Queen — ABBA",
        message: "С нетерпением ждём! Обязательно возьмём с собой хорошее настроение.",
        submittedAt: "2026-11-02T18:12:00",
        updatedAt: "2026-11-02T18:12:00"
      },
      {
        clientId: "demo-guest-2",
        submissionId: "demo-sub-2",
        name: "Михаил Соколов",
        attendance: "no",
        visit: "ceremony",
        guests: 0,
        companions: "",
        drinks: [],
        food: "",
        transfer: "",
        song: "",
        message: "Буду только на церемонии в ЗАГСе. Поздравляю заранее!",
        submittedAt: "2026-11-04T10:40:00",
        updatedAt: "2026-11-04T10:40:00"
      },
      {
        clientId: "demo-guest-3",
        submissionId: "demo-sub-3",
        name: "Екатерина Смирнова",
        attendance: "no",
        guests: 0,
        companions: "",
        drinks: [],
        food: "",
        transfer: "",
        song: "",
        message: "К сожалению, не смогу приехать, но обязательно поздравлю вас лично.",
        submittedAt: "2026-11-05T09:05:00",
        updatedAt: "2026-11-05T09:05:00"
      },
      {
        clientId: "demo-guest-4",
        submissionId: "demo-sub-4",
        name: "Дмитрий и Ольга Петровы",
        attendance: "yes",
        visit: "full",
        guests: 2,
        companions: "Ольга Петрова",
        drinks: ["Красное вино", "Безалкогольные"],
        food: "Один гость не ест мясо",
        transfer: "yes",
        song: "Lambada — Kaoma",
        message: "Ура! Будем танцевать до самого конца.",
        submittedAt: "2026-11-06T20:18:00",
        updatedAt: "2026-11-06T20:18:00"
      },
      {
        clientId: "demo-guest-5",
        submissionId: "demo-sub-5",
        name: "Сергей Кузнецов",
        attendance: "yes",
        visit: "buffet",
        guests: 1,
        companions: "",
        drinks: ["Коньяк"],
        food: "Без орехов",
        transfer: "car",
        song: "Лететь — Амега",
        message: "Приеду на машине, парковку найду сам.",
        submittedAt: "2026-11-08T13:22:00",
        updatedAt: "2026-11-08T13:22:00"
      },
      {
        clientId: "demo-guest-6",
        submissionId: "demo-sub-6",
        name: "Мария Лебедева",
        attendance: "no",
        guests: 0,
        companions: "",
        drinks: [],
        food: "",
        transfer: "",
        song: "",
        message: "Очень жаль, что не получится. Счастья вам!",
        submittedAt: "2026-11-09T16:47:00",
        updatedAt: "2026-11-09T16:47:00"
      }
    ];
    setDemoRows(rows);
    return rows;
  }

  /* ------------------------------------------------------------------ */
  /* нормализация строк                                                  */
  /* ------------------------------------------------------------------ */
  function normalizeRow(row, index) {
    const attendance = row.attendance === "no" ? "no" : "yes";
    const guests = attendance === "yes" ? Math.max(1, Math.floor(Number(row.guests) || 1)) : 0;
    const drinks = Array.isArray(row.drinks)
      ? row.drinks.filter(Boolean).join(", ")
      : String(row.drinks || "");
    const transfer = ["yes", "no", "car"].includes(row.transfer) ? row.transfer : "";
    const rawVisit = visitCode(row.visit || row.visitLabel);
    const visit = attendance === "yes"
      ? (rawVisit || "full")
      : (rawVisit === "ceremony" ? "ceremony" : "");

    return {
      id: String(row.id || row.submissionId || row.clientId || `row-${index}`),
      date: row.date || row.submittedAt || row.updated || row.updatedAt || "",
      updated: row.updated || row.updatedAt || row.submittedAt || "",
      name: String(row.name || "").trim(),
      attendance: attendance,
      visit: visit,
      guests: guests,
      companions: String(row.companions || ""),
      drinks: drinks,
      food: String(row.food || ""),
      transfer: attendance === "yes" ? transfer : "",
      song: String(row.song || ""),
      message: String(row.message || ""),
      source: String(row.source || ""),
      raw: row
    };
  }

  /* ------------------------------------------------------------------ */
  /* JSONP                                                               */
  /* ------------------------------------------------------------------ */
  function jsonp(url, timeout) {
    return new Promise((resolve, reject) => {
      const callback = "adminCb_" + Math.random().toString(36).slice(2) + Date.now().toString(36);
      const script = document.createElement("script");
      const limit = timeout || 14000;
      let settled = false;

      const cleanup = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        script.onerror = null;
        script.remove();
        try { delete window[callback]; } catch (error) { window[callback] = undefined; }
      };

      const timer = window.setTimeout(() => {
        cleanup();
        reject(new Error("timeout"));
      }, limit);

      window[callback] = (data) => {
        cleanup();
        resolve(data);
      };
      script.onerror = () => {
        cleanup();
        reject(new Error("network"));
      };
      script.async = true;
      script.src = url + (url.indexOf("?") === -1 ? "?" : "&") +
        "callback=" + encodeURIComponent(callback) + "&_=" + Date.now();
      document.head.appendChild(script);
    });
  }

  async function fetchRows() {
    const base = API_OVERRIDE || String(CFG.apiUrl || "").trim();
    if (!base) throw new Error("Не задан apiUrl в config.js");
    if (!state.token) throw new Error("Нужен пароль");

    const data = await jsonp(
      base + (base.indexOf("?") === -1 ? "?" : "&") +
      "action=list&token=" + encodeURIComponent(state.token)
    );

    if (!data || data.ok !== true) {
      throw new Error((data && data.error) || "Не удалось получить ответы");
    }
    return Array.isArray(data.rows) ? data.rows : [];
  }

  /* ------------------------------------------------------------------ */
  /* отображение                                                         */
  /* ------------------------------------------------------------------ */
  function setLoading(value) {
    state.loading = value;
    const refresh = $("#refreshBtn");
    const login = $("#loginSubmit");
    if (refresh) {
      refresh.disabled = value;
      const label = refresh.querySelector("span");
      if (label) label.textContent = value ? "Обновляем…" : "Обновить";
    }
    if (login) {
      login.disabled = value;
      login.textContent = value ? "Проверяем…" : "Войти";
    }
  }

  function renderStats() {
    const root = $("#stats");
    if (!root) return;

    const total = state.rows.length;
    const attending = state.rows.filter((row) => row.attendance === "yes");
    const declined = state.rows.filter((row) => row.attendance === "no");
    const ceremonyOnly = declined.filter((row) => row.visit === "ceremony").length;
    const guests = attending.reduce((sum, row) => sum + row.guests, 0);
    const transfer = attending.filter((row) => row.transfer === "yes").length;
    const full = attending.filter((row) => row.visit === "full").length;
    const buffet = attending.filter((row) => row.visit === "buffet").length;

    const cards = [
      { label: "Всего ответов", value: total, note: plural(total, ["анкета", "анкеты", "анкет"]) },
      {
        label: "Придут",
        value: attending.length,
        note: attending.length
          ? `${full} весь день · ${buffet} фуршет`
          : "подтвердили присутствие"
      },
      {
        label: "Не смогут",
        value: declined.length,
        note: ceremonyOnly ? `${ceremonyOnly} только ЗАГС` : "сообщили заранее"
      },
      { label: "Гостей всего", value: guests, note: "с учётом сопровождающих" },
      { label: "Нужен трансфер", value: transfer, note: "гостям нужен трансфер" }
    ];

    root.innerHTML = cards.map((card, index) => `
      <div class="stat${index === 1 ? " stat--accent" : ""}">
        <span class="stat__label">${escapeHtml(card.label)}</span>
        <span class="stat__value">${escapeHtml(card.value)}</span>
        <span class="stat__note">${escapeHtml(card.note)}</span>
      </div>
    `).join("");
  }

  function filteredRows() {
    const query = state.query.trim().toLowerCase();
    return state.rows
      .filter((row) => {
        if (state.filter === "yes" && row.attendance !== "yes") return false;
        if (state.filter === "no" && row.attendance !== "no") return false;
        if (state.filter === "transfer" && row.transfer !== "yes") return false;
        if (!query) return true;
        return [row.name, row.companions, row.drinks, row.food, row.song, row.message]
          .join(" ")
          .toLowerCase()
          .includes(query);
      })
      .sort((a, b) => parseDate(b.date) - parseDate(a.date));
  }

  function renderTable() {
    const tbody = $("#tableBody");
    const table = $("#rsvpTable");
    const empty = $("#emptyState");
    if (!tbody || !table || !empty) return;

    state.visible = filteredRows();
    const hasRows = state.visible.length > 0;

    table.hidden = !hasRows;
    empty.hidden = hasRows;
    if (!hasRows) {
      const title = empty.querySelector("h2");
      const text = empty.querySelector("p");
      if (state.rows.length) {
        if (title) title.textContent = "Ничего не найдено";
        if (text) text.textContent = "Попробуйте изменить поисковый запрос или фильтр.";
      } else {
        if (title) title.textContent = "Пока нет ответов";
        if (text) text.textContent = "Как только гости заполнят анкету, их ответы появятся здесь. Обновите страницу после первых ответов.";
      }
      tbody.innerHTML = "";
      return;
    }

    tbody.innerHTML = state.visible.map((row, index) => {
      const food = row.food || "—";
      const message = row.message || "—";
      const drinkCells = DRINKS.map((drink) => {
        const has = hasDrink(row, drink);
        return `<td class="drink-cell${has ? "" : " is-empty"}">${has ? "✓" : "—"}</td>`;
      }).join("");
      return `
        <tr tabindex="0" data-index="${index}" aria-label="Открыть карточку ${escapeHtml(row.name)}">
          <td>
            <span class="guest-name">${escapeHtml(row.name)}</span>
            <span class="guest-date">${escapeHtml(formatDateTimeShort(row.date))}</span>
          </td>
          <td>
            <span class="badge badge--${row.attendance === "yes" ? "yes" : "no"}">${escapeHtml(attendanceLabel(row.attendance))}</span>
            ${row.visit ? `<span class="guest-format">${escapeHtml(visitLabel(row.visit))}</span>` : ""}
          </td>
          <td>${row.attendance === "yes" ? escapeHtml(row.guests) : "—"}</td>
          ${drinkCells}
          <td>${escapeHtml(transferLabel(row.transfer, row.attendance))}</td>
          <td><span class="cell-clip" title="${escapeHtml(food)}">${escapeHtml(food)}</span></td>
          <td><span class="cell-clip" title="${escapeHtml(message)}">${escapeHtml(message)}</span></td>
          <td>
            <button class="row-open" type="button" tabindex="-1" aria-label="Открыть карточку">
              <svg class="icon" aria-hidden="true"><use href="#i-external"></use></svg>
            </button>
          </td>
        </tr>
      `;
    }).join("");

    $$("#tableBody tr").forEach((tr) => {
      const open = () => {
        const row = state.visible[Number(tr.dataset.index)];
        if (row) openGuest(row);
      };
      tr.addEventListener("click", open);
      tr.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          open();
        }
      });
    });
  }

  function openGuest(row) {
    const dialog = $("#guestDialog");
    if (!dialog) return;

    const title = $("#guestDialogTitle");
    const date = $("#guestDialogDate");
    const body = $("#guestDialogBody");
    if (title) title.textContent = row.name;
    if (date) date.textContent = `Ответ от ${formatDate(row.date)}${row.updated && row.updated !== row.date ? ` · обновлён ${formatDate(row.updated)}` : ""}`;

    const detail = (label, value, full = false, big = false) => `
      <div class="detail${full ? " detail--full" : ""}">
        <span class="detail__label">${escapeHtml(label)}</span>
        <span class="detail__value${big ? " detail__value--big" : ""}">${escapeHtml(value || "—")}</span>
      </div>
    `;

    if (body) {
      const details = [
        detail("Присутствие", row.attendance === "yes" ? "Да, будет" : "К сожалению, не сможет", false, true)
      ];

      if (row.attendance === "yes") {
        if (row.visit) details.push(detail("Формат", visitLabel(row.visit)));
        details.push(detail("Гостей", `${row.guests} ${plural(row.guests, ["гость", "гостя", "гостей"])}`));
        if (row.companions) details.push(detail("С кем", row.companions));
        details.push(detail("Трансфер", transferLabel(row.transfer, row.attendance)));
        if (row.drinks) details.push(detail("Напитки", row.drinks));
        if (row.food) details.push(detail("Питание / аллергии", row.food));
        if (row.song) details.push(detail("Песня", row.song));
      }
      if (row.visit === "ceremony" && row.attendance === "no") {
        details.push(detail("Формат", "Только ЗАГС"));
      }

      if (row.message) details.push(detail("Пожелание", row.message, true));
      if (row.source) details.push(detail("Источник", row.source, true));

      body.innerHTML = details.join("");
    }

    if (typeof dialog.showModal === "function") {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute("open", "");
    }
  }

  function updateMeta() {
    const updated = $("#lastUpdated");
    if (!updated) return;
    const now = new Date();
    const time = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
    updated.textContent = state.demo
      ? `Демо-данные · обновлено в ${time}`
      : `Обновлено в ${time} · ${state.rows.length} ${plural(state.rows.length, ["ответ", "ответа", "ответов"])}`;
  }

  function renderDrinkTotals() {
    const root = $("#drinkTotals");
    if (!root) return;
    if (!state.rows.length) {
      root.hidden = true;
      root.innerHTML = "";
      return;
    }
    root.hidden = false;
    root.innerHTML = `<span class="drink-totals__title">Напитки</span>` + DRINKS.map((drink) => {
      const count = state.rows.filter((row) => hasDrink(row, drink)).length;
      return `<span class="drink-totals__item" title="Сколько гостей выбрали этот напиток">${escapeHtml(drink)} <strong>${count}</strong></span>`;
    }).join("");
  }

  function render() {
    renderStats();
    renderDrinkTotals();
    renderTable();
    updateMeta();
  }

  /* ------------------------------------------------------------------ */
  /* загрузка                                                            */
  /* ------------------------------------------------------------------ */
  async function load() {
    setLoading(true);
    try {
      let rows;
      if (state.demo) {
        rows = getDemoRows();
        if (!rows.length) rows = seedDemo();
        await new Promise((resolve) => setTimeout(resolve, 250));
      } else {
        rows = await fetchRows();
      }
      state.rows = rows.map(normalizeRow).filter((row) => row.name);
      render();
      return true;
    } catch (error) {
      if (!state.demo && state.rows.length === 0) throw error;
      const updated = $("#lastUpdated");
      if (updated) updated.textContent = "Не удалось обновить данные. Проверьте соединение.";
      return false;
    } finally {
      setLoading(false);
    }
  }

  /* ------------------------------------------------------------------ */
  /* вход / выход                                                        */
  /* ------------------------------------------------------------------ */
  function showLogin(message) {
    const login = $("#loginView");
    const dashboard = $("#dashboardView");
    const error = $("#loginError");
    if (login) login.hidden = false;
    if (dashboard) dashboard.hidden = true;
    const logout = $("#topLogout");
    if (logout) logout.hidden = true;
    if (error) error.textContent = message || "";
    const input = $("#adminPassword");
    if (input) {
      input.focus();
      input.select();
    }
  }

  function showDashboard() {
    const login = $("#loginView");
    const dashboard = $("#dashboardView");
    if (login) login.hidden = true;
    if (dashboard) dashboard.hidden = false;
    const logout = $("#topLogout");
    if (logout) logout.hidden = state.demo;
    const dashLogout = $("#logoutBtn");
    if (dashLogout) dashLogout.hidden = state.demo;
    const banner = $("#demoBanner");
    if (banner) banner.hidden = !state.demo;
    const resetDemo = $("#resetDemo");
    if (resetDemo) resetDemo.hidden = !state.demo;
    const sheetLink = $("#sheetLink");
    if (sheetLink) {
      const url = String(CFG.sheetUrl || "").trim();
      if (url) {
        sheetLink.href = url;
        sheetLink.hidden = false;
      } else {
        sheetLink.hidden = true;
      }
    }
  }

  async function handleLogin(event) {
    event.preventDefault();
    const input = $("#adminPassword");
    const error = $("#loginError");
    const token = input ? input.value.trim() : "";
    if (!token) {
      if (error) error.textContent = "Введите пароль.";
      if (input) input.focus();
      return;
    }

    state.token = token;
    try {
      await load();
      try { sessionStorage.setItem(TOKEN_KEY, token); } catch (e) { /* ignore */ }
      if (error) error.textContent = "";
      showDashboard();
    } catch (err) {
      state.token = "";
      try { sessionStorage.removeItem(TOKEN_KEY); } catch (e) { /* ignore */ }
      if (error) {
        error.textContent = err && err.message === "timeout"
          ? "Не удалось подключиться. Проверьте, что веб-приложение открыто «для всех» и URL скопирован верно."
          : (err && err.message) || "Неверный пароль или нет доступа к таблице.";
      }
      showLogin(error ? error.textContent : "Неверный пароль или нет доступа к таблице.");
    }
  }

  function logout() {
    if (state.demo) {
      window.location.reload();
      return;
    }
    try { sessionStorage.removeItem(TOKEN_KEY); } catch (error) { /* ignore */ }
    state.token = "";
    state.rows = [];
    showLogin("");
    const input = $("#adminPassword");
    if (input) input.value = "";
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  /* ------------------------------------------------------------------ */
  /* экспорт                                                             */
  /* ------------------------------------------------------------------ */
  const EXPORT_HEADERS = [
    "Дата ответа",
    "ФИО",
    "Присутствие",
    "Формат",
    "Гостей",
    "С кем",
    "Напитки",
    ...DRINKS,
    "Питание / аллергии",
    "Трансфер",
    "Песня",
    "Пожелание",
    "Источник",
    "Обновлено"
  ];

  function exportMatrix() {
    const rows = [...state.rows].sort((a, b) => parseDate(b.date) - parseDate(a.date));
    return [
      EXPORT_HEADERS,
      ...rows.map((row) => [
        formatDate(row.date),
        row.name,
        attendanceLabel(row.attendance),
        row.visit ? visitLabel(row.visit) : "",
        row.attendance === "yes" ? row.guests : 0,
        row.companions,
        row.drinks,
        ...DRINKS.map((drink) => (hasDrink(row, drink) ? 1 : 0)),
        row.food,
        transferLabel(row.transfer, row.attendance),
        row.song,
        row.message,
        row.source,
        formatDate(row.updated)
      ].map((value) => typeof value === "number" ? value : safeCell(value)))
    ];
  }

  function downloadBlob(content, filename, type) {
    const blob = new Blob([content], { type: type || "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  function exportCsv() {
    const matrix = exportMatrix();
    const csv = matrix.map((row) => row.map((cell) => {
      const value = String(cell == null ? "" : cell).replace(/"/g, '""');
      return /[;"\n]/.test(value) ? `"${value}"` : value;
    }).join(";")).join("\r\n");
    const stamp = new Date().toISOString().slice(0, 10);
    downloadBlob("\ufeff" + csv, `wedding-rsvp-${stamp}.csv`, "text/csv;charset=utf-8");
  }

  function exportExcel() {
    if (!state.rows.length) {
      const updated = $("#lastUpdated");
      if (updated) updated.textContent = "Пока нечего выгружать — нет ответов.";
      return;
    }

    const matrix = exportMatrix();

    if (!window.XLSX) {
      exportCsv();
      return;
    }

    try {
      const worksheet = XLSX.utils.aoa_to_sheet(matrix);
      worksheet["!cols"] = [
        { wch: 20 }, { wch: 24 }, { wch: 13 }, { wch: 15 }, { wch: 9 }, { wch: 24 },
        { wch: 28 }, { wch: 13 }, { wch: 13 }, { wch: 13 }, { wch: 13 }, { wch: 13 }, { wch: 15 },
        { wch: 28 }, { wch: 16 }, { wch: 26 }, { wch: 46 }, { wch: 32 }, { wch: 20 }
      ];
      worksheet["!freeze"] = { xSplit: 2, ySplit: 1 };
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, "Анкеты");
      const stamp = new Date().toISOString().slice(0, 10);
      XLSX.writeFile(workbook, `wedding-rsvp-${stamp}.xlsx`);
    } catch (error) {
      exportCsv();
    }
  }

  /* ------------------------------------------------------------------ */
  /* инициализация                                                       */
  /* ------------------------------------------------------------------ */
  function bindConfig() {
    if (CFG.couple && CFG.couple.monogram) {
      const brand = $("#brandMonogram");
      if (brand) brand.textContent = CFG.couple.monogram;
    }
    if (CFG.date && CFG.date.label) {
      const eyebrow = $("#dashEyebrow");
      if (eyebrow) eyebrow.textContent = `Свадьба · ${CFG.date.label}`;
      document.title = `Анкеты гостей — ${CFG.date.label}`;
    }
    if (CFG.couple && CFG.couple.names) {
      document.title = `Анкеты гостей — ${CFG.couple.names}`;
    }
  }

  function bindUi() {
    const loginForm = $("#loginForm");
    if (loginForm) loginForm.addEventListener("submit", handleLogin);

    const refresh = $("#refreshBtn");
    if (refresh) {
      refresh.addEventListener("click", async () => {
        try {
          await load();
        } catch (error) {
          showLogin(error.message);
        }
      });
    }

    const exportBtn = $("#exportBtn");
    if (exportBtn) exportBtn.addEventListener("click", exportExcel);

    const print = $("#printBtn");
    if (print) print.addEventListener("click", () => window.print());

    const search = $("#searchInput");
    if (search) {
      search.addEventListener("input", () => {
        state.query = search.value;
        renderTable();
      });
    }

    const filter = $("#filterSelect");
    if (filter) {
      filter.addEventListener("change", () => {
        state.filter = filter.value;
        renderTable();
      });
    }

    ["logoutBtn", "topLogout"].forEach((id) => {
      const button = document.getElementById(id);
      if (button) button.addEventListener("click", logout);
    });

    const reset = $("#resetDemo");
    if (reset) {
      reset.addEventListener("click", async () => {
        if (!window.confirm("Заменить демо-ответы примерами?")) return;
        setDemoRows(seedDemo());
        await load();
      });
    }

    const dialog = $("#guestDialog");
    const close = $("#closeDialog");
    if (close) {
      close.addEventListener("click", () => {
        if (dialog && typeof dialog.close === "function") dialog.close();
        else if (dialog) dialog.removeAttribute("open");
      });
    }
    if (dialog) {
      dialog.addEventListener("click", (event) => {
        if (event.target === dialog) {
          if (typeof dialog.close === "function") dialog.close();
          else dialog.removeAttribute("open");
        }
      });
    }

    const demoNote = $("#loginDemo");
    if (demoNote) demoNote.hidden = !DEMO;
  }

  async function init() {
    bindConfig();
    bindUi();

    if (DEMO) {
      state.demo = true;
      const login = $("#loginView");
      if (login) login.hidden = true;
      showDashboard();
      try {
        await load();
      } catch (error) {
        /* демо не должно падать */
      }
      return;
    }

    const saved = (() => {
      try { return sessionStorage.getItem(TOKEN_KEY) || ""; } catch (error) { return ""; }
    })();

    if (saved) {
      state.token = saved;
      try {
        await load();
        showDashboard();
        return;
      } catch (error) {
        state.token = "";
        try { sessionStorage.removeItem(TOKEN_KEY); } catch (e) { /* ignore */ }
        showLogin(error.message === "timeout"
          ? "Не удалось подключиться к Google Таблице. Проверьте apiUrl и доступ к веб-приложению."
          : error.message);
        return;
      }
    }

    showLogin("");
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
