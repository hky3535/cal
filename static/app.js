const weekdayLabels = [
  "\u65e5",
  "\u4e00",
  "\u4e8c",
  "\u4e09",
  "\u56db",
  "\u4e94",
  "\u516d",
];

const PERIOD_OPTIONS = [
  { key: "all_day", label: "\u5168\u5929" },
  { key: "morning", label: "\u4e0a\u5348" },
  { key: "afternoon", label: "\u4e0b\u5348" },
  { key: "evening", label: "\u665a\u4e0a" },
  { key: "late_night", label: "\u51cc\u6668" },
];

const today = new Date();

const state = {
  selectedDate: formatDate(today),
  currentMonth: new Date(today.getFullYear(), today.getMonth(), 1),
  scheduleMap: new Map(),
  calendarDayMap: new Map(),
  calendarMonthMap: new Map(),
  loadedYears: new Set(),
  editingId: null,
  infoExpanded: false,
  creatingSchedule: false,
  updatingScheduleIds: new Set(),
  deletingScheduleIds: new Set(),
  selectedPeriodLabel: "all_day",
};

const elements = {
  monthTitle: document.getElementById("month-title"),
  weekdayRow: document.getElementById("weekday-row"),
  calendarGrid: document.getElementById("calendar-grid"),
  selectedDateTitle: document.getElementById("selected-date-title"),
  selectedDateSubtitle: document.getElementById("selected-date-subtitle"),
  dayTypePill: document.getElementById("day-type-pill"),
  dayInfoCard: document.getElementById("day-info-card"),
  dayInfoToggle: document.getElementById("day-info-toggle"),
  infoLunarLine: document.getElementById("info-lunar-line"),
  infoGrid: document.getElementById("info-grid"),
  infoSuit: document.getElementById("info-suit"),
  infoAvoid: document.getElementById("info-avoid"),
  scheduleSectionTitle: document.getElementById("schedule-section-title"),
  scheduleSectionSubtitle: document.getElementById("schedule-section-subtitle"),
  scheduleList: document.getElementById("schedule-list"),
  emptyState: document.getElementById("empty-state"),
  importCalendarBtn: document.getElementById("import-calendar-btn"),
  exportCalendarBtn: document.getElementById("export-calendar-btn"),
  importScheduleBtn: document.getElementById("import-schedule-btn"),
  exportScheduleBtn: document.getElementById("export-schedule-btn"),
  dataPanel: document.getElementById("data-panel"),
  dataPanelToggle: document.getElementById("data-panel-toggle"),
  importCalendarInput: document.getElementById("import-calendar-input"),
  importScheduleInput: document.getElementById("import-schedule-input"),
  form: document.getElementById("schedule-form"),
  periodSelector: document.getElementById("period-selector"),
  startTime: document.getElementById("start-time"),
  endTime: document.getElementById("end-time"),
  content: document.getElementById("schedule-content"),
  toggleForm: document.getElementById("toggle-form"),
  cancelForm: document.getElementById("cancel-form"),
  goToday: document.getElementById("go-today"),
  prevMonth: document.getElementById("prev-month"),
  nextMonth: document.getElementById("next-month"),
};

init();

async function init() {
  renderWeekdays();
  renderPeriodButtonsInto(elements.periodSelector, state.selectedPeriodLabel);
  bindEvents();
  seedFormDefaults();
  await loadConfig();
  await ensureYearLoaded(today.getFullYear());
  renderAll();
}

