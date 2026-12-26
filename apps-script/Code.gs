/**
 * Приём анкет гостей и выдача данных для админ-панели.
 *
 * Куда вставить: Google Таблица → Расширения → Apps Script.
 * Скрипт должен быть привязан к таблице (bound script).
 *
 * Первый запуск:
 *   1) в редакторе Apps Script выберите функцию setup и нажмите «Выполнить»;
 *   2) разрешите доступ;
 *   3) пароль админки появится в журнале выполнения и во всплывающем окне.
 *
 * Развёртывание:
 *   Развернуть → Новое развёртывание → Веб-приложение
 *   «Выполнять от имени»: я
 *   «У кого есть доступ»: все (Anyone)
 *   Скопируйте URL вида https://script.google.com/macros/s/…/exec
 *   и вставьте его в assets/js/config.js → apiUrl.
 */

var SHEET_NAME = 'Ответы';
var DRINK_HEADERS = [
  'Шампанское',
  'Белое вино',
  'Красное вино',
  'Коньяк',
  'Водка',
  'Безалкогольные'
];

var HEADERS = [
  'ID',
  'Дата и время',
  'ФИО',
  'Присутствие',
  'Гостей',
  'С кем',
  'Напитки',
  'Питание / аллергии',
  'Трансфер',
  'Песня',
  'Пожелание',
  'Источник',
  'Client ID',
  'Submission ID',
  'Обновлено',
  'Формат'
].concat(DRINK_HEADERS);

var COLS = {
  id: 1,
  date: 2,
  name: 3,
  attendance: 4,
  guests: 5,
  companions: 6,
  drinks: 7,
  food: 8,
  transfer: 9,
  song: 10,
  message: 11,
  source: 12,
  clientId: 13,
  submissionId: 14,
  updated: 15,
  visit: 16,
  champagne: 17,
  whiteWine: 18,
  redWine: 19,
  cognac: 20,
  vodka: 21,
  soft: 22
};

/* --------------------------------------------------------------------------
   HTTP
   -------------------------------------------------------------------------- */

function doGet(e) {
  var p = (e && e.parameter) || {};
  var callback = sanitizeCallback_(p.callback);

  try {
    if (p.action === 'status') {
      var found = rowExists_(p.id);
      return json_({ ok: true, found: found }, callback);
    }

    if (p.action === 'list') {
      if (!checkToken_(p.token)) {
        return json_({ ok: false, error: 'Неверный пароль' }, callback);
      }
      return json_({
        ok: true,
        rows: listRows_(),
        updatedAt: new Date().toISOString(),
        sheetName: SHEET_NAME
      }, callback);
    }

    return json_({
      ok: true,
      service: 'wedding-rsvp',
      time: new Date().toISOString()
    }, callback);
  } catch (error) {
    return json_({ ok: false, error: String(error && error.message ? error.message : error) }, callback);
  }
}

function doPost(e) {
  try {
    var raw = e && e.postData && e.postData.contents;
    if (!raw) return json_({ ok: false, error: 'Пустой запрос' });

    var data = JSON.parse(raw);

    if (data.action === 'submit') {
      return json_(submit_(data));
    }

    if (data.action === 'list') {
      if (!checkToken_(data.token)) {
        return json_({ ok: false, error: 'Неверный пароль' });
      }
      return json_({ ok: true, rows: listRows_() });
    }

    return json_({ ok: false, error: 'Неизвестное действие' });
  } catch (error) {
    return json_({ ok: false, error: String(error && error.message ? error.message : error) });
  }
}

function json_(payload, callback) {
  var body = callback
    ? callback + '(' + JSON.stringify(payload) + ');'
    : JSON.stringify(payload);

  var output = ContentService.createTextOutput(body);
  output.setMimeType(callback ? ContentService.MimeType.JAVASCRIPT : ContentService.MimeType.JSON);
  return output;
}

function sanitizeCallback_(callback) {
  if (!callback) return '';
  var value = String(callback);
  if (!/^[A-Za-z_$][0-9A-Za-z_$]*(\.[A-Za-z_$][0-9A-Za-z_$]*)*$/.test(value)) return '';
  return value;
}

/* --------------------------------------------------------------------------
   Анкета
   -------------------------------------------------------------------------- */

