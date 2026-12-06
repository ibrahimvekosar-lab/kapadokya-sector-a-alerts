const SOURCE_URL = process.env.SOURCE_URL || 'https://shmkapadokya.kapadokya.edu.tr/';
const WORKER_URL = process.env.NOTIFICATION_WORKER_URL;
const SHARED_SECRET = process.env.WORKER_SHARED_SECRET;
const TIMEZONE = process.env.SCAN_TIMEZONE || 'Europe/Istanbul';
const START_HOUR = Number(process.env.SCAN_START_HOUR || 4);
const END_HOUR = Number(process.env.SCAN_END_HOUR || 17);
const DRY_RUN = String(process.env.DRY_RUN).toLowerCase() === 'true';

function getIstanbulNow() {
  const now = new Date();
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = Object.fromEntries(formatter.formatToParts(now).map((p) => [p.type, p.value]));
  return {
    dateStr: `${parts.day}.${parts.month}.${parts.year}`,
    isoDate: `${parts.year}-${parts.month}-${parts.day}`,
    hour: Number(parts.hour),
  };
}

function parseSectorA(html, todayStr) {
  // SEKTÖR A bloğunu yakala (SEKTÖR B'ye kadar olan kısım)
  const sectorAMatch = html.match(/SEKTÖR\s*A[\s\S]*?(?=SEKTÖR\s*B|$)/i);
  if (!sectorAMatch) {
    return { status: 'unknown', validDate: null, reason: 'sector_a_block_not_found' };
  }

  const block = sectorAMatch[0];

  // Bayrak rengini tespit et
  let color = 'unknown';
  if (/green-flag\.png/i.test(block)) color = 'green';
  else if (/yellow-flag\.png/i.test(block)) color = 'yellow';
  else if (/red-flag\.png/i.test(block)) color = 'red';

  if (color === 'unknown') {
    return { status: 'unknown', validDate: null, reason: 'flag_not_found' };
  }

  // Geçerli tarih ve saat aralığını yakala (örn: 06.12.2026 - 05:15 - 07:00)
  const validMatch = block.match(/GEÇERLİ\s*TARİH[\s\S]*?(\d{2}\.\d{2}\.\d{4})\s*-\s*(\d{2}:\d{2}\s*-\s*\d{2}:\d{2})/i);
  const validDate = validMatch ? validMatch[1] : todayStr;
  const validHours = validMatch ? validMatch[2].replace(/\s+/g, '') : 'unknown';

  // Durum etiketini belirle (today vs tomorrow)
  let status = color;
  if (color === 'red') {
    status = validDate === todayStr ? 'red-today' : 'red-tomorrow';
  }

  return { status, color, validDate, validHours };
}

async function main() {
  if (!WORKER_URL || !SHARED_SECRET) {
    console.error('Missing NOTIFICATION_WORKER_URL or WORKER_SHARED_SECRET');
    process.exit(1);
  }

  const { dateStr, isoDate, hour } = getIstanbulNow();
  console.log(`Istanbul time: ${dateStr} (Hour: ${hour}), DRY_RUN=${DRY_RUN}`);

  // 04:00 - 17:00 dışı tarama kontrolü (manuel dryRun hariç skip)
  if (!DRY_RUN && (hour < START_HOUR || hour >= END_HOUR)) {
    console.log(`Outside scan window (${START_HOUR}:00 - ${END_HOUR}:00). Skipping.`);
    return;
  }

  // Kaynak sayfayı çek
  const res = await fetch(SOURCE_URL, {
    headers: { 'User-Agent': 'Kapadokya-SectorA-Scanner/1.0' },
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch source page: HTTP ${res.status}`);
  }
  const html = await res.text();

  const parsed = parseSectorA(html, dateStr);
  console.log('Parsed Sector A:', parsed);

  const notificationKey = `${parsed.validDate || isoDate}:${parsed.validHours || 'na'}:${parsed.status}`;

  // Worker /notify endpoint'ine gönder
  const workerRes = await fetch(WORKER_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${SHARED_SECRET}`,
    },
    body: JSON.stringify({
      status: parsed.status,
      notificationKey,
      dryRun: DRY_RUN,
      validDate: parsed.validDate,
      validHours: parsed.validHours,
    }),
  });

  const workerText = await workerRes.text();
  console.log(`Worker response (${workerRes.status}):`, workerText);

  if (!workerRes.ok) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
