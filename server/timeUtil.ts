export const HOSPITAL_TIMEZONE = process.env.HOSPITAL_TIMEZONE || 'Asia/Kolkata';

export function formatHospitalDateTime(
  date: Date = new Date(),
  options?: { includeSeconds?: boolean }
): string {
  const tz = HOSPITAL_TIMEZONE;
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    ...(options?.includeSeconds ? { second: '2-digit' } : {}),
    hour12: true,
    timeZoneName: 'short',
  }).formatToParts(date);

  const get = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((p) => p.type === type)?.value ?? '';

  const month = get('month');
  const day = get('day');
  const hour = get('hour');
  const minute = get('minute');
  const second = get('second');
  const dayPeriod = get('dayPeriod').toUpperCase();
  const tzPart = tz === 'Asia/Kolkata' ? 'IST' : get('timeZoneName');

  const timeStr = options?.includeSeconds && second
    ? `${hour}:${minute}:${second} ${dayPeriod}`
    : `${hour}:${minute} ${dayPeriod}`;

  return `${month} ${day} · ${timeStr}${tzPart ? ` ${tzPart}` : ''}`;
}