function submit_(data) {
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);

  try {
    var displayName = cleanName_(data.name);
    if (displayName.length < 2) throw new Error('Укажите имя и фамилию');
    if (displayName.length > 120) displayName = displayName.slice(0, 120);
    if (!hasFullName_(displayName)) {
      throw new Error('Укажите имя и фамилию — одного имени или одной фамилии недостаточно.');
    }

    var attendance = data.attendance === 'yes' ? 'yes' : data.attendance === 'no' ? 'no' : '';
    if (!attendance) throw new Error('Не указано присутствие');
    if (data.consent !== true) throw new Error('Нет согласия на обработку данных');

    var guests = attendance === 'yes'
      ? Math.max(1, Math.min(10, Math.floor(Number(data.guests) || 1)))
      : 0;

    var visit = attendance === 'yes'
      ? cleanVisit_(data.visit)
      : (data.visit === 'ceremony' ? 'ceremony' : '');
    var companions = attendance === 'yes' && guests > 1
      ? safeText_(data.companions, 300)
      : '';
    var drinks = attendance === 'yes' ? cleanDrinks_(data.drinks) : [];
    var food = attendance === 'yes' ? safeText_(data.food, 500) : '';
    var song = attendance === 'yes' ? safeText_(data.song, 200) : '';
    var message = safeText_(data.message, 1000);
    var transfer = attendance === 'yes' ? cleanTransfer_(data.transfer) : '';
    var source = safeText_(data.page, 300);

    var clientId = safeId_(data.clientId, 80) || Utilities.getUuid();
    var submissionId = safeId_(data.submissionId, 80) || Utilities.getUuid();

    var sheet = getSheet_();
    var row = findRow_(sheet, clientId, submissionId, displayName);
    var now = new Date();
    var id = row ? sheet.getRange(row, COLS.id).getValue() : Utilities.getUuid();
    if (!id) id = Utilities.getUuid();

    var values = [
      id,
      row ? sheet.getRange(row, COLS.date).getValue() || now : now,
      preventFormula_(displayName),
      attendance === 'yes' ? 'Да' : 'Нет',
      guests,
      preventFormula_(companions),
      preventFormula_(drinks.join(', ')),
      preventFormula_(food),
      transfer === 'yes' ? 'Да' : transfer === 'no' ? 'Нет' : transfer === 'car' ? 'На машине' : '',
      preventFormula_(song),
      preventFormula_(message),
      preventFormula_(source),
      clientId,
      submissionId,
      now,
      visitLabel_(visit)
    ].concat(drinkFlags_(drinks));

    if (row) {
      sheet.getRange(row, 1, 1, HEADERS.length).setValues([values]);
    } else {
      row = sheet.getLastRow() + 1;
      sheet.getRange(row, 1, 1, HEADERS.length).setValues([values]);
    }

    sheet.getRange(row, COLS.date).setNumberFormat('dd.MM.yyyy HH:mm');
    sheet.getRange(row, COLS.updated).setNumberFormat('dd.MM.yyyy HH:mm');

    return {
      ok: true,
      updated: Boolean(values[1] && row > 1 && values[1] !== now),
      id: id,
      submissionId: submissionId
    };
  } finally {
    try { lock.releaseLock(); } catch (error) { /* ignore */ }
  }
}

function cleanDrinks_(drinks) {
  if (!Array.isArray(drinks)) return [];
  var allowed = DRINK_HEADERS.concat(['Виски']);
  var seen = {};
  var out = [];
  drinks.forEach(function (item) {
    var value = safeText_(item, 40);
    if (allowed.indexOf(value) !== -1 && !seen[value]) {
      seen[value] = true;
      out.push(value);
    }
  });
  return out;
}

function drinkFlags_(drinks) {
  return DRINK_HEADERS.map(function (label) {
    return drinks.indexOf(label) === -1 ? 0 : 1;
  });
}

function cleanTransfer_(value) {
  var v = String(value || '');
  return v === 'yes' || v === 'no' || v === 'car' ? v : '';
}

function cleanVisit_(value) {
  var v = String(value || '');
  return v === 'full' || v === 'ceremony' || v === 'buffet' ? v : 'full';
}

function visitLabel_(value) {
  if (value === 'ceremony') return 'Только ЗАГС';
  if (value === 'buffet') return 'С фуршета';
  if (value === 'full') return 'Весь день';
  return '';
}

function visitCode_(label) {
  var v = String(label || '');
  if (v === 'Только ЗАГС') return 'ceremony';
  if (v === 'С фуршета') return 'buffet';
  if (v === 'Весь день') return 'full';
  return '';
}