function bindEvents() {
  window.addEventListener("resize", () => {
    renderCalendar();
  });

  elements.prevMonth.addEventListener("click", async () => {
    state.currentMonth = new Date(
      state.currentMonth.getFullYear(),
      state.currentMonth.getMonth() - 1,
      1
    );
    await ensureYearLoaded(state.currentMonth.getFullYear());
    renderCalendar();
  });

  elements.nextMonth.addEventListener("click", async () => {
    state.currentMonth = new Date(
      state.currentMonth.getFullYear(),
      state.currentMonth.getMonth() + 1,
      1
    );
    await ensureYearLoaded(state.currentMonth.getFullYear());
    renderCalendar();
  });

  elements.toggleForm.addEventListener("click", () => {
    state.editingId = null;
    elements.form.classList.toggle("hidden");
    if (!elements.form.classList.contains("hidden")) {
      elements.content.focus();
    }
  });

  elements.cancelForm.addEventListener("click", hideForm);

  elements.goToday.addEventListener("click", async () => {
    state.selectedDate = formatDate(today);
    state.currentMonth = new Date(today.getFullYear(), today.getMonth(), 1);
    await ensureYearLoaded(today.getFullYear());
    renderAll();
  });

  elements.dayInfoToggle.addEventListener("click", () => {
    state.infoExpanded = !state.infoExpanded;
    renderInfoCollapseState();
  });

  elements.importCalendarBtn.addEventListener("click", () => {
    elements.importCalendarInput.click();
  });

  elements.importScheduleBtn.addEventListener("click", () => {
    elements.importScheduleInput.click();
  });

  elements.dataPanelToggle.addEventListener("click", () => {
    const collapsed = elements.dataPanel.classList.toggle("collapsed");
    elements.dataPanelToggle.setAttribute("aria-expanded", String(!collapsed));
  });

  elements.exportCalendarBtn.addEventListener("click", () => {
    window.location.href = "/api/export/calendar";
  });

  elements.exportScheduleBtn.addEventListener("click", () => {
    window.location.href = "/api/export/schedule";
  });

  elements.importCalendarInput.addEventListener("change", async () => {
    const [file] = elements.importCalendarInput.files || [];
    if (file) {
      await importJsonFile("/api/import/calendar", file);
    }
    elements.importCalendarInput.value = "";
  });

  elements.importScheduleInput.addEventListener("change", async () => {
    const [file] = elements.importScheduleInput.files || [];
    if (file) {
      await importJsonFile("/api/import/schedule", file);
    }
    elements.importScheduleInput.value = "";
  });

  elements.form.addEventListener("submit", async (event) => {
    event.preventDefault();
    await createSchedule();
  });

  elements.startTime.addEventListener("input", clearSelectedPeriodIfManualTime);
  elements.endTime.addEventListener("input", clearSelectedPeriodIfManualTime);

  bindPeriodSelector(elements.periodSelector, (periodKey) => {
    state.selectedPeriodLabel = periodKey;
    elements.startTime.value = "";
    elements.endTime.value = "";
  });
}

async function loadConfig() {
  const response = await fetch("/api/config");
  const payload = await response.json();
  hydrateSchedules(payload.schedules.items || []);
  hydrateCalendarMonths(payload.calendar?.months || []);
}

