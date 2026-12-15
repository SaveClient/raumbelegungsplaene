"use strict";

const calendarSizeLimit = 2 * 1024 * 1024;

function calendarLink(input) {
  let url;
  try {
    url = new URL(input.trim().replace(/^webcal:\/\//i, "https://"));
  } catch {
    throw new Error("Bitte gib den vollständigen iCal-Link ein.");
  }
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new Error("Bitte verwende einen HTTPS- oder webcal-Link ohne Benutzername und Passwort.");
  }
  return url.href;
}

async function fetchCalendar(url) {
  const parsed = new URL(url);
  const mosesKey = parsed.origin === "https://stundenplan.fh-erfurt.de"
    && !parsed.search
    && /^\/moses\/cal\/export\/([A-Za-z0-9_-]{1,128})\/?$/.exec(parsed.pathname)?.[1];
  const useRelay = mosesKey
    && window.location.protocol === "http:"
    && ["127.0.0.1", "localhost"].includes(window.location.hostname);
  let response;
  try {
    response = await fetch(useRelay ? "./api/moses-calendar" : url, {
      ...(useRelay ? { method: "POST", body: mosesKey } : {}),
      credentials: "omit",
      referrerPolicy: "no-referrer",
      cache: "no-store",
      signal: AbortSignal.timeout(12_000),
    });
  } catch {
    throw new Error(useRelay
      ? "Der lokale Kalenderdienst ist nicht erreichbar."
      : "Der Kalenderlink ist im Browser nicht erreichbar. Du kannst stattdessen eine .ics-Datei öffnen.");
  }
  if (!response.ok) {
    if (useRelay && response.status === 501) {
      throw new Error("Für Moses-Links bitte die Demo mit dem lokalen Kalenderdienst öffnen (Port 8043).");
    }
    if (useRelay && [404, 410].includes(response.status)) {
      throw new Error("Moses findet diesen Kalenderlink nicht (HTTP " + response.status + "). Bitte kopiere einen aktuellen Freigabelink aus Moses.");
    }
    if (useRelay && [401, 403].includes(response.status)) {
      throw new Error("Moses gibt den Kalender ohne Anmeldung nicht frei. Verwende einen Freigabelink oder öffne eine exportierte .ics-Datei.");
    }
    if (useRelay && response.status === 422) {
      throw new Error("Moses hat keine iCal-Datei geliefert. Prüfe, ob der Link direkt auf einen Kalenderexport verweist.");
    }
    if (response.status === 413) {
      throw new Error("Der Kalender ist größer als 2 MB. Verwende einen Export für einen einzelnen Raum.");
    }
    throw new Error("Der Kalender konnte nicht geladen werden (HTTP " + response.status + ").");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let length = 0;
  let content = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return content + decoder.decode();
      length += value.byteLength;
      if (length > calendarSizeLimit) {
        await reader.cancel();
        throw new Error("Der Kalender ist größer als 2 MB. Verwende einen Export für einen einzelnen Raum.");
      }
      content += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

function berlinTimezone() {
  const component = new ICAL.Component(ICAL.parse([
    "BEGIN:VTIMEZONE", "TZID:Europe/Berlin",
    "BEGIN:DAYLIGHT", "DTSTART:19960331T020000", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0200",
    "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU", "END:DAYLIGHT",
    "BEGIN:STANDARD", "DTSTART:19961027T030000", "TZOFFSETFROM:+0200", "TZOFFSETTO:+0100",
    "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU", "END:STANDARD",
    "END:VTIMEZONE",
  ].join("\r\n")));
  return new ICAL.Timezone({ component, tzid: "Europe/Berlin" });
}

function parseCalendar(content) {
  let calendar;
  try {
    calendar = new ICAL.Component(ICAL.parse(content.trim()));
    if (calendar.name !== "vcalendar") throw new Error();
  } catch {
    throw new Error("Die Daten sind kein gültiger iCal-Kalender. Verwende einen iCal-Link oder eine .ics-Datei.");
  }

  const components = calendar.getAllSubcomponents("vevent");
  if (!ICAL.TimezoneService.has("Europe/Berlin")) ICAL.TimezoneService.register(berlinTimezone());
  const exceptions = new Map();
  for (const component of components) {
    for (const property of component.getAllProperties()) {
      const zone = property.getParameter("tzid");
      if (zone && !calendar.getTimeZoneByID(zone) && !ICAL.TimezoneService.has(zone)) {
        throw new Error("Der Kalender enthält eine Zeitzone ohne Definition: " + zone);
      }
    }
    if (component.hasProperty("recurrence-id")) {
      const uid = component.getFirstPropertyValue("uid");
      if (!exceptions.has(uid)) exceptions.set(uid, []);
      exceptions.get(uid).push(component);
    }
  }

  const items = components.map((component) => new ICAL.Event(component, {
    exceptions: component.hasProperty("recurrence-id")
      ? []
      : exceptions.get(component.getFirstPropertyValue("uid")) ?? [],
  }));
  const name = calendar.getFirstPropertyValue("x-wr-calname") || "iCal-Kalender";

  return {
    room: { name },
    demoTime: null,
    eventsForWeek(weekStart) {
      const through = addDays(weekStart, 35);
      const events = new Map();
      let iterationCount = 0;

      function add(item, startDate, endDate, fallbackTitle) {
        const status = item.component.getFirstPropertyValue("status");
        const transparency = item.component.getFirstPropertyValue("transp");
        if (status === "CANCELLED" || transparency === "TRANSPARENT" || !startDate || !endDate) return;
        const start = startDate.toJSDate();
        const end = endDate.toJSDate();
        if (start < end && end > weekStart && start < through) {
          const title = item.summary || fallbackTitle || "Reserviert";
          const key = JSON.stringify([item.uid || title, +start, +end]);
          if (!events.has(key)) events.set(key, { title, start, end });
        }
      }

      for (const item of items.filter((item) => !item.isRecurrenceException())) {
        if (item.component.getFirstPropertyValue("status") === "CANCELLED" || !item.startDate) continue;
        if (!item.isRecurring()) {
          add(item, item.startDate, item.endDate);
          continue;
        }

        const iterator = item.iterator();
        for (let occurrence = iterator.next(); occurrence && occurrence.toJSDate() < through; occurrence = iterator.next()) {
          if (++iterationCount > 25_000) {
            throw new Error("Zu viele Serientermine. Verwende einen Kalenderexport mit kürzerem Zeitraum.");
          }
          const detail = item.getOccurrenceDetails(occurrence);
          add(detail.item, detail.startDate, detail.endDate, item.summary);
        }
      }
      for (const item of items.filter((item) => item.isRecurrenceException())) {
        if (item.startDate) add(item, item.startDate, item.endDate);
      }
      return [...events.values()].sort((first, second) => first.start - second.start);
    },
  };
}