function safeText_(value, maxLength) {
  if (value === null || value === undefined) return '';
  var text = String(value)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length > maxLength) text = text.slice(0, maxLength);
  return text;
}

function cleanName_(value) {
  return safeText_(value, 120);
}

function hasFullName_(value) {
  var parts = String(value || '').trim().split(' ');
  var fullParts = 0;
  for (var i = 0; i < parts.length; i++) {
    var part = parts[i];
    if (!/^[A-Za-zА-Яа-яЁё]+(?:[-'’][A-Za-zА-Яа-яЁё]+)*$/.test(part)) return false;
    if (part.replace(/[^A-Za-zА-Яа-яЁё]/g, '').length >= 2) fullParts++;
  }
  return fullParts >= 2;
}

/**
 * Не даём Google Таблицам принять текст гостя за формулу.
 * Невидимый ZWSP в начале превращает «=...» в обычный текст.
 */
function preventFormula_(value) {
  var text = String(value === null || value === undefined ? '' : value);
  return /^[=+\-@\t\r]/.test(text) ? '\u200B' + text : text;
}

function unprotectFormula_(value) {
  return String(value === null || value === undefined ? '' : value).replace(/\u200B/g, '');
}

function safeId_(value, maxLength) {
  if (!value) return '';
  var text = String(value).trim();
  if (!/^[A-Za-z0-9_-]{6,80}$/.test(text)) return '';
  return text.slice(0, maxLength);
}

function normalizeName_(value) {
  return String(value || '')
    .replace(/\u200B/g, '')
    .replace(/\s+/g, ' ')
    .replace(/ё/g, 'е')
    .replace(/Ё/g, 'Е')
    .trim()
    .toLowerCase();
}

/* --------------------------------------------------------------------------
   Поиск и обновление строки
   -------------------------------------------------------------------------- */

function findRow_(sheet, clientId, submissionId, name) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return 0;

  var values = sheet.getRange(2, 1, lastRow - 1, HEADERS.length).getValues();
  var nameKey = normalizeName_(name);
  var byName = 0;

  for (var i = 0; i < values.length; i++) {
    var row = values[i];
    if (submissionId && String(row[COLS.submissionId - 1]) === submissionId) return i + 2;
    if (clientId && String(row[COLS.clientId - 1]) === clientId && normalizeName_(row[COLS.name - 1]) === nameKey) {
      return i + 2;
    }
    if (!byName && nameKey && normalizeName_(row[COLS.name - 1]) === nameKey) {
      byName = i + 2;
    }
  }

  return byName;
}

function rowExists_(id) {
  if (!id || !/^[A-Za-z0-9_-]{6,80}$/.test(String(id))) return false;

  var sheet = getExistingSheet_();
  if (!sheet) return false;

  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return false;

  var finder = sheet.getRange(2, COLS.submissionId, lastRow - 1, 1)
    .createTextFinder(String(id))
    .matchEntireCell(true);
  return Boolean(finder.findNext());
}

/* --------------------------------------------------------------------------
   Чтение для админки
   -------------------------------------------------------------------------- */

function listRows_() {
  var sheet = getExistingSheet_();
  if (!sheet) return [];

  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];

  var values = sheet.getRange(2, 1, lastRow - 1, HEADERS.length).getValues();
  var timezone = Session.getScriptTimeZone();

  return values
    .filter(function (row) { return unprotectFormula_(row[COLS.name - 1]).trim() !== ''; })
    .map(function (row) {
      var attending = row[COLS.attendance - 1] === 'Да';
      var rawVisit = visitCode_(unprotectFormula_(row[COLS.visit - 1]));
      var visit = attending
        ? (rawVisit || 'full')
        : (rawVisit === 'ceremony' ? 'ceremony' : '');
      return {
        id: String(row[COLS.id - 1] || ''),
        date: formatDate_(row[COLS.date - 1], timezone),
        name: unprotectFormula_(row[COLS.name - 1]),
        attendance: attending ? 'yes' : 'no',
        visit: visit,
        visitLabel: visitLabel_(visit),
        guests: Number(row[COLS.guests - 1]) || 0,
        companions: unprotectFormula_(row[COLS.companions - 1]),
        drinks: unprotectFormula_(row[COLS.drinks - 1]),
        food: unprotectFormula_(row[COLS.food - 1]),
        transfer: row[COLS.transfer - 1] === 'Да'
          ? 'yes'
          : row[COLS.transfer - 1] === 'На машине'
            ? 'car'
            : 'no',
        song: unprotectFormula_(row[COLS.song - 1]),
        message: unprotectFormula_(row[COLS.message - 1]),
        source: unprotectFormula_(row[COLS.source - 1]),
        clientId: String(row[COLS.clientId - 1] || ''),
        submissionId: String(row[COLS.submissionId - 1] || ''),
        updated: formatDate_(row[COLS.updated - 1], timezone)
      };
    });
}

function formatDate_(value, timezone) {
  if (!value) return '';
  if (Object.prototype.toString.call(value) === '[object Date]') {
    return Utilities.formatDate(value, timezone, "yyyy-MM-dd'T'HH:mm:ss");
  }
  return String(value);
}

/* --------------------------------------------------------------------------
   Доступ и таблица
   -------------------------------------------------------------------------- */

function checkToken_(token) {
  var expected = PropertiesService.getScriptProperties().getProperty('ADMIN_TOKEN');
  if (!expected) {
    throw new Error('Не задан ADMIN_TOKEN. Откройте «Настройки проекта» → «Свойства скрипта» и добавьте пароль.');
  }
  return token !== undefined && token !== null && String(token) === String(expected);
}

function getExistingSheet_() {
  var spreadsheet = SpreadsheetApp.getActiveSpreadsheet();

  if (!spreadsheet) {
    var id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
    if (id) spreadsheet = SpreadsheetApp.openById(id);
  }
  if (!spreadsheet) return null;

  return spreadsheet.getSheetByName(SHEET_NAME);
}

function getSheet_() {
  var spreadsheet = SpreadsheetApp.getActiveSpreadsheet();

  if (!spreadsheet) {
    var id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
    if (id) spreadsheet = SpreadsheetApp.openById(id);
  }
  if (!spreadsheet) {
    throw new Error('Не найдена Google Таблица. Привяжите скрипт к таблице или задайте SHEET_ID в свойствах.');
  }

  var sheet = spreadsheet.getSheetByName(SHEET_NAME);
  if (!sheet) sheet = spreadsheet.insertSheet(SHEET_NAME);

  ensureSheet_(sheet);
  return sheet;
}

function ensureSheet_(sheet) {
  var hasHeaders = sheet.getLastRow() > 0 &&
    String(sheet.getRange(1, 1, 1, HEADERS.length).getValues()[0].join('')).trim() !== '';

  if (!hasHeaders) {
    sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]);
    sheet.getRange(1, 1, 1, HEADERS.length)
      .setBackground('#5f8ba1')
      .setFontColor('#ffffff')
      .setFontWeight('bold')
      .setFontSize(10)
      .setVerticalAlignment('middle')
      .setHorizontalAlignment('center');
    sheet.setRowHeight(1, 34);
    sheet.setFrozenRows(1);
    sheet.setColumnWidth(1, 38);
    sheet.setColumnWidth(2, 140);
    sheet.setColumnWidth(3, 190);
    sheet.setColumnWidth(4, 110);
    sheet.setColumnWidth(5, 80);
    sheet.setColumnWidth(6, 180);
    sheet.setColumnWidth(7, 190);
    sheet.setColumnWidth(8, 220);
    sheet.setColumnWidth(9, 110);
    sheet.setColumnWidth(10, 190);
    sheet.setColumnWidth(11, 260);
    sheet.setColumnWidth(12, 240);
    sheet.setColumnWidth(13, 260);
    sheet.setColumnWidth(14, 260);
    sheet.setColumnWidth(15, 140);
    sheet.setColumnWidth(16, 160);
    for (var d = 0; d < DRINK_HEADERS.length; d++) {
      sheet.setColumnWidth(COLS.champagne + d, 125);
    }

    try {
      sheet.getRange(2, 1, Math.max(sheet.getMaxRows() - 1, 1), HEADERS.length)
        .applyRowBanding(SpreadsheetApp.BandingTheme.LIGHT_BLUE);
      sheet.getRange(2, 8, Math.max(sheet.getMaxRows() - 1, 1), 1).setWrap(true);
      sheet.getRange(2, 11, Math.max(sheet.getMaxRows() - 1, 1), 1).setWrap(true);
    } catch (error) {
      /* оформление не критично */
    }
  } else {
    var headerValues = sheet.getRange(1, 1, 1, HEADERS.length).getValues()[0];
    if (String(headerValues[COLS.visit - 1] || '').trim() !== HEADERS[COLS.visit - 1]) {
      sheet.getRange(1, COLS.visit, 1, 1)
        .setValue(HEADERS[COLS.visit - 1])
        .setBackground('#5f8ba1')
        .setFontColor('#ffffff')
        .setFontWeight('bold')
        .setFontSize(10)
        .setHorizontalAlignment('center');
      sheet.setColumnWidth(COLS.visit, 160);
    }

    var addedDrinkColumns = false;
    DRINK_HEADERS.forEach(function (label, index) {
      var col = COLS.champagne + index;
      if (String(headerValues[col - 1] || '').trim() !== label) {
        sheet.getRange(1, col, 1, 1)
          .setValue(label)
          .setBackground('#5f8ba1')
          .setFontColor('#ffffff')
          .setFontWeight('bold')
          .setFontSize(10)
          .setHorizontalAlignment('center');
        sheet.setColumnWidth(col, 125);
        addedDrinkColumns = true;
      }
    });
    if (addedDrinkColumns) backfillDrinkColumns_(sheet);

    sheet.setFrozenRows(1);
  }
}

