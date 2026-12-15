"use strict";

const timeFormat = new Intl.DateTimeFormat("de-DE", { hour: "2-digit", minute: "2-digit" });
const dateFormat = new Intl.DateTimeFormat("de-DE", { weekday: "long", day: "numeric", month: "long" });
const rangeFormat = new Intl.DateTimeFormat("de-DE", { day: "numeric", month: "long", year: "numeric" });
const shortDateFormat = new Intl.DateTimeFormat("de-DE", { weekday: "short", day: "numeric", month: "short" });
const weekdayFormat = new Intl.DateTimeFormat("de-DE", { weekday: "long" });
const compactWeekdays = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];

function element(id) {
  return document.getElementById(id);
}

function setText(id, value) {
  const node = element(id);
  if (node.textContent !== value) node.textContent = value;
}

function createNode(tag, className, value) {
  const node = document.createElement(tag);
  node.className = className;
  if (value !== undefined) node.textContent = value;
  return node;
}

function startOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function addDays(date, count) {
  const result = startOfDay(date);
  result.setDate(result.getDate() + count);
  return result;
}

function startOfWeek(date) {
  return addDays(date, -((date.getDay() + 6) % 7));
}

function isoWeekNumber(weekStart) {
  const thursday = addDays(weekStart, 3);
  const year = thursday.getFullYear();
  const dayOfYear = (Date.UTC(year, thursday.getMonth(), thursday.getDate()) - Date.UTC(year, 0, 1)) / 86_400_000;
  return Math.floor(dayOfYear / 7) + 1;
}

function sameDay(first, second) {
  return +startOfDay(first) === +startOfDay(second);
}

function clockMinutes(date) {
  return date.getHours() * 60 + date.getMinutes() + date.getSeconds() / 60;
}

function timeRange(start, end) {
  return timeFormat.format(start) + " – " + timeFormat.format(end);
}

function eventTime(event) {
  if (sameDay(event.start, event.end)) return timeRange(event.start, event.end) + " Uhr";
  return shortDateFormat.format(event.start) + ", " + timeFormat.format(event.start) +
    " – " + shortDateFormat.format(event.end) + ", " + timeFormat.format(event.end) + " Uhr";
}

function deadline(date, now) {
  const day = sameDay(date, now) ? "" : shortDateFormat.format(date) + ", ";
  const time = date.getMinutes() === 0 ? date.getHours() : timeFormat.format(date);
  return day + time + " Uhr";
}

function isActive(event, now) {
  return event.start <= now && now < event.end;
}

async function loadSchedule() {
  if (window.location.protocol === "file:") {
    return JSON.parse(element("offline-data").textContent);
  }

  const response = await fetch("./belegung.json", { cache: "no-store" });
  if (!response.ok) throw new Error("belegung.json: HTTP " + response.status);
  return response.json();
}

function parseSchedule(data) {
  if (typeof data.raum?.name !== "string" || !data.raum.name.trim() || !Array.isArray(data.termine)) {
    throw new Error("Raumname oder Terminliste fehlt.");
  }

  const demoTime = data.demoZeit ? new Date(data.demoZeit) : null;
  if (demoTime && !Number.isFinite(+demoTime)) throw new Error("Ungültige Demo-Zeit.");

  const events = data.termine.map((item) => {
    const start = new Date(item.start);
    const end = new Date(item.ende);
    if (typeof item.titel !== "string" || !item.titel.trim() ||
        typeof item.start !== "string" || typeof item.ende !== "string" || !(start < end)) {
      throw new Error("Ein Termin hat einen ungültigen Titel oder Zeitraum.");
    }
    return { title: item.titel, start, end };
  });

  events.sort((first, second) => first.start - second.start);
  const published = data.veroeffentlicht === true;
  const setupUrl = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/settings\/secrets\/actions\/new$/.test(data.kalenderEinrichten)
    ? data.kalenderEinrichten
    : null;
  return {
    room: data.raum, demoTime, events, published, setupUrl,
    eventsForWeek: published && !demoTime ? () => events : undefined,
  };
}