async function importJsonFile(url, file) {
  const formData = new FormData();
  formData.append("file", file);

  const response = await fetch(url, {
    method: "POST",
    body: formData,
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    alert(error.detail || "\u5bfc\u5165\u5931\u8d25");
    return;
  }

  state.scheduleMap = new Map();
  state.calendarDayMap = new Map();
  state.calendarMonthMap = new Map();
  state.loadedYears = new Set();
  await loadConfig();
  await ensureYearLoaded(state.currentMonth.getFullYear());
  renderAll();
}

async function ensureYearLoaded(year) {
  if (state.loadedYears.has(year)) {
    return;
  }

  const response = await fetch(`/api/calendar/${year}`);
  if (!response.ok) {
    state.loadedYears.add(year);
    return;
  }

  const payload = await response.json();
  hydrateCalendarMonths(payload.months || []);
}

function hydrateSchedules(items) {
  state.scheduleMap = new Map();
  items.forEach((item) => {
    if (!state.scheduleMap.has(item.date)) {
      state.scheduleMap.set(item.date, []);
    }
    state.scheduleMap.get(item.date).push(item);
  });

  for (const [date, schedules] of state.scheduleMap.entries()) {
    schedules.sort(compareSchedules);
    state.scheduleMap.set(date, schedules);
  }
}

function hydrateCalendarMonths(months) {
  if (!Array.isArray(months)) {
    return;
  }

  months.forEach((month) => {
    if (!month || typeof month !== "object") {
      return;
    }
    const key = `${month.year}-${String(month.month).padStart(2, "0")}`;
    state.calendarMonthMap.set(key, month);
    state.loadedYears.add(month.year);
    const days = Array.isArray(month.days) ? month.days : [];
    days.forEach((day) => {
      state.calendarDayMap.set(day.date, day);
    });
  });
}

function renderAll() {
  renderCalendar();
  renderDayInfo();
  renderInfoCollapseState();
  renderSchedules();
}

function renderWeekdays() {
  elements.weekdayRow.innerHTML = weekdayLabels
    .map((label, index) => {
      const weekendClass = index === 0 || index === 6 ? "weekend" : "";
      return `<div class="weekday ${weekendClass}">${label}</div>`;
    })
    .join("");
}

function renderCalendar() {
  const year = state.currentMonth.getFullYear();
  const month = state.currentMonth.getMonth() + 1;
  elements.monthTitle.textContent = `${year}\u5e74${month}\u6708`;

  const firstDay = new Date(year, month - 1, 1);
  const startDate = new Date(firstDay);
  startDate.setDate(firstDay.getDate() - firstDay.getDay());

  const cells = [];
  for (let index = 0; index < 42; index += 1) {
    const date = new Date(startDate);
    date.setDate(startDate.getDate() + index);
    cells.push(renderDayCard(date, month - 1));
  }

  elements.calendarGrid.innerHTML = cells.join("");
  elements.calendarGrid.querySelectorAll(".day-card").forEach((button) => {
    button.addEventListener("click", async () => {
      state.selectedDate = button.dataset.date;
      const selected = new Date(`${state.selectedDate}T00:00:00`);
      state.currentMonth = new Date(selected.getFullYear(), selected.getMonth(), 1);
      await ensureYearLoaded(selected.getFullYear());
      renderAll();
    });
  });
}

function renderDayCard(date, visibleMonth) {
  const dateKey = formatDate(date);
  const dayInfo = state.calendarDayMap.get(dateKey);
  const isOtherMonth = date.getMonth() !== visibleMonth;
  const isToday = dateKey === formatDate(today);
  const isSelected = dateKey === state.selectedDate;
  const schedules = state.scheduleMap.get(dateKey) || [];
  const isWeekend = date.getDay() === 0 || date.getDay() === 6;
  const isHoliday = dayInfo?.type === 2;
  const isWorkdayWeekend = isWeekend && dayInfo?.type === 0;

  const classes = [
    "day-card",
    isOtherMonth ? "other-month" : "",
    isToday ? "today" : "",
    isSelected ? "selected" : "",
    !isOtherMonth && isWeekend ? "weekend-current" : "",
    isHoliday ? "is-holiday" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const tag = isHoliday
    ? '<span class="tag holiday">\u4f11</span>'
    : isWorkdayWeekend
      ? '<span class="tag workday">\u73ed</span>'
      : "";

  const calendarDisplay = getCalendarDisplayText(dayInfo);
  const compactCalendar = isCompactCalendarMode();
  const dots = schedules
    .slice(0, 4)
    .map(() => '<span class="task-dot"></span>')
    .join("");

  return `
    <button type="button" class="${classes} ${compactCalendar ? "compact-mobile-card" : ""}" data-date="${dateKey}">
      ${tag}
      <div class="day-number">${date.getDate()}</div>
      <div class="day-meta ${calendarDisplay.kind === "lunar" ? "is-lunar" : ""}">${compactCalendar ? "" : escapeHtml(calendarDisplay.text)}</div>
      ${dots ? `<div class="task-dots">${dots}</div>` : ""}
    </button>
  `;
}

function renderDayInfo() {
  const selected = new Date(`${state.selectedDate}T00:00:00`);
  const dayInfo = state.calendarDayMap.get(state.selectedDate);
  const weekdayText = formatWeekday(selected);
  const typeText = getTypeText(dayInfo, selected);

  elements.selectedDateTitle.textContent = `${selected.getFullYear()}\u5e74${selected.getMonth() + 1}\u6708${selected.getDate()}\u65e5`;
  elements.selectedDateSubtitle.textContent = "";
  elements.infoLunarLine.textContent = dayInfo
    ? buildCollapsedMetaLine(dayInfo, weekdayText, typeText)
    : "";

  elements.dayTypePill.textContent = dayInfo ? typeText : "";
  elements.dayTypePill.className = "day-type-pill";
  if (dayInfo?.type === 2) {
    elements.dayTypePill.classList.add("holiday");
  } else if (selected.getDay() >= 6 && dayInfo?.type === 0) {
    elements.dayTypePill.classList.add("workday");
  }

  const gridItems = [
    { label: "\u8282\u65e5/\u7c7b\u578b", value: dayInfo?.typeDes || "" },
    { label: "\u8282\u6c14", value: normalizeSolarTerm(dayInfo?.solarTerms) || "" },
    { label: "\u661f\u5ea7", value: dayInfo?.constellation || "" },
    { label: "\u5e74\u5185\u5929\u6570", value: dayInfo?.dayOfYear ? `\u7b2c ${dayInfo.dayOfYear} \u5929` : "" },
    { label: "\u5e74\u5185\u5468\u6570", value: dayInfo?.weekOfYear ? `\u7b2c ${dayInfo.weekOfYear} \u5468` : "" },
    {
      label: "\u6708\u5185\u5de5\u4f5c\u65e5\u5e8f",
      value: dayInfo && typeof dayInfo.indexWorkDayOfMonth === "number"
        ? `\u7b2c ${dayInfo.indexWorkDayOfMonth} \u4e2a`
        : "",
    },
  ];

  elements.infoGrid.innerHTML = gridItems
    .map(
      (item) => `
        <div class="info-item">
          <span class="info-label">${item.label}</span>
          <div class="info-value">${escapeHtml(item.value)}</div>
        </div>
      `
    )
    .join("");

  elements.infoSuit.textContent = normalizeDetailText(dayInfo?.suit, true);
  elements.infoAvoid.textContent = normalizeDetailText(dayInfo?.avoid, true);
}

function renderInfoCollapseState() {
  elements.dayInfoCard.classList.toggle("collapsed", !state.infoExpanded);
  elements.dayInfoToggle.setAttribute("aria-expanded", String(state.infoExpanded));
}

function renderSchedules() {
  const schedules = state.scheduleMap.get(state.selectedDate) || [];
  const completedCount = schedules.filter((item) => item.completed).length;
  const pendingCount = schedules.length - completedCount;

  elements.scheduleSectionTitle.textContent = "\u65e5\u7a0b";
  elements.scheduleSectionSubtitle.textContent = `\u672a\u5b8c\u6210 ${pendingCount} \u00b7 \u5df2\u5b8c\u6210 ${completedCount}`;

  if (!schedules.length) {
    elements.scheduleList.innerHTML = "";
    elements.emptyState.classList.remove("hidden");
    elements.emptyState.innerHTML =
      "<p>\u5f53\u5929\u8fd8\u6ca1\u6709\u65e5\u7a0b\uff0c\u70b9\u51fb\u53f3\u4e0a\u89d2\u52a0\u53f7\u5f00\u59cb\u6dfb\u52a0</p>";
    return;
  }

  elements.emptyState.classList.add("hidden");
  elements.scheduleList.innerHTML = schedules
    .map((item) => {
      const activePeriod = item.period_label || inferPeriodLabel(item.start_time, item.end_time);
      return `
        <article class="schedule-item ${item.completed ? "completed" : ""}">
          <div class="schedule-item-main">
            <input class="schedule-check" type="checkbox" data-check-id="${item.id}" ${item.completed ? "checked" : ""} />
            <div class="schedule-time">${renderScheduleTime(item)}</div>
            <div class="schedule-content">${escapeHtml(item.content)}</div>
            <button class="edit-btn" type="button" data-id="${item.id}">\u7f16\u8f91</button>
          </div>
          <form class="schedule-edit-form ${state.editingId === item.id ? "" : "hidden"}" data-id="${item.id}">
            <div class="period-selector" data-edit-period-selector="${item.id}">
              ${renderPeriodButtons(activePeriod)}
            </div>
            <div class="time-group">
              <label>
                <span>\u5f00\u59cb</span>
                <input type="time" name="start_time" value="${item.period_label ? "" : item.start_time}" />
              </label>
              <label>
                <span>\u7ed3\u675f</span>
                <input type="time" name="end_time" value="${item.period_label ? "" : item.end_time}" />
              </label>
            </div>
            <div class="content-group">
              <label>\u5185\u5bb9</label>
              <input type="text" name="content" maxlength="200" value="${escapeAttribute(item.content)}" required />
            </div>
            <div class="edit-actions">
              <button class="delete-btn" type="button" data-delete-id="${item.id}">\u5220\u9664</button>
              <button class="ghost-btn" type="button" data-cancel-id="${item.id}">\u53d6\u6d88</button>
              <button class="confirm-btn" type="submit">\u2713</button>
            </div>
          </form>
        </article>
      `;
    })
    .join("");

  elements.scheduleList.querySelectorAll(".edit-btn").forEach((button) => {
    button.addEventListener("click", () => {
      elements.form.classList.add("hidden");
      state.editingId = Number(button.dataset.id);
      renderSchedules();
    });
  });

  elements.scheduleList.querySelectorAll("[data-check-id]").forEach((checkbox) => {
    checkbox.addEventListener("change", async () => {
      await toggleScheduleCompleted(Number(checkbox.dataset.checkId), checkbox.checked);
    });
  });

  elements.scheduleList.querySelectorAll("[data-cancel-id]").forEach((button) => {
    button.addEventListener("click", () => {
      state.editingId = null;
      renderSchedules();
    });
  });

  elements.scheduleList.querySelectorAll("[data-delete-id]").forEach((button) => {
    button.addEventListener("click", async () => {
      await deleteSchedule(Number(button.dataset.deleteId));
    });
  });

  elements.scheduleList.querySelectorAll(".schedule-edit-form").forEach((form) => {
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      await updateSchedule(Number(form.dataset.id), form);
    });
  });

  elements.scheduleList.querySelectorAll("[data-edit-period-selector]").forEach((selector) => {
    bindPeriodSelector(selector, () => {
      const form = selector.closest("form");
      const startInput = form?.querySelector('input[name="start_time"]');
      const endInput = form?.querySelector('input[name="end_time"]');
      if (startInput) startInput.value = "";
      if (endInput) endInput.value = "";
    });
  });

  elements.scheduleList
    .querySelectorAll('.schedule-edit-form input[name="start_time"], .schedule-edit-form input[name="end_time"]')
    .forEach((input) => {
      input.addEventListener("input", () => {
        const form = input.closest("form");
        const selector = form?.querySelector("[data-edit-period-selector]");
        if (selector) {
          syncPeriodButtons(selector, null);
        }
      });
    });
}