function backfillDrinkColumns_(sheet) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return;

  var summary = sheet.getRange(2, COLS.drinks, lastRow - 1, 1).getValues();
  var flags = summary.map(function (row) {
    var selected = String(row[0] || '').split(',').map(function (item) { return item.trim(); });
    return drinkFlags_(selected);
  });
  if (!flags.length) return;

  sheet.getRange(2, COLS.champagne, flags.length, DRINK_HEADERS.length).setValues(flags);
}

/* --------------------------------------------------------------------------
   Первичная настройка
   -------------------------------------------------------------------------- */

function setup() {
  var properties = PropertiesService.getScriptProperties();
  var token = properties.getProperty('ADMIN_TOKEN');

  if (!token) {
    token = Utilities.getUuid().replace(/-/g, '').slice(0, 16);
    properties.setProperty('ADMIN_TOKEN', token);
  }

  getSheet_();

  Logger.log('Пароль для admin.html: ' + token);
  try {
    SpreadsheetApp.getActive().toast(
      'Таблица готова. Пароль админки: ' + token,
      'Свадьба',
      20
    );
  } catch (error) {
    /* веб-приложение — всплывающее окно недоступно */
  }

  return token;
}

function showToken() {
  var token = PropertiesService.getScriptProperties().getProperty('ADMIN_TOKEN');
  Logger.log(token ? 'Пароль admin.html: ' + token : 'ADMIN_TOKEN ещё не задан. Запустите setup.');
  try {
    SpreadsheetApp.getUi().alert(
      token
        ? 'Пароль для страницы admin.html:\n\n' + token
        : 'Пароль ещё не задан. Запустите функцию setup.'
    );
  } catch (error) {
    /* нет UI — смотрите журнал */
  }
}