function renderStatus(events, now) {
  const active = events.find((event) => isActive(event, now));
  const next = events.find((event) => event.start > now);

  element("current-card").classList.toggle("is-occupied", Boolean(active));
  setText("current-title", active ? active.title : "Raum frei");

  if (active) {
    setText("current-time", "Bis " + deadline(active.end, now));
  } else {
    setText("current-time", next && sameDay(next.start, now)
      ? "Frei bis " + deadline(next.start, now)
      : "Heute keine weiteren Termine");
  }

  setText("next-title", next ? next.title : "Keine weiteren Termine");
  const nextDate = next && !sameDay(next.start, now) && sameDay(next.start, next.end)
    ? shortDateFormat.format(next.start) + " · "
    : "";
  setText("next-time", next ? nextDate + eventTime(next) : "");
}

function segmentsForDay(events, day) {
  const tomorrow = addDays(day, 1);
  return events.filter((event) => event.start < tomorrow && event.end > day).map((event) => ({
    event,
    from: event.start <= day ? 0 : clockMinutes(event.start),
    to: event.end >= tomorrow ? 24 * 60 : clockMinutes(event.end),
  }));
}

function placeInLanes(segments) {
  let group = [];
  let laneEnds = [];
  let groupEnd = 0;

  function finishGroup() {
    for (const segment of group) segment.totalLanes = laneEnds.length;
    group = [];
    laneEnds = [];
  }

  for (const segment of segments) {
    if (segment.from >= groupEnd) finishGroup();
    const available = laneEnds.findIndex((end) => end <= segment.from);
    segment.lane = available < 0 ? laneEnds.length : available;
    laneEnds[segment.lane] = segment.to;
    group.push(segment);
    groupEnd = Math.max(groupEnd, segment.to);
  }

  finishGroup();
}

function makeEvent(segment, position) {
  const { event, from, to, lane, totalLanes } = segment;
  const tile = createNode("article", "calendar-event");
  tile.setAttribute("aria-label", event.title + ", " + eventTime(event));
  tile.style.setProperty("--event-top", position(from) + "%");
  tile.style.setProperty("--event-height", (position(to) - position(from)) + "%");
  tile.style.setProperty("--event-left", (lane * 100 / totalLanes) + "%");
  tile.style.setProperty("--event-width", (100 / totalLanes) + "%");
  const hours = createNode("span", "event-hours");
  hours.append(createNode("span", "event-hours-text", timeRange(event.start, event.end)));
  tile.append(
    createNode("span", "event-name", event.title),
    hours
  );
  return tile;
}

function renderWeek(weekStart, events) {
  const weekEnd = addDays(weekStart, 6);
  setText("week-number", "KW " + isoWeekNumber(weekStart));
  setText("week-range", rangeFormat.formatRange(weekStart, weekEnd));
  const days = Array.from({ length: 7 }, (_, index) => addDays(weekStart, index));
  const segmentsByDay = days.map((date) => segmentsForDay(events, date));
  const segments = segmentsByDay.flat();
  const firstHour = Math.floor(Math.min(8 * 60, ...segments.map((segment) => segment.from)) / 60);
  const lastHour = Math.ceil(Math.max(16 * 60, ...segments.map((segment) => segment.to)) / 60);
  const position = (minutes) => (minutes - firstHour * 60) / ((lastHour - firstHour) * 60) * 100;

  const axis = createNode("div", "calendar-axis");
  axis.setAttribute("aria-hidden", "true");
  axis.append(createNode("div", "day-header"));
  const timeLabels = createNode("div", "time-axis");
  axis.append(timeLabels);
  const lines = createNode("div", "hour-lines");
  lines.setAttribute("aria-hidden", "true");

  for (let hour = firstHour; hour <= lastHour; hour += 1) {
    const top = position(hour * 60) + "%";
    const label = createNode("span", "hour-label", String(hour).padStart(2, "0") + ":00");
    label.style.top = top;
    timeLabels.append(label);
    if (hour !== firstHour && hour !== lastHour) {
      const line = createNode("div", "hour-line");
      line.style.top = top;
      lines.append(line);
    }
  }

  const tiles = [];
  const columns = days.map((day, index) => {
    const column = createNode("section", "calendar-day");
    column.setAttribute("aria-label", dateFormat.format(day));

    const heading = createNode("div", "day-header");
    heading.setAttribute("aria-hidden", "true");
    heading.append(
      createNode("span", "day-long", weekdayFormat.format(day)),
      createNode("span", "day-short", compactWeekdays[day.getDay()]),
      createNode("span", "day-number", day.getDate())
    );

    const body = createNode("div", "day-body");
    const daySegments = segmentsByDay[index];
    placeInLanes(daySegments);
    for (const segment of daySegments) {
      const tile = makeEvent(segment, position);
      tiles.push({ event: segment.event, tile });
      body.append(tile);
    }

    column.append(heading, body);
    return column;
  });

  element("calendar").replaceChildren(axis, ...columns, lines);
  return tiles;
}

