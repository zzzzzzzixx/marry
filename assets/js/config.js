/* =========================================================================
   НАСТРОЙКИ ПРИГЛАШЕНИЯ
   Меняйте только значения справа от двоеточий. Файл подключён на всех
   страницах, поэтому дата, имена и адрес анкеты обновятся везде сразу.
   ========================================================================= */
window.WEDDING_CONFIG = {
  couple: {
    groom: "Илья",
    bride: "Анастасия",
    names: "Илья и Анастасия",
    short: "Илья & Анастасия",
    monogram: "И&А",
    latin: "Ilya & Anastasia"
  },

  date: {
    iso: "2027-07-03T11:30:00+03:00", // начало церемонии, часовой пояс Москвы
    label: "3 июля 2027",
    short: "03.07.2027",
    weekday: "суббота",
    day: "03",
    month: "июля",
    year: "2027"
  },

  city: "Москва",
  district: "Царицыно",

  rsvp: {
    deadlineIso: "2027-05-01T23:59:59+03:00",
    deadlineLabel: "1 мая 2027"
  },

  // URL веб-приложения Google Apps Script (см. README, шаг 4).
  // Пока поле пустое, форма работает в демо-режиме и сохраняет ответы
  // только в браузере — это удобно для проверки вёрстки.
  apiUrl: "https://script.google.com/macros/s/AKfycby6uODxx97zD8-a6sUMpHhVdoSrR701OpSaD_6PXXZOpXK0VwCYLKUCSb5XsGIm4RyRww/exec",

  // Необязательно: ссылка на Google Таблицу для админ-панели.
  sheetUrl: "https://docs.google.com/spreadsheets/d/1evTlRM6aKGlsAgJeptFZ3fp5BozWrWN3iDUn7pdS1VA/edit?gid=1006660949#gid=1006660949",

  // Необязательно: контакты для гостей. Пустые поля не показываются.
  contacts: {
    telegram: "", // например "https://t.me/ilya"
    phone: "",    // например "+7 999 123-45-67"
    email: ""     // например "wedding@example.com"
  },

  calendar: {
    title: "Свадьба Ильи и Анастасии",
    description: "Церемония в Оперном доме Царицыно, банкет в ресторане Fisherix.",
    location: "Оперный дом, музей-заповедник «Царицыно», Москва",
    startUtc: "20270703T080000Z", // 11:00 MSK
    endUtc: "20270703T193000Z"    // 22:30 MSK
  }
};
