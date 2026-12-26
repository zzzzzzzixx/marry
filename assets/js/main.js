/* =========================================================================
   Илья и Анастасия — логика приглашения
   Без внешних библиотек. Всё, что нужно, лежит рядом.
   ========================================================================= */
(function () {
  "use strict";

  const CFG = window.WEDDING_CONFIG || {};
  const $ = (sel, ctx = document) => ctx.querySelector(sel);
  const $$ = (sel, ctx = document) => Array.from(ctx.querySelectorAll(sel));
  const params = new URLSearchParams(window.location.search);
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // ?api= нужен только для локальной проверки. Не позволяем увести данные
  // на чужой домен через подменённую ссылку.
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

  const apiOverride = safeApiOverride(params.get("api"));

  if ("scrollRestoration" in window.history) {
    window.history.scrollRestoration = "manual";
  }

  const STORAGE = {
    name: "wedding.guestName",
    response: "wedding.rsvpResponse",
    clientId: "wedding.clientId",
    demoResponses: "wedding.demoResponses"
  };

  const state = {
    guestName: "",
    demo: params.get("demo") === "1" || (!CFG.apiUrl && !apiOverride),
    apiUrl: String(apiOverride || CFG.apiUrl || "").trim(),
    submitting: false,
    lastPayload: null,
    countdownTimer: null
  };
  if (apiOverride) state.demo = false;

  /* ------------------------------------------------------------------ */
  /* утилиты                                                             */
  /* ------------------------------------------------------------------ */
  function uuid() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      const v = c === "x" ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  function cleanName(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
  }

  function nameError(value) {
    const name = cleanName(value);
    if (name.length < 3) return "Пожалуйста, напишите имя и фамилию.";
    if (!/[A-Za-zА-Яа-яЁё]/.test(name)) return "Имя должно содержать буквы.";
    return "";
  }

  function plural(n, forms) {
    const abs = Math.abs(n) % 100;
    const last = abs % 10;
    if (abs > 10 && abs < 20) return forms[2];
    if (last === 1) return forms[0];
    if (last >= 2 && last <= 4) return forms[1];
    return forms[2];
  }

  function visitLabel(value) {
    return {
      full: "весь день",
      ceremony: "только ЗАГС",
      buffet: "с фуршета"
    }[value] || "";
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function getConfig(path, fallback) {
    const value = path.split(".").reduce((obj, key) => (obj == null ? undefined : obj[key]), CFG);
    return value == null || value === "" ? fallback : value;
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[ch]));
  }

  function getClientId() {
    let id = localStorage.getItem(STORAGE.clientId);
    if (!id) {
      id = uuid();
      localStorage.setItem(STORAGE.clientId, id);
    }
    return id;
  }

  /* ------------------------------------------------------------------ */
  /* подстановка данных из config.js                                     */
  /* ------------------------------------------------------------------ */
  function bindConfig() {
    $$("[data-bind]").forEach((el) => {
      const value = getConfig(el.dataset.bind, null);
      if (value != null) el.textContent = value;
    });

    if (CFG.couple && CFG.couple.names) {
      document.title = `${CFG.couple.names} — ${getConfig("date.label", "")}`.trim();
    }
  }

  /* ------------------------------------------------------------------ */
  /* контакты                                                            */
  /* ------------------------------------------------------------------ */
  function contactLinks() {
    const contacts = CFG.contacts || {};
    const links = [];

    if (contacts.telegram) {
      let url = String(contacts.telegram).trim();
      if (url.startsWith("@")) url = url.slice(1);
      if (!/^https?:\/\//i.test(url)) url = "https://t.me/" + url;
      links.push({ href: url, label: "Telegram", icon: "i-telegram" });
    }
    if (contacts.phone) {
      const tel = String(contacts.phone).replace(/[^\d+]/g, "");
      links.push({ href: "tel:" + tel, label: "Позвонить", icon: "i-phone" });
    }
    if (contacts.email) {
      links.push({ href: "mailto:" + contacts.email, label: "Написать", icon: "i-mail" });
    }
    return links;
  }

  function renderContacts() {
    const links = contactLinks();
    if (!links.length) return;

    $$(".js-contacts").forEach((box) => {
      box.hidden = false;
      box.innerHTML = "";
      links.forEach((link) => {
        const a = document.createElement("a");
        a.href = link.href;
        a.target = link.href.startsWith("http") ? "_blank" : "_self";
        a.rel = "noopener";
        a.innerHTML = `<svg class="icon" aria-hidden="true"><use href="#${link.icon}"></use></svg><span>${escapeHtml(link.label)}</span>`;
        box.appendChild(a);
      });
    });
  }

  /* ------------------------------------------------------------------ */
  /* вход через конверт                                                  */
  /* ------------------------------------------------------------------ */
  const gateForm = $("#gateForm");
  const guestInput = $("#guestName");
  const gateError = $("#gateError");
  const envelope = $("#envelope");

  function updateGuestUI() {
    const label = state.guestName || "Гость";
    const chip = $("#topbarGuest");
    if (chip) {
      chip.textContent = label;
      chip.title = label;
    }
    const rsvpName = $("#rsvpName");
    if (rsvpName && !rsvpName.value.trim() && state.guestName) {
      rsvpName.value = state.guestName;
    }
  }

  function setGateError(message) {
    if (!gateError) return;
    gateError.textContent = message || "";
    if (guestInput) {
      guestInput.classList.toggle("is-invalid", Boolean(message));
      guestInput.setAttribute("aria-invalid", message ? "true" : "false");
    }
  }

  function openSite(name, options) {
    const opts = options || {};
    const clean = cleanName(name) || "Гость";
    state.guestName = clean;
    if (document.activeElement && typeof document.activeElement.blur === "function") {
      document.activeElement.blur();
    }
    try { localStorage.setItem(STORAGE.name, clean); } catch (e) { /* приватный режим */ }
    updateGuestUI();

    if (opts.instant || reduceMotion) {
      document.body.dataset.state = "open";
      finishOpen(opts);
      return;
    }

    document.body.dataset.state = "opening";
    window.setTimeout(() => {
      document.body.dataset.state = "open";
      finishOpen(opts);
    }, 1150);
  }

  function finishOpen(options) {
    const opts = options || {};
    const site = $("#site");
    if (site) site.setAttribute("aria-hidden", "false");
    const main = $("#main");
    if (main) main.setAttribute("tabindex", "-1");

    const toTop = () => window.scrollTo({ top: 0, left: 0, behavior: "auto" });

    if (!opts.allowHash) {
      try {
        if (window.location.hash) {
          window.history.replaceState(null, "", window.location.pathname + window.location.search);
        }
      } catch (error) {
        /* file:// или старый браузер */
      }
      const html = document.documentElement;
      const previousBehavior = html.style.scrollBehavior;
      html.style.scrollBehavior = "auto";
      toTop();
      window.requestAnimationFrame(toTop);
      window.setTimeout(toTop, 120);
      window.setTimeout(() => {
        toTop();
        html.style.scrollBehavior = previousBehavior;
      }, 480);
    } else {
      toTop();
      const requestedSection = params.get("scroll") || params.get("section");
      if (requestedSection) {
        window.setTimeout(() => {
          const target = document.getElementById(requestedSection);
          if (target) target.scrollIntoView({ behavior: "auto", block: "start" });
        }, 120);
      } else if (window.location.hash) {
        const target = document.querySelector(window.location.hash);
        if (target) {
          window.setTimeout(() => target.scrollIntoView({ behavior: "smooth", block: "start" }), 80);
        }
      }
    }

    startCountdown();
    initReveal();
  }

  function handleGateSubmit(event) {
    if (event) event.preventDefault();
    const error = nameError(guestInput ? guestInput.value : "");
    if (error) {
      setGateError(error);
      if (guestInput) guestInput.focus();
      return;
    }
    setGateError("");
    openSite(guestInput.value);
  }

  if (gateForm) {
    gateForm.addEventListener("submit", handleGateSubmit);
  }

  if (guestInput) {
    guestInput.addEventListener("input", () => {
      if (gateError && gateError.textContent) setGateError("");
    });
    guestInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        handleGateSubmit(event);
      }
    });
  }

  if (envelope) {
    const activate = (event) => {
      if (event) event.preventDefault();
      if (guestInput && guestInput.value.trim()) {
        gateForm.requestSubmit();
      } else if (guestInput) {
        guestInput.focus();
        guestInput.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    };
    envelope.addEventListener("click", activate);
    envelope.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") activate(event);
    });
  }

  /* ------------------------------------------------------------------ */
  /* обратный отсчёт                                                     */
  /* ------------------------------------------------------------------ */
  function startCountdown() {
    const root = $("#countdown");
    if (!root) return;
    const target = new Date(getConfig("date.iso", "")).getTime();
    if (!Number.isFinite(target)) {
      root.hidden = true;
      return;
    }

    const fields = {
      days: ["день", "дня", "дней"],
      hours: ["час", "часа", "часов"],
      minutes: ["минута", "минуты", "минут"],
      seconds: ["секунда", "секунды", "секунд"]
    };
    const nodes = {};
    ["days", "hours", "minutes", "seconds"].forEach((key) => {
      const num = root.querySelector(`[data-count="${key}"]`);
      nodes[key] = { num, label: num ? num.parentElement.querySelector(".countdown__label") : null };
    });

    const tick = () => {
      const diff = Math.max(0, target - Date.now());
      const seconds = Math.floor(diff / 1000);
      const values = {
        days: Math.floor(seconds / 86400),
        hours: Math.floor((seconds % 86400) / 3600),
        minutes: Math.floor((seconds % 3600) / 60),
        seconds: seconds % 60
      };
      Object.keys(values).forEach((key) => {
        if (!nodes[key].num) return;
        const value = values[key];
        nodes[key].num.textContent = key === "days" ? String(value) : String(value).padStart(2, "0");
        if (nodes[key].label) nodes[key].label.textContent = plural(value, fields[key]);
      });
    };

    tick();
    if (state.countdownTimer) window.clearInterval(state.countdownTimer);
    state.countdownTimer = window.setInterval(tick, 1000);
  }

  /* ------------------------------------------------------------------ */
  /* появление блоков при скролле                                        */
  /* ------------------------------------------------------------------ */
  let revealObserver = null;

  function initReveal() {
    if (reduceMotion || !("IntersectionObserver" in window)) return;
    if (revealObserver) return;

    const selectors = [
      ".invitation__text > *",
      ".collage > .polaroid",
      ".date-stamp",
      ".story__frame",
      ".story__photos",
      ".section-head",
      ".venue",
      ".details__postcard",
      ".timeline__panel",
      ".dress__text > *",
      ".dress__palette",
      ".info-card",
      ".stay__note",
      ".rsvp__card",
      ".footer__inner > *"
    ];
    const targets = $$(selectors.join(",")).filter((el) => !el.closest(".rsvp__success"));
    if (!targets.length) return;

    revealObserver = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add("is-inview");
        revealObserver.unobserve(entry.target);
      });
    }, { threshold: 0.12, rootMargin: "0px 0px -8% 0px" });

    targets.forEach((el, index) => {
      el.classList.add("reveal");
      el.style.transitionDelay = `${Math.min((index % 6) * 55, 275)}ms`;
      revealObserver.observe(el);
    });
  }

  /* ------------------------------------------------------------------ */
  /* шапка                                                               */
  /* ------------------------------------------------------------------ */
  function initTopbar() {
    const topbar = $("#topbar");
    if (!topbar) return;
    const onScroll = () => topbar.classList.toggle("is-scrolled", window.scrollY > 36);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
  }

  /* ------------------------------------------------------------------ */
  /* диалог о персональных данных                                        */
  /* ------------------------------------------------------------------ */
  function initPrivacy() {
    const dialog = $("#privacyDialog");
    if (!dialog) return;

    const open = () => {
      if (typeof dialog.showModal === "function") {
        if (!dialog.open) dialog.showModal();
      } else {
        dialog.setAttribute("open", "");
      }
    };
    const close = () => {
      if (typeof dialog.close === "function") dialog.close();
      else dialog.removeAttribute("open");
    };

    $$("[data-open-privacy]").forEach((btn) => btn.addEventListener("click", open));
    $$("[data-close-privacy]").forEach((btn) => btn.addEventListener("click", close));
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) close();
    });
  }

  /* ------------------------------------------------------------------ */
  /* календарь                                                           */
  /* ------------------------------------------------------------------ */
  function icsValue(value) {
    return String(value).replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\\;");
  }

  function utcStamp(date) {
    return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  }

  function downloadCalendar() {
    const calendar = CFG.calendar || {};
    const start = calendar.startUtc || "20270703T080000Z";
    const end = calendar.endUtc || "20270703T193000Z";
    const lines = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Ilya and Anastasia//Wedding//RU",
      "CALSCALE:GREGORIAN",
      "METHOD:PUBLISH",
      "BEGIN:VEVENT",
      `UID:wedding-${start}@ilya-anastasia`,
      `DTSTAMP:${utcStamp(new Date())}`,
      `DTSTART:${start}`,
      `DTEND:${end}`,
      `SUMMARY:${icsValue(calendar.title || "Свадьба Ильи и Анастасии")}`,
      `DESCRIPTION:${icsValue(calendar.description || "Церемония и банкет. Подробности на сайте приглашения.")}`,
      `LOCATION:${icsValue(calendar.location || "Москва")}`,
      "STATUS:CONFIRMED",
      "BEGIN:VALARM",
      "TRIGGER:-P1D",
      "ACTION:DISPLAY",
      "DESCRIPTION:Завтра свадьба!",
      "END:VALARM",
      "END:VEVENT",
      "END:VCALENDAR"
    ];
    const blob = new Blob([lines.join("\r\n") + "\r\n"], { type: "text/calendar;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "wedding-03-07-2027.ics";
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  function initCalendar() {
    $$("[data-add-calendar]").forEach((el) => {
      el.addEventListener("click", (event) => {
        event.preventDefault();
        downloadCalendar();
      });
    });
  }

  /* ------------------------------------------------------------------ */
  /* JSONP — чтобы читать ответ Apps Script без CORS                     */
  /* ------------------------------------------------------------------ */
  function jsonp(url, timeout) {
    return new Promise((resolve, reject) => {
      const callback = "weddingCb_" + Math.random().toString(36).slice(2) + Date.now().toString(36);
      const script = document.createElement("script");
      const limit = timeout || 9000;
      let settled = false;

      const cleanup = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        script.onerror = null;
        script.remove();
        try { delete window[callback]; } catch (e) { window[callback] = undefined; }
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

  async function waitForSubmission(submissionId) {
    if (!state.apiUrl) return true;
    const base = state.apiUrl;
    for (let attempt = 0; attempt < 8; attempt += 1) {
      try {
        const result = await jsonp(
          base + (base.indexOf("?") === -1 ? "?" : "&") +
          "action=status&id=" + encodeURIComponent(submissionId),
          6500
        );
        if (result && result.ok && result.found) return true;
      } catch (error) {
        /* пробуем ещё раз */
      }
      await sleep(1100);
    }
    return false;
  }

  /* ------------------------------------------------------------------ */
  /* демо-хранилище                                                      */
  /* ------------------------------------------------------------------ */
  function readDemoResponses() {
    try {
      const raw = localStorage.getItem(STORAGE.demoResponses);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (error) {
      return [];
    }
  }

  function saveDemoResponse(payload) {
    const rows = readDemoResponses();
    const index = rows.findIndex((row) => row.clientId === payload.clientId);
    if (index >= 0) rows[index] = payload;
    else rows.push(payload);
    localStorage.setItem(STORAGE.demoResponses, JSON.stringify(rows));
  }

  /* ------------------------------------------------------------------ */
  /* анкета                                                              */
  /* ------------------------------------------------------------------ */
  const rsvpForm = $("#rsvpForm");
  const rsvpName = $("#rsvpName");
  const attendingFields = $("#attendingFields");
  const companionsField = $("#companionsField");
  const guestsSelect = $("#guests");
  const companionsInput = $("#companions");
  const consentInput = $("#consent");
  const rsvpError = $("#rsvpError");
  const submitButton = $("#rsvpSubmit");
  const successBox = $("#rsvpSuccess");

  function readSavedResponse() {
    try {
      const raw = localStorage.getItem(STORAGE.response);
      return raw ? JSON.parse(raw) : null;
    } catch (error) {
      return null;
    }
  }

  function attendanceCode(input) {
    if (!input) return "";
    const card = input.closest(".choice-card");
    const text = (card ? card.textContent : "").toLowerCase();
    // Сначала смотрим на текст карточки: так старые свёрстанные копии,
    // где у всех «да» стоял value="no", всё равно работают правильно.
    if (text.indexOf("только в загсе") !== -1) return "ceremony";
    if (text.indexOf("фуршет") !== -1) return "buffet";
    if (text.indexOf("меня не будет") !== -1 || text.indexOf("не смогу") !== -1) return "no";
    if (text.indexOf("загсе") !== -1 && text.indexOf("банкет") !== -1) return "full";

    const value = String(input.value || "");
    if (value === "full" || value === "ceremony" || value === "buffet" || value === "no") return value;
    if (value === "yes") return "full";
    return "";
  }

  function selectedAttendance() {
    if (!rsvpForm) return "";
    const checked = rsvpForm.querySelector('input[name="attendance"]:checked');
    return attendanceCode(checked);
  }

  function findAttendanceRadio(code) {
    if (!rsvpForm) return null;
    const direct = rsvpForm.querySelector(`input[name="attendance"][value="${code}"]`);
    if (direct) return direct;
    return $$('input[name="attendance"]', rsvpForm).find((input) => attendanceCode(input) === code) || null;
  }

  function selectedDrinks() {
    if (!rsvpForm) return [];
    return $$('input[name="drinks"]:checked', rsvpForm).map((input) => input.value);
  }

  function syncAttendance() {
    if (!attendingFields) return;
    const choice = selectedAttendance();
    // «Только в ЗАГСе» ведёт себя как отказ от банкета:
    // поля анкеты скрываются так же, как для «Нет».
    const attending = choice === "full" || choice === "buffet";
    attendingFields.hidden = !attending;
    const consent = $(".consent");
    if (consent) consent.classList.remove("is-invalid");
  }

  function syncCompanions() {
    if (!companionsField || !guestsSelect) return;
    const count = Number(guestsSelect.value) || 1;
    companionsField.hidden = count <= 1;
  }

  function clearFieldError(name) {
    const error = rsvpForm ? rsvpForm.querySelector(`[data-error-for="${name}"]`) : null;
    if (error) error.textContent = "";
    const input = name === "consent" ? consentInput : rsvpForm ? rsvpForm.elements[name] : null;
    if (input && input.classList) input.classList.remove("is-invalid");
    if (name === "consent") {
      const consent = $(".consent");
      if (consent) consent.classList.remove("is-invalid");
    }
  }

  function setFieldError(name, message) {
    const error = rsvpForm ? rsvpForm.querySelector(`[data-error-for="${name}"]`) : null;
    if (error) error.textContent = message;
    const input = name === "consent" ? consentInput : rsvpForm ? rsvpForm.elements[name] : null;
    if (input && input.classList) input.classList.add("is-invalid");
    if (name === "consent") {
      const consent = $(".consent");
      if (consent) consent.classList.add("is-invalid");
    }
  }

  function validateRsvp() {
    if (!rsvpForm) return false;
    let firstInvalid = null;
    ["name", "attendance", "companions", "consent"].forEach((key) => clearFieldError(key));
    if (rsvpError) rsvpError.textContent = "";

    const error = nameError(rsvpName ? rsvpName.value : "");
    if (error) {
      setFieldError("name", error);
      firstInvalid = firstInvalid || rsvpName;
    }

    const attendance = selectedAttendance();
    if (!attendance) {
      setFieldError("attendance", "Пожалуйста, выберите вариант.");
    }
    const attending = attendance === "full" || attendance === "buffet";

    if (attending && guestsSelect && Number(guestsSelect.value) > 1 && companionsInput && !companionsInput.value.trim()) {
      setFieldError("companions", "Пожалуйста, напишите имена гостей.");
      firstInvalid = firstInvalid || companionsInput;
    }

    if (consentInput && !consentInput.checked) {
      setFieldError("consent", "Пожалуйста, подтвердите согласие на обработку данных.");
      firstInvalid = firstInvalid || consentInput;
    }

    if (firstInvalid) {
      firstInvalid.focus({ preventScroll: false });
      firstInvalid.scrollIntoView({ behavior: "smooth", block: "center" });
      return false;
    }
    return true;
  }

  function buildPayload() {
    const visit = selectedAttendance() || "no";
    const attending = visit === "full" || visit === "buffet";
    const attendance = attending ? "yes" : "no";
    const guests = attending ? Math.max(1, Number(guestsSelect ? guestsSelect.value : 1) || 1) : 0;
    const companions = attending && guests > 1 && companionsInput ? companionsInput.value.trim() : "";
    const transferSelect = $("#transfer");

    return {
      action: "submit",
      submissionId: uuid(),
      clientId: getClientId(),
      name: cleanName(rsvpName ? rsvpName.value : state.guestName),
      attendance: attendance,
      visit: visit === "ceremony" ? "ceremony" : (attending ? visit : ""),
      guests: guests,
      companions: companions,
      drinks: attending ? selectedDrinks() : [],
      food: attending ? ($("#food") ? $("#food").value.trim() : "") : "",
      transfer: attending && transferSelect ? transferSelect.value : "",
      song: attending ? ($("#song") ? $("#song").value.trim() : "") : "",
      message: $("#message") ? $("#message").value.trim() : "",
      consent: true,
      page: window.location.origin + window.location.pathname,
      userAgent: navigator.userAgent,
      submittedAt: new Date().toISOString()
    };
  }

  function fillForm(payload) {
    if (!payload || !rsvpForm) return;
    if (rsvpName) rsvpName.value = payload.name || state.guestName || "";

    const visit = payload.visit || (payload.attendance === "no" ? "no" : "full");
    let radio = findAttendanceRadio(visit);
    if (!radio) {
      radio = findAttendanceRadio(payload.attendance === "no" ? "no" : "full");
    }
    if (radio) radio.checked = true;
    syncAttendance();

    if (guestsSelect) {
      guestsSelect.value = String(payload.guests || 1);
      syncCompanions();
    }
    if (companionsInput) companionsInput.value = payload.companions || "";
    const transfer = $("#transfer");
    if (transfer && payload.transfer) transfer.value = payload.transfer;
    if (Array.isArray(payload.drinks)) {
      $$('input[name="drinks"]', rsvpForm).forEach((input) => {
        input.checked = payload.drinks.includes(input.value);
      });
    }
    if ($("#food")) $("#food").value = payload.food || "";
    if ($("#song")) $("#song").value = payload.song || "";
    if ($("#message")) $("#message").value = payload.message || "";
    if (consentInput) consentInput.checked = Boolean(payload.consent);
  }

  function setSubmitting(value) {
    state.submitting = value;
    if (!submitButton) return;
    submitButton.classList.toggle("is-loading", value);
    submitButton.disabled = value;
    const label = submitButton.querySelector(".btn__text");
    if (label) label.textContent = value ? "Отправляем…" : "Отправить ответ";
    rsvpForm.setAttribute("aria-busy", value ? "true" : "false");
  }

  function showRsvpError(message) {
    if (rsvpError) rsvpError.textContent = message;
    if (submitButton) submitButton.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  function summaryChips(payload) {
    const chips = [];
    if (payload.visit === "ceremony") {
      chips.push("Только ЗАГС");
    } else if (payload.attendance === "yes") {
      chips.push(`Гостей: ${payload.guests}`);
      if (payload.visit) chips.push(`Формат: ${visitLabel(payload.visit)}`);
      if (payload.transfer === "yes") chips.push("Трансфер: да");
      if (payload.transfer === "car") chips.push("На машине");
      if (payload.drinks && payload.drinks.length) chips.push("Напитки: " + payload.drinks.join(", "));
    } else {
      chips.push("К сожалению, не сможете");
    }
    return chips;
  }

  function showSuccess(payload) {
    if (!successBox) return;
    state.lastPayload = payload;
    try { localStorage.setItem(STORAGE.response, JSON.stringify(payload)); } catch (error) { /* ignore */ }

    const title = $("#successTitle");
    const text = $("#successText");
    const summary = $("#successSummary");
    if (title) title.textContent = "Спасибо!";
    if (text) {
      if (payload.visit === "ceremony") {
        text.textContent = "Спасибо! Мы отметили, что вы будете только на церемонии в ЗАГСе. Будем рады видеть вас в этот день.";
      } else {
        text.textContent = payload.attendance === "yes"
          ? "Мы очень рады! Ваш ответ сохранён — мы всё учтём при подготовке. Если планы изменятся, вы сможете изменить анкету."
          : "Спасибо, что сообщили. Нам будет вас не хватать — но мы обязательно увидимся и отпразднуем вместе.";
      }
    }
    if (summary) {
      summary.innerHTML = "";
      summaryChips(payload).forEach((label) => {
        const span = document.createElement("span");
        span.textContent = label;
        summary.appendChild(span);
      });
    }

    rsvpForm.hidden = true;
    successBox.hidden = false;
    const card = $(".rsvp__card");
    if (card) {
      card.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
    } else {
      successBox.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "center" });
    }
  }

  async function submitRsvp(event) {
    event.preventDefault();
    if (state.submitting) return;
    if (!validateRsvp()) return;

    setSubmitting(true);
    if (rsvpError) rsvpError.textContent = "";
    const payload = buildPayload();

    try {
      if (state.demo) {
        await sleep(650);
        saveDemoResponse(payload);
        showSuccess(payload);
        return;
      }

      if (!state.apiUrl) throw new Error("no-api");

      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 15000);
      try {
        await fetch(state.apiUrl, {
          method: "POST",
          mode: "no-cors",
          cache: "no-store",
          headers: { "Content-Type": "text/plain;charset=utf-8" },
          body: JSON.stringify(payload),
          signal: controller.signal
        });
      } finally {
        window.clearTimeout(timeout);
      }

      const confirmed = await waitForSubmission(payload.submissionId);
      if (!confirmed) {
        throw new Error("not-confirmed");
      }
      showSuccess(payload);
    } catch (error) {
      const message = error && error.name === "AbortError"
        ? "Отправка заняла слишком много времени. Проверьте интернет и попробуйте ещё раз."
        : "Не удалось подтвердить отправку. Проверьте интернет и попробуйте ещё раз — анкета останется заполненной.";
      showRsvpError(message);
    } finally {
      setSubmitting(false);
    }
  }

  function initRsvp() {
    if (!rsvpForm) return;

    const saved = readSavedResponse();
    if (saved && saved.name) {
      state.guestName = state.guestName || saved.name;
    }
    if (state.guestName && rsvpName && !rsvpName.value) rsvpName.value = state.guestName;
    if (saved) fillForm(saved);

    syncAttendance();
    syncCompanions();

    rsvpForm.addEventListener("submit", submitRsvp);

    $$('input[name="attendance"]', rsvpForm).forEach((input) => {
      input.addEventListener("change", () => {
        syncAttendance();
        clearFieldError("attendance");
      });
    });

    if (guestsSelect) {
      guestsSelect.addEventListener("change", () => {
        syncCompanions();
        clearFieldError("companions");
      });
    }

    if (rsvpName) {
      rsvpName.addEventListener("input", () => {
        if (rsvpName.classList.contains("is-invalid")) clearFieldError("name");
      });
    }
    if (consentInput) {
      consentInput.addEventListener("change", () => clearFieldError("consent"));
    }

    const edit = $("#editResponse");
    if (edit) {
      edit.addEventListener("click", () => {
        successBox.hidden = true;
        rsvpForm.hidden = false;
        fillForm(state.lastPayload || readSavedResponse());
        rsvpForm.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }

    if (state.demo) {
      const note = $("#demoNote");
      if (note) {
        note.hidden = false;
        note.textContent = params.get("demo") === "1"
          ? "Демо-режим: ответ сохранится только в этом браузере."
          : "Демо-режим: добавьте apiUrl в config.js, чтобы ответы сохранялись в Google Таблице.";
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /* запуск                                                              */
  /* ------------------------------------------------------------------ */
  function init() {
    bindConfig();
    renderContacts();
    initTopbar();
    initPrivacy();
    initCalendar();
    initRsvp();

    const savedName = (() => {
      try { return localStorage.getItem(STORAGE.name) || ""; } catch (e) { return ""; }
    })();
    if (guestInput && savedName) guestInput.value = savedName;

    if (params.get("open") === "1" || params.get("preview") === "1") {
      const previewName = cleanName(params.get("name") || savedName || "Анна Иванова");
      state.demo = params.get("demo") !== "0" && !state.apiUrl ? true : state.demo;
      openSite(previewName, { instant: true, allowHash: true });
      return;
    }

    if (savedName && guestInput) {
      guestInput.value = savedName;
    }
    document.body.dataset.state = "locked";
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

  // небольшой публичный API для отладки и автотестов
  window.weddingApp = {
    open: openSite,
    state: () => ({ ...state }),
    validateName: nameError
  };
})();