function updateEventStates(tiles, now) {
  for (const { event, tile } of tiles) {
    const active = isActive(event, now);
    tile.classList.toggle("is-past", event.end <= now);
    if (active === tile.classList.contains("is-current")) continue;
    tile.classList.toggle("is-current", active);
    if (active) tile.setAttribute("aria-current", "true");
    else tile.removeAttribute("aria-current");
  }
}

function nextUpdateTime(events, now) {
  let nextUpdate = +addDays(startOfWeek(now), 7);
  for (const event of events) {
    for (const boundary of [event.start, event.end, startOfDay(event.start), startOfDay(event.end)]) {
      if (now < boundary && boundary < nextUpdate) nextUpdate = +boundary;
    }
  }
  return nextUpdate;
}

async function start() {
  let schedule = parseSchedule(await loadSchedule());
  document.title = schedule.room.name + " · Raumbelegung";
  const refreshPublication = schedule.published;

  let selectedWeek;
  let liveWeek;
  let displayedWeek;
  let renderedSchedule;
  let events = [];
  let calendarEvents = [];
  let tiles = [];
  let timer;
  function render() {
    const now = schedule.demoTime ?? new Date();
    const currentWeek = startOfWeek(now);
    const weekStart = schedule.eventsForWeek ? selectedWeek ?? currentWeek : currentWeek;
    const sourceChanged = schedule !== renderedSchedule;
    const weekChanged = +weekStart !== displayedWeek;

    const liveEvents = sourceChanged || +currentWeek !== liveWeek
      ? schedule.eventsForWeek?.(currentWeek) ?? schedule.events
      : events;
    if (sourceChanged || weekChanged) {
      const newEvents = +weekStart === +currentWeek
        ? liveEvents
        : schedule.eventsForWeek(weekStart);
      if (weekChanged || JSON.stringify(newEvents) !== JSON.stringify(calendarEvents)) {
        tiles = renderWeek(weekStart, newEvents);
      }
      calendarEvents = newEvents;
    }
    events = liveEvents;
    liveWeek = +currentWeek;
    displayedWeek = +weekStart;
    renderedSchedule = schedule;
    renderStatus(events, now);
    updateEventStates(tiles, now);
    window.clearTimeout(timer);
    if (!schedule.demoTime) {
      timer = window.setTimeout(render, Math.max(0, nextUpdateTime(events, now) - Date.now()));
    }
  }

  function changeWeek(direction) {
    const previous = selectedWeek;
    const current = startOfWeek(new Date());
    const target = addDays(selectedWeek ?? current, direction * 7);
    selectedWeek = +target === +current ? undefined : target;
    try {
      render();
    } catch (error) {
      selectedWeek = previous;
      setText("calendar-note", error.message);
      element("calendar-note").hidden = false;
    }
  }

  const previousWeek = element("previous-week");
  const nextWeek = element("next-week");
  previousWeek.addEventListener("click", () => changeWeek(-1));
  nextWeek.addEventListener("click", () => changeWeek(1));

  function applySchedule(replacement) {
    const previous = schedule;
    schedule = replacement;
    try {
      render();
    } catch (error) {
      schedule = previous;
      render();
      throw error;
    }
    document.title = schedule.room.name + " · Raumbelegung";
    updateNavigation();
  }

  function updateNavigation() {
    const connected = Boolean(schedule.eventsForWeek);
    const setupLink = element("setup-published-calendar");
    const showSetupLink = !connected && refreshPublication && Boolean(schedule.setupUrl);
    if (showSetupLink) setupLink.href = schedule.setupUrl;
    setupLink.hidden = !showSetupLink;
    element("open-calendar").hidden = connected || showSetupLink;
    previousWeek.hidden = !connected;
    nextWeek.hidden = !connected;
    element("week-toolbar").classList.toggle("is-connected", connected);
  }

  setupCalendarSettings(applySchedule);
  updateNavigation();
  render();
  element("status-grid").hidden = false;
  element("week").hidden = false;
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) render();
  });
  if (refreshPublication) {
    async function refreshPublishedSchedule() {
      try {
        applySchedule(parseSchedule(await loadSchedule()));
        setText("calendar-note", "");
        element("calendar-note").hidden = true;
      } catch {
        setText("calendar-note", "Kalender konnte nicht aktualisiert werden. Letzter geladener Stand.");
        element("calendar-note").hidden = false;
      } finally {
        window.setTimeout(refreshPublishedSchedule, 15 * 60_000);
      }
    }
    window.setTimeout(refreshPublishedSchedule, 15 * 60_000);
  }
}