function addDrinkColumns() {
  var sheet = getSheet_();
  backfillDrinkColumns_(sheet);
  try {
    SpreadsheetApp.getActive().toast('Колонки напитков готовы', 'Свадьба', 8);
  } catch (error) {
    /* всплывающее окно недоступно */
  }
}

function syncDrinkColumns() {
  var sheet = getExistingSheet_();
  if (!sheet) throw new Error('Таблица ещё не создана. Запустите setup.');
  ensureSheet_(sheet);
  backfillDrinkColumns_(sheet);
  try {
    SpreadsheetApp.getActive().toast('Колонки напитков заполнены из столбца «Напитки»', 'Свадьба', 8);
  } catch (error) {
    /* всплывающее окно недоступно */
  }
}

function onOpen() {
  try {
    SpreadsheetApp.getUi()
      .createMenu('Свадьба')
      .addItem('Настроить таблицу', 'setup')
      .addItem('Добавить колонки напитков', 'addDrinkColumns')
      .addItem('Заполнить колонки напитков', 'syncDrinkColumns')
      .addItem('Показать пароль админки', 'showToken')
      .addToUi();
  } catch (error) {
    /* не критично */
  }
  try {
    var sheet = getExistingSheet_();
    if (sheet) {
      ensureSheet_(sheet);
      backfillDrinkColumns_(sheet);
    }
  } catch (error) {
    /* при отсутствии прав или привязки — не мешаем открытию */
  }
}
