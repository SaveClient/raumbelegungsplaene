"use strict";

const campusTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Berlin",
  year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

const supplementarySlots = [
  { day: 0, hour: 12, titles: ["Mathematik-Tutorium", "Projektwerkstatt", "Einführung in Git", "Lernwerkstatt Programmierung"] },
  { day: 1, hour: 10, titles: ["Datenbanken-Praktikum", "Workshop Datenvisualisierung", "Softwaretest-Übung"] },
  { day: 2, hour: 14, titles: ["Projektbesprechung", "KI-Labor", "Praxisprojekt Informatik", "Übung zur Softwarearchitektur", "Open-Source-Werkstatt"] },
  { day: 3, hour: 12, titles: ["Praxisübung Anwendungssysteme", "Fachschaftssitzung", "Studienprojekt Digitalisierung"] },
  { day: 4, hour: 8, titles: ["Prüfungsvorbereitung", "Statistik-Tutorium", "Workshop Webentwicklung", "Einführung in LaTeX"] },
  { day: 4, hour: 14, titles: ["Projektpräsentationen", "Usability-Labor", "Seminar IT-Sicherheit", "Werkstatt Digitale Medien", "Fachkolloquium"] },
];

function campusClock(instant) {
  // The shared grid uses wall-clock dates. Keep its axis in Erfurt time on every device.
  const parts = Object.fromEntries(campusTime.formatToParts(instant).map(({ type, value }) => [type, Number(value)]));
  return new Date(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
}

function dayNumber(date) {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;
}

function repeatLecture(date, offset) {
  const occurrence = new Date(date);
  occurrence.setDate(occurrence.getDate() + offset);
  return occurrence;
}

function wrapIndex(value, length) {
  return ((value % length) + length) % length;
}

function qrWeekEvents(template, templateWeek, week) {
  const dayOffset = dayNumber(week) - dayNumber(templateWeek);
  const weekOffset = dayOffset / 7;
  const events = template.map(({ title, start, end }) => ({
    title,
    start: repeatLecture(start, dayOffset),
    end: repeatLecture(end, dayOffset),
  }));

  for (const shift of [0, 3]) {
    const index = wrapIndex(weekOffset + shift, supplementarySlots.length);
    const { day, hour, titles } = supplementarySlots[index];
    const start = addDays(week, day);
    start.setHours(hour, 0);
    const end = new Date(start);
    end.setMinutes(end.getMinutes() + 90);
    // Keep lecture times intact if the fixture gains bookings in an optional slot.
    if (!events.some(event => event.start < end && event.end > start)) {
      const titleIndex = wrapIndex(Math.floor(weekOffset / 3) + index, titles.length);
      events.push({ title: titles[titleIndex], start, end });
    }
  }

  return events.sort((first, second) => first.start - second.start);
}

async function startQr() {
  const schedule = parseSchedule(await loadSchedule());
  const templateWeek = startOfWeek(schedule.demoTime ?? schedule.events[0]?.start ?? campusClock(new Date()));
  const templateEnd = addDays(templateWeek, 5);
  const template = schedule.events.filter(event => event.start >= templateWeek && event.start < templateEnd);
  let selectedWeek = null;

  function render(now = campusClock(new Date())) {
    const currentWeek = startOfWeek(now);
    const week = selectedWeek ?? currentWeek;
    const currentEvents = qrWeekEvents(template, templateWeek, currentWeek);
    const nextEvents = qrWeekEvents(template, templateWeek, addDays(currentWeek, 7));
    renderStatus([...currentEvents, ...nextEvents], now);
    const visibleEvents = sameDay(week, currentWeek) ? currentEvents : qrWeekEvents(template, templateWeek, week);
    updateEventStates(renderWeek(week, visibleEvents, 5, now), now);
  }

  function changeWeek(direction) {
    const now = campusClock(new Date());
    const currentWeek = startOfWeek(now);
    const target = addDays(selectedWeek ?? currentWeek, direction * 7);
    selectedWeek = sameDay(target, currentWeek) ? null : target;
    render(now);
  }

  element("previous-week").addEventListener("click", () => changeWeek(-1));
  element("next-week").addEventListener("click", () => changeWeek(1));
  render();
  element("status-grid").hidden = false;
  element("week").hidden = false;
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) render();
  });
  setInterval(() => {
    if (!document.hidden) render();
  }, 15_000);
}

startQr().catch((error) => {
  console.error(error);
  setText("load-error", "Die Raumbelegung konnte nicht geladen werden.");
  element("load-error").hidden = false;
});
