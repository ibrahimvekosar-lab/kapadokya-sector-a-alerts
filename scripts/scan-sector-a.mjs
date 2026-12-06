// scripts/scan-sector-a.mjs
// Node 22+, no external dependencies.

const SOURCE_URL = process.env.SOURCE_URL || 'https://shmkapadokya.kapadokya.edu.tr/';
const NOTIFICATION_WORKER_URL = process.env.NOTIFICATION_WORKER_URL || '';
const WORKER_SHARED_SECRET = process.env.WORKER_SHARED_SECRET || '';
const SCAN_TIMEZONE = process.env.SCAN_TIMEZONE || 'Europe/Istanbul';
const SCAN_START_HOUR = Number(process.env.SCAN_START_HOUR || 4);
const SCAN_END_HOUR = Number(process.env.SCAN_END_HOUR || 17);
const DRY_RUN = String(process.env.DRY_RUN || 'false').toLowerCase() === 'true';

const FLAG = {
  'green-flag.png': 'green',
  'yellow-flag.png': 'yellow',
  'red-flag.png': 'red'
};

function log(message, extra = {}) {
  console.log(JSON.stringify({ message, ...extra }));
}

function stripTags(html = '') {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function getTimeZoneParts(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(date);
  const out = {};
  for (const p of parts) if (p.type !== 'literal') out[p.type] = p.value;
  return out;
}

function localDay(date, timeZone) {
  const p = getTimeZoneParts(date, timeZone);
  return `${p.year}-${p.month}-${p.day}`;
}

function insideScanWindow(date, timeZone) {
  const p = getTimeZoneParts(date, timeZone);
  const minutes = Number(p.hour) * 60 + Number(p.minute);
  const start = SCAN_START_HOUR * 60;
  const end = SCAN_END_HOUR * 60;
  return minutes >= start && minutes <= end; // 04:00–17:00 dahil
}

function parseDateOnly(raw) {
  // Kaynak formatı: gg.aa.yyyy
  const m = String(raw || '').match(/(\d{2})\.(\d{2})\.(\d{4})/);
  if (!m) return null;
  const [, dd, mm, yyyy] = m;
  const day = Number(dd);
  const month = Number(mm);
  const year = Number(yyyy);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${yyyy}-${mm}-${dd}`; // ISO day
}

function parseUtcRange(raw) {
  // Kaynak formatı: gg.aa.yyyy - SS:dd - SS:dd ; UTC/Zulu
  const m = String(raw || '').match(
    /(\d{2})\.(\d{2})\.(\d{4})\s*-\s*(\d{2}):(\d{2})\s*-\s*(\d{2}):(\d{2})/
  );
  if (!m) return null;
  const [, dd, mm, yyyy, sh, sm, eh, em] = m;
  const start = Date.UTC(Number(yyyy), Number(mm) - 1, Number(dd), Number(sh), Number(sm));
  let end = Date.UTC(Number(yyyy), Number(mm) - 1, Number(dd), Number(eh), Number(em));
  if (end < start) end += 24 * 60 * 60 * 1000; // gece yarısı aralığı
  return { start: new Date(start).toISOString(), end: new Date(end).toISOString(), date: `${yyyy}-${mm}-${dd}` };
}

function parseUtcUpdate(raw) {
  // Kaynak formatı: gg.aa.yyyy - SS:dd ; UTC/Zulu
  const m = String(raw || '').match(/(\d{2})\.(\d{2})\.(\d{4})\s*-\s*(\d{2}):(\d{2})/);
  if (!m) return null;
  const [, dd, mm, yyyy, hh, min] = m;
  return new Date(Date.UTC(Number(yyyy), Number(mm) - 1, Number(dd), Number(hh), Number(min))).toISOString();
}

function extractSectorA(html) {
  const blocks = html.match(/<div\b[^>]*class=["'][^"']*\bsector-div\b[^"']*["'][^>]*>[\s\S]*?(?=<div\b[^>]*class=["'][^"']*\bsector-div\b|$)/gi) || [];
  const block = blocks.find((b) => /<h3[^>]*>\s*SEKT[ÖO]R\s+A\b/i.test(stripTags(b)) || /SEKT[ÖO]R\s+A\b/i.test(stripTags(b)));
  if (!block) return null;

  const heading = stripTags(block.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i)?.[1] || '');
  const flagSrc = block.match(/<img\b[^>]*src=["']([^"']+)["'][^>]*>/i)?.[1] || '';
  const flagFile = flagSrc.split('/').pop()?.toLowerCase() || '';
  const flag = FLAG[flagFile] || 'unknown';

  const h4s = [...block.matchAll(/<h4[^>]*>([\s\S]*?)<\/h4>/gi)].map((m) => stripTags(m[1]));
  // Kaynak: GÜNCELLEME..., gg.aa.yyyy - SS:dd, GEÇERLİ..., gg.aa.yyyy - SS:dd - SS:dd
  const updateRaw = h4s.find((t) => /^\d{2}\.\d{2}\.\d{4}\s*-\s*\d{2}:\d{2}$/.test(t)) || '';
  const validRaw = h4s.find((t) => /^\d{2}\.\d{2}\.\d{4}\s*-\s*\d{2}:\d{2}\s*-\s*\d{2}:\d{2}$/.test(t)) || '';

  const sectorTexts = [...block.matchAll(/<p\b[^>]*class=["'][^"']*\bsector-text\b[^"']*["'][^>]*>([\s\S]*?)<\/p>/gi)]
    .map((m) => stripTags(m[1]))
    .filter(Boolean);

  return {
    sector: 'A',
    title: heading || null,
    flag,
    flagFile,
    flagSrc,
    updateRaw,
    validRaw,
    update: parseUtcUpdate(updateRaw),
    validRange: parseUtcRange(validRaw),
    validDate: parseDateOnly(validRaw),
    sectorTexts,
    sourceText: stripTags(block).slice(0, 2000)
  };
}

async function main() {
  const scanAt = new Date();
  log('scan-start', { sourceURL: SOURCE_URL, scanAt: scanAt.toISOString(), timezone: SCAN_TIMEZONE, dryRun: DRY_RUN });

  if (!insideScanWindow(scanAt, SCAN_TIMEZONE)) {
    log('scan-skipped-outside-window', {
      local: getTimeZoneParts(scanAt, SCAN_TIMEZONE),
      startHour: SCAN_START_HOUR,
      endHour: SCAN_END_HOUR
    });
    return;
  }

  let html;
  try {
    const response = await fetch(SOURCE_URL, {
      headers: { accept: 'text/html', 'user-agent': 'kapadokya-sector-a-alerts/1.0' },
      signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    html = await response.text();
  } catch (error) {
    log('unknown-source-error', { error: String(error?.message || error), notify: false });
    return; // unknown → mesaj yok, önceki state Worker'da korunur
  }

  const sectorA = extractSectorA(html);
  const known =
    sectorA &&
    sectorA.flag !== 'unknown' &&
    sectorA.update &&
    sectorA.validRange?.start &&
    sectorA.validRange?.end &&
    sectorA.validDate;

  if (!known) {
    log('unknown-parse', { sectorA, notify: false });
    return; // unknown → mesaj yok, önceki state korunur
  }

  const localNowDay = localDay(scanAt, SCAN_TIMEZONE);
  const snapshot = {
    sectorA,
    sourceURL: SOURCE_URL,
    scanAt: scanAt.toISOString(),
    scanTimezone: SCAN_TIMEZONE,
    localDay: localNowDay,
    validDateTodayOrTomorrow: sectorA.validDate === localNowDay || true, // Worker karşılaştırır; bilgi amaçlı
    dryRun: DRY_RUN
  };

  log('sector-a-known', snapshot);

  if (!NOTIFICATION_WORKER_URL || !WORKER_SHARED_SECRET) {
    log('worker-not-configured', { notify: false, hasURL: Boolean(NOTIFICATION_WORKER_URL), hasSecret: Boolean(WORKER_SHARED_SECRET) });
    return;
  }

  if (DRY_RUN) {
    log('dry-run-no-notification', { snapshot });
    return; // Worker'a da gönderme; notificationSent yazma
  }

  try {
    const response = await fetch(NOTIFICATION_WORKER_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${WORKER_SHARED_SECRET}`,
        'x-worker-secret': WORKER_SHARED_SECRET
      },
      body: JSON.stringify(snapshot),
      signal: AbortSignal.timeout(15000)
    });
    const text = await response.text();
    if (!response.ok) {
      log('worker-error', { status: response.status, text });
      process.exitCode = 1; // workflow başarısız; notificationSent Worker'da başarısızsa kaydetmez
      return;
    }
    log('worker-ok', { status: response.status, text });
  } catch (error) {
    log('worker-network-error', { error: String(error?.message || error) });
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