function setupCalendarSettings(setSchedule) {
  const dialog = element("calendar-settings");
  const linkForm = element("calendar-link-form");
  const input = element("calendar-url");
  const submitButton = element("connect-calendar");
  let feedUrl = null;
  let feedVersion = 0;
  let refreshTimer;

  function showCalendarNote(message) {
    setText("calendar-note", message);
    element("calendar-note").hidden = !message;
  }

  function scheduleRefresh() {
    window.clearTimeout(refreshTimer);
    if (feedUrl) refreshTimer = window.setTimeout(refreshFeed, 15 * 60_000);
  }

  async function refreshFeed() {
    const version = feedVersion;
    try {
      const content = await fetchCalendar(feedUrl);
      if (version !== feedVersion) return;
      setSchedule(parseCalendar(content));
      showCalendarNote("");
    } catch {
      if (version === feedVersion) {
        showCalendarNote("Kalender konnte nicht aktualisiert werden. Letzter geladener Stand.");
      }
    } finally {
      if (version === feedVersion) scheduleRefresh();
    }
  }

  element("open-calendar").addEventListener("click", () => {
    input.setCustomValidity("");
    dialog.showModal();
  });
  input.addEventListener("input", () => input.setCustomValidity(""));
  submitButton.addEventListener("click", () => input.setCustomValidity(""));
  linkForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submitButton.disabled) return;
    submitButton.disabled = true;
    try {
      const url = calendarLink(input.value);
      setSchedule(parseCalendar(await fetchCalendar(url)));
      feedUrl = url;
      feedVersion += 1;
      scheduleRefresh();
      linkForm.reset();
      showCalendarNote("");
      dialog.close();
    } catch (error) {
      input.setCustomValidity(error.message);
      if (dialog.open) input.reportValidity();
    } finally {
      submitButton.disabled = false;
    }
  });
}

start().catch((error) => {
  console.error(error);
  setText("load-error", "Die Raumbelegung konnte nicht geladen werden. Bitte prüfe die Datei belegung.json.");
  element("load-error").hidden = false;
});
