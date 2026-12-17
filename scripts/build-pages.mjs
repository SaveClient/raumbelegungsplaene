import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const root = new URL("../", import.meta.url);
const filename = (name) => new URL(name, root);
const site = (name) => filename("_site/" + name);
const assets = [
  "index.html", "qr.css", "qr.js", "qr-raumbelegung.png", "tuerschild-demo.html", "styles.css",
  "app.js", "calendar.js", "preview.js", "eink.html", "eink.css", "vendor/ical.js", "vendor/ical.LICENSE",
];
const sizeLimit = 2 * 1024 * 1024;

function addDays(date, count) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + count);
}

function publishedSchedule(content) {
  const script = new vm.Script(content.parser + "\nparseCalendar(icalSource).eventsForWeek(windowStart)");
  const today = new Date();
  const windowStart = addDays(today, -((today.getDay() + 6) % 7) - 7);
  const events = script.runInNewContext({
    ICAL: require("../vendor/ical.js"),
    icalSource: content.calendar,
    addDays,
    windowStart,
  }, { timeout: 5000 });

  return {
    raum: { name: "Raumbelegung" },
    veroeffentlicht: true,
    termine: events.map(({ title, start, end }) => ({
      titel: title,
      start: start.toISOString(),
      ende: end.toISOString(),
    })),
  };
}

async function downloadCalendar(raw) {
  const candidate = raw.trim().replace(/^webcals?:\/\//i, "https://");
  let url;
  try {
    url = new URL(candidate);
  } catch {
    throw new Error("MOSES_CALENDAR_URL muss eine vollständige Kalenderadresse sein.");
  }
  if (url.origin !== "https://stundenplan.fh-erfurt.de"
    || url.username || url.password || url.search || url.hash
    || !/^\/moses\/cal\/export\/[A-Za-z0-9_-]{1,128}\/?$/.test(url.pathname)) {
    throw new Error("MOSES_CALENDAR_URL muss ein Freigabelink des FH-Erfurt-Moses-Kalenders sein.");
  }
  const response = await fetch(url, {
    headers: { Accept: "text/calendar" },
    cache: "no-store",
    redirect: "manual",
    signal: AbortSignal.timeout(15_000),
  }).catch(() => { throw new Error("Moses war beim Abruf nicht erreichbar."); });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error("Moses hat keinen Kalender geliefert (HTTP " + response.status + ").");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let length = 0;
  let calendar = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return calendar + decoder.decode();
      length += value.byteLength;
      if (length > sizeLimit) {
        await reader.cancel();
        throw new Error("Der Kalender ist größer als 2 MB. Verwende einen Raumkalender mit begrenztem Zeitraum.");
      }
      calendar += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

async function build() {
  const link = process.env.MOSES_CALENDAR_URL;
  let output;
  if (link) {
    const calendar = await downloadCalendar(link);
    const parser = await readFile(filename("calendar.js"), "utf8");
    try {
      output = publishedSchedule({ calendar, parser });
    } catch {
      throw new Error("Moses hat keinen verarbeitbaren iCal-Kalender geliefert.");
    }
  } else {
    output = JSON.parse(await readFile(filename("belegung.json"), "utf8"));
    output.veroeffentlicht = true;
    const repository = process.env.GITHUB_REPOSITORY;
    if (/^[\w.-]+\/[\w.-]+$/.test(repository)) {
      output.kalenderEinrichten = "https://github.com/" + repository + "/settings/secrets/actions/new";
    }
  }

  await mkdir(site("vendor"), { recursive: true });
  await Promise.all(assets.map((asset) => copyFile(filename(asset), site(asset))));
  await writeFile(site("belegung.json"), JSON.stringify(output) + "\n");
  console.log(link ? "Raumtermine für GitHub Pages aufbereitet." : "Pages-Build mit Beispieldaten erstellt.");
}

build().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
