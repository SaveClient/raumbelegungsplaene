"use strict";

const calendarSizeLimit = 2 * 1024 * 1024;
const mosesHost = "stundenplan.fh-erfurt.de";
const mosesCalendarPath = /^\/moses\/cal\/export\/([A-Za-z0-9_-]{1,128})\/?$/;

function calendarLink(input) {
  let candidate = input.replace(/[\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/g, "").trim();
  const markdown = /^\[[^\]]*\]\(<?([^<>\s]+?)>?\)[.…]*$/.exec(candidate);
  if (markdown) candidate = markdown[1];
  candidate = candidate.replace(/^<([^<>]+)>[.…]*$/, "$1")
    .replace(/^(["'„“`])(.+?)["'“”`][.…]*$/, "$2")
    .replace(/^webcals?:(?=https:\/\/)/i, "")
    .replace(/^webcals?:\/{2}/i, "https://");

  if (/^(?:\/\/)?stundenplan\.fh-erfurt\.de\//i.test(candidate)) {
    candidate = "https://" + candidate.replace(/^\/\//, "");
  }

  let url;
  try {
    url = new URL(candidate);
  } catch {
    throw new Error("Die Eingabe konnte nicht als Kalenderadresse gelesen werden. Kopiere die Abo-Adresse aus den Kalendereinstellungen (https:// oder webcal://).");
  }
  if (url.hostname === mosesHost && !url.port && !url.search) {
    const path = url.pathname.replace(/(?:\.|%E2%80%A6)+$/gi, "");
    if (mosesCalendarPath.test(path)) {
      if (url.protocol === "http:") url.protocol = "https:";
      url.pathname = path;
    }
  }
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new Error("Bitte verwende eine HTTPS- oder webcal-Adresse ohne eingebetteten Benutzernamen oder Passwort.");
  }
  url.hash = "";
  return url.href;
}

function mosesRelayUrl() {
  const { protocol, hostname } = window.location;
  if (protocol === "http:" && ["127.0.0.1", "localhost"].includes(hostname)) {
    return "./api/moses-calendar";
  }
  const configured = document.querySelector('meta[name="moses-relay-url"]')?.content.trim();
  if (!configured) return null;

  let endpoint;
  try {
    endpoint = new URL(configured);
  } catch {
    throw new Error("Die URL des Kalenderdienstes ist ungültig.");
  }
  if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
    throw new Error("Der Kalenderdienst braucht eine HTTPS-Adresse ohne Zugangsdaten.");
  }
  return endpoint.href;
}

async function fetchCalendar(url) {
  const parsed = new URL(url);
  const mosesKey = parsed.origin === "https://" + mosesHost
    && !parsed.search
    && mosesCalendarPath.exec(parsed.pathname)?.[1];
  const relay = mosesKey ? mosesRelayUrl() : null;
  let response;
  try {
    response = await fetch(relay ?? url, {
      ...(relay ? { method: "POST", body: mosesKey, redirect: "error" } : {}),
      credentials: "omit",
      referrerPolicy: "no-referrer",
      cache: "no-store",
      signal: AbortSignal.timeout(12_000),
    });
  } catch {
    if (relay) throw new Error("Der konfigurierte Kalenderdienst ist nicht erreichbar.");
    if (mosesKey) throw new Error("Der Browser konnte Moses nicht direkt abrufen. Für diese Website ist noch kein Kalenderdienst eingerichtet.");
    throw new Error("Der Kalenderlink ist im Browser nicht erreichbar.");
  }
  if (!response.ok) {
    if (relay && response.status === 501) {
      throw new Error("Für Moses-Links bitte die Demo mit dem lokalen Kalenderdienst öffnen (Port 8043).");
    }
    if (relay && [404, 410].includes(response.status)) {
      throw new Error("Moses findet diesen Kalenderlink nicht (HTTP " + response.status + "). Bitte kopiere einen aktuellen Freigabelink aus Moses.");
    }
    if (relay && [401, 403].includes(response.status)) {
      throw new Error("Moses gibt den Kalender ohne Anmeldung nicht frei. Verwende einen Freigabelink.");
    }
    if (relay && response.status === 422) {
      throw new Error("Moses hat keine iCal-Datei geliefert. Prüfe, ob der Link direkt auf einen Kalenderexport verweist.");
    }
    if (response.status === 413) {
      throw new Error("Der Kalender ist größer als 2 MB. Verwende einen Export für einen einzelnen Raum.");
    }
    if (relay && response.status === 502) {
      throw new Error("Der Kalenderdienst konnte Moses nicht erreichen.");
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
    throw new Error("Der Link liefert keinen gültigen iCal-Kalender.");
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