async function createSchedule() {
  if (state.creatingSchedule) {
    return;
  }

  const payload = {
    date: state.selectedDate,
    start_time: elements.startTime.value || null,
    end_time: elements.endTime.value || null,
    period_label: elements.startTime.value || elements.endTime.value ? null : state.selectedPeriodLabel,
    content: elements.content.value.trim(),
  };

  state.creatingSchedule = true;
  try {
    const response = await fetch("/api/schedules", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const error = await response.json();
      alert(error.detail || "\u65b0\u589e\u5931\u8d25");
      return;
    }

    const created = await response.json();
    if (!state.scheduleMap.has(created.date)) {
      state.scheduleMap.set(created.date, []);
    }
    const exists = (state.scheduleMap.get(created.date) || []).some((item) => item.id === created.id);
    if (!exists) {
      state.scheduleMap.get(created.date).push(created);
    } else {
      replaceScheduleInState(created);
    }
    sortScheduleMapForDate(created.date);
    hideForm();
    renderAll();
  } finally {
    state.creatingSchedule = false;
  }
}

async function updateSchedule(id, form) {
  if (state.updatingScheduleIds.has(id)) {
    return;
  }

  const formData = new FormData(form);
  const payload = {
    start_time: String(formData.get("start_time") || "") || null,
    end_time: String(formData.get("end_time") || "") || null,
    period_label: resolveEditFormPeriodLabel(form),
    content: String(formData.get("content") || "").trim(),
    completed: getScheduleById(id)?.completed || false,
  };

  state.updatingScheduleIds.add(id);
  try {
    const response = await fetch(`/api/schedules/${id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const error = await response.json();
      alert(error.detail || "\u4fdd\u5b58\u5931\u8d25");
      return;
    }

    const updated = await response.json();
    replaceScheduleInState(updated);
    state.editingId = null;
    renderAll();
  } finally {
    state.updatingScheduleIds.delete(id);
  }
}

async function toggleScheduleCompleted(id, completed) {
  const current = getScheduleById(id);
  if (!current) {
    return;
  }

  const response = await fetch(`/api/schedules/${id}`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      start_time: current.period_label ? null : current.start_time,
      end_time: current.period_label ? null : current.end_time,
      period_label: current.period_label,
      content: current.content,
      completed,
    }),
  });

  if (!response.ok) {
    alert("\u66f4\u65b0\u5b8c\u6210\u72b6\u6001\u5931\u8d25");
    renderSchedules();
    return;
  }

  const updated = await response.json();
  replaceScheduleInState(updated);
  renderSchedules();
}

async function deleteSchedule(id) {
  if (state.deletingScheduleIds.has(id)) {
    return;
  }

  state.deletingScheduleIds.add(id);
  try {
    const response = await fetch(`/api/schedules/${id}`, {
      method: "DELETE",
    });

    if (!response.ok) {
      alert("\u5220\u9664\u5931\u8d25\uff0c\u8bf7\u7a0d\u540e\u91cd\u8bd5");
      return;
    }

    const schedules = state.scheduleMap.get(state.selectedDate) || [];
    state.scheduleMap.set(
      state.selectedDate,
      schedules.filter((item) => item.id !== id)
    );
    state.editingId = null;
    renderAll();
  } finally {
    state.deletingScheduleIds.delete(id);
  }
}

function sortScheduleMapForDate(date) {
  const items = state.scheduleMap.get(date) || [];
  items.sort(compareSchedules);
}

function getScheduleById(id) {
  const schedules = state.scheduleMap.get(state.selectedDate) || [];
  return schedules.find((item) => item.id === id) || null;
}

function replaceScheduleInState(updated) {
  const schedules = state.scheduleMap.get(updated.date) || [];
  const index = schedules.findIndex((item) => item.id === updated.id);
  if (index >= 0) {
    schedules[index] = updated;
    sortScheduleMapForDate(updated.date);
  }
}

function compareSchedules(a, b) {
  if (a.start_time === b.start_time) {
    return a.end_time.localeCompare(b.end_time);
  }
  return a.start_time.localeCompare(b.start_time);
}

function seedFormDefaults() {
  state.selectedPeriodLabel = "all_day";
  syncPeriodButtons(elements.periodSelector, state.selectedPeriodLabel);
  elements.startTime.value = "";
  elements.endTime.value = "";
}

function hideForm() {
  elements.form.reset();
  seedFormDefaults();
  elements.form.classList.add("hidden");
}

function formatDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatWeekday(date) {
  return `\u5468${weekdayLabels[date.getDay()]}`;
}

function isStackedLayout() {
  return window.innerHeight > window.innerWidth;
}

function isCompactCalendarMode() {
  return isStackedLayout();
}

function getCalendarDisplayText(dayInfo) {
  if (!dayInfo) {
    return { text: "", kind: "empty" };
  }
  const festivalText = getFestivalText(dayInfo);
  if (festivalText) {
    return { text: festivalText, kind: "festival" };
  }
  const solarTermText = normalizeSolarTerm(dayInfo.solarTerms);
  if (solarTermText) {
    return { text: solarTermText, kind: "solarTerm" };
  }
  return { text: dayInfo.lunarCalendar || "", kind: "lunar" };
}

function isFestivalText(text) {
  if (!text) {
    return false;
  }
  return !["\u5de5\u4f5c\u65e5", "\u4f11\u606f\u65e5"].includes(text);
}

function getFestivalText(dayInfo) {
  if (!dayInfo?.typeDes) {
    return "";
  }
  return isFestivalText(dayInfo.typeDes) ? dayInfo.typeDes : "";
}

function normalizeSolarTerm(text) {
  if (!text) {
    return "";
  }
  return String(text).endsWith("\u540e") ? "" : text;
}

function getTypeText(dayInfo, selected) {
  if (!dayInfo) {
    return "\u666e\u901a\u65e5";
  }
  if (dayInfo.type === 2) {
    return "\u8282\u5047\u65e5";
  }
  if (selected.getDay() >= 6 && dayInfo.type === 0) {
    return "\u8c03\u4f11\u4e0a\u73ed";
  }
  if (dayInfo.type === 1) {
    return "\u4f11\u606f\u65e5";
  }
  return "\u5de5\u4f5c\u65e5";
}

function isRedundantType(detailType, typeText) {
  const redundant = ["\u5de5\u4f5c\u65e5", "\u4f11\u606f\u65e5"];
  return redundant.includes(detailType) && redundant.includes(typeText) && detailType === typeText;
}

function buildCollapsedMetaLine(dayInfo, weekdayText, typeText) {
  const parts = [weekdayText];
  if (dayInfo?.yearTips || dayInfo?.chineseZodiac) {
    parts.push(`${dayInfo.yearTips || ""}\u5e74${dayInfo.chineseZodiac || ""}`.trim());
  }
  if (dayInfo?.lunarCalendar) {
    parts.push(dayInfo.lunarCalendar);
  }

  const detailType = getFestivalText(dayInfo);
  const solarTermText = normalizeSolarTerm(dayInfo?.solarTerms);
  if (detailType && !isRedundantType(detailType, typeText)) {
    parts.push(detailType);
  } else if (solarTermText) {
    parts.push(solarTermText);
  }

  return parts.filter(Boolean).join(" \u00b7 ");
}

function normalizeDetailText(text, emptyAsBlank = false) {
  if (text && String(text).trim()) {
    return String(text).replaceAll(".", "\u3001");
  }
  return emptyAsBlank ? "" : "\u65e0";
}

function renderPeriodButtons(activePeriod) {
  return PERIOD_OPTIONS
    .map(
      (period) =>
        `<button class="period-btn ${activePeriod === period.key ? "active" : ""}" type="button" data-period="${period.key}">${period.label}</button>`
    )
    .join("");
}

function renderPeriodButtonsInto(container, activePeriod) {
  if (!container) {
    return;
  }
  container.innerHTML = renderPeriodButtons(activePeriod);
}

function bindPeriodSelector(container, onSelect) {
  if (!container) {
    return;
  }
  container.querySelectorAll("[data-period]").forEach((button) => {
    button.addEventListener("click", () => {
      syncPeriodButtons(container, button.dataset.period);
      onSelect?.(button.dataset.period);
    });
  });
}

function syncPeriodButtons(container, activePeriod) {
  if (!container) {
    return;
  }
  container.querySelectorAll("[data-period]").forEach((button) => {
    button.classList.toggle("active", activePeriod !== null && button.dataset.period === activePeriod);
  });
}

function clearSelectedPeriodIfManualTime() {
  if (elements.startTime.value || elements.endTime.value) {
    state.selectedPeriodLabel = null;
    syncPeriodButtons(elements.periodSelector, null);
  }
}

function resolveEditFormPeriodLabel(form) {
  const startTime = String(new FormData(form).get("start_time") || "");
  const endTime = String(new FormData(form).get("end_time") || "");
  if (startTime || endTime) {
    return null;
  }
  const active = form.querySelector("[data-edit-period-selector] .period-btn.active");
  return active ? active.dataset.period : "all_day";
}

function inferPeriodLabel(startTime, endTime) {
  if (startTime === "00:00" && (endTime === "23:59" || endTime === "24:00")) return "all_day";
  if (startTime === "00:00" && endTime === "06:00") return "late_night";
  if (startTime === "06:00" && endTime === "12:00") return "morning";
  if (startTime === "12:00" && endTime === "18:00") return "afternoon";
  if (startTime === "18:00" && (endTime === "23:59" || endTime === "24:00")) return "evening";
  return "all_day";
}

function renderScheduleTime(item) {
  const label = getPeriodLabelText(item.period_label);
  if (label) {
    return label;
  }
  return `${item.start_time}<br />${item.end_time}`;
}

function getPeriodLabelText(periodLabel) {
  const map = {
    all_day: "\u5168\u5929",
    morning: "\u4e0a\u5348",
    afternoon: "\u4e0b\u5348",
    evening: "\u665a\u4e0a",
    late_night: "\u51cc\u6668",
  };
  return map[periodLabel] || "";
}

function escapeHtml(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function escapeAttribute(text) {
  return escapeHtml(text);
}
