import { formatHospitalDateTime } from './timeUtil.ts';
import { sendWhatsAppTextMessage, getWhatsAppIntegrationStatus } from './whatsappService.ts';
import { parseTimeLabelSortKey } from './scheduleUtil.ts';
import type { store as storeType } from './store.ts';
import type { CallLanguage, CareDeskState } from '../src/types/caredesk.ts';

export const STANDARD_CONSULTATION_MINUTES = 40;
export const DEFAULT_SHORT_DELAY_MINUTES = 10;

type StoreInstance = typeof storeType;

/**
 * Shift a human-readable slot label such as "Today · 10:00 AM" or "Tomorrow · 10:40 AM"
 * forward by `delayMins` minutes so bookings reflect live doctor queue lag honestly.
 */
export function shiftSlotTimeLabel(timeLabel: string, delayMins: number): string {
  const safeDelay = Math.max(0, Math.round(delayMins));
  if (safeDelay <= 0) return timeLabel;

  const clean = timeLabel.replace(/\s*\(est\.\s*\+\d+m delay\)/gi, '').trim();
  const match = clean.match(/^(.+?·\s*)?(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!match) {
    return `${clean} (est. +${safeDelay}m delay)`;
  }

  const prefix = match[1] ?? '';
  let hour24 = Number(match[2]) % 12;
  const minute = Number(match[3]);
  const ampm = match[4].toUpperCase();
  if (ampm === 'PM') hour24 += 12;

  const totalMins = hour24 * 60 + minute + safeDelay;
  const wrapped = ((totalMins % (24 * 60)) + 24 * 60) % (24 * 60);
  const newHour24 = Math.floor(wrapped / 60);
  const newMin = wrapped % 60;
  const newAmPm = newHour24 >= 12 ? 'PM' : 'AM';
  const newHour12 = newHour24 % 12 === 0 ? 12 : newHour24 % 12;
  const formattedTime = `${String(newHour12).padStart(2, '0')}:${String(newMin).padStart(2, '0')} ${newAmPm}`;

  return `${prefix}${formattedTime} (est. +${safeDelay}m delay)`;
}

export function getDoctorSlotDuration(doctorName: string | undefined, state: CareDeskState): number {
  if (!doctorName || !Array.isArray(state.doctors)) return STANDARD_CONSULTATION_MINUTES;
  const doc = state.doctors.find((d) => d.name.toLowerCase() === doctorName.toLowerCase());
  if (!doc || !doc.slotMinutes || doc.slotMinutes <= 0) return STANDARD_CONSULTATION_MINUTES;
  return doc.slotMinutes;
}

/**
 * Compute live doctor delay in minutes from:
 * 1) Explicit staff delay control (`state.doctorDelays[doctorName]`)
 * 2) Automatic wall-clock overrun if any `Checked In` patient for that doctor
 *    has exceeded the doctor's consultation window (default 40 mins) without `Follow-Up` checkout.
 */
export function getDoctorEffectiveDelay(
  doctorName: string | undefined,
  state: CareDeskState
): { totalDelayMins: number; manualDelayMins: number; autoOverrunMins: number } {
  if (!doctorName) {
    return { totalDelayMins: 0, manualDelayMins: 0, autoOverrunMins: 0 };
  }

  const manualDelayMins = Math.max(0, Math.round(state.doctorDelays?.[doctorName] ?? 0));

  let autoOverrunMins = 0;
  const now = Date.now();
  const slotMins = getDoctorSlotDuration(doctorName, state);
  const windowMs = slotMins * 60_000;

  for (const p of state.patients) {
    if (p.journeyOutcomeBadge !== 'Checked In' || !p.checkedInAtMs) continue;
    const doc = p.assignedDoctor || p.activeWhatsappCard?.doctor;
    if (doc !== doctorName) continue;
    const overrun = Math.floor((now - p.checkedInAtMs - windowMs) / 60_000);
    if (overrun > autoOverrunMins) {
      autoOverrunMins = overrun;
    }
  }

  return {
    totalDelayMins: Math.max(manualDelayMins, autoOverrunMins),
    manualDelayMins,
    autoOverrunMins,
  };
}

export function buildShortDelayMessage(
  lang: CallLanguage,
  firstName: string,
  doctorName: string,
  delayMins: number,
  shiftedTime: string,
  hospitalName: string,
  knScript = false
): { orig: string; eng: string } {
  const safeDelay = Math.max(5, Math.min(25, Math.round(delayMins)));
  const eng = `Hi ${firstName}, just a quick heads-up from ${hospitalName}: ${doctorName}'s current visit is taking a few extra minutes, so there will be a small ~${safeDelay}-min delay (nothing major). Your turn stays right in order (${shiftedTime}) — please wait comfortably near the OPD lounge.`;

  if (lang === 'Kannada') {
    return knScript
      ? {
          orig: `ನಮಸ್ಕಾರ ${firstName}, ${hospitalName} ನಿಂದ ಒಂದು ಸಣ್ಣ ಮಾಹಿತಿ: ${doctorName} ಅವರ ಪ್ರಸ್ತುತ ತಪಾಸಣೆಗೆ ಕೆಲವು ನಿಮಿಷ ಹೆಚ್ಚಾಗಿರುವುದರಿಂದ ಸುಮಾರು ${safeDelay} ನಿಮಿಷಗಳ ಸಣ್ಣ ವಿಳಂಬವಾಗಲಿದೆ (ದೊಡ್ಡ ವಿಳಂಬವಲ್ಲ). ನಿಮ್ಮ ಸರತಿ ಸುರಕ್ಷಿತವಾಗಿದೆ (${shiftedTime}) — ದಯವಿಟ್ಟು OPD ಬಳಿ ಆರಾಮವಾಗಿ ಕಾಯಿರಿ.`,
          eng,
        }
      : {
          orig: `Namaskara ${firstName}, ${doctorName} avara current consultation kelavu nimisha extra aguttide — sumaru ${safeDelay} mins sanna delay ashte (dodda delay alla). Nimma turn safe agide (${shiftedTime}), dayavittu OPD lounge nalli aaramavagi wait madi.`,
          eng,
        };
  }
  if (lang === 'Hindi') {
    return {
      orig: `नमस्ते ${firstName} जी, ${hospitalName} से एक छोटा अपडेट: ${doctorName} की मौजूदा जांच में कुछ अतिरिक्त मिनट लग रहे हैं, इसलिए लगभग ${safeDelay} मिनट की हल्की देरी होगी (बड़ी देरी नहीं है)। आपका नंबर सुरक्षित है (${shiftedTime}) — कृपया आराम से बाहर प्रतीक्षा करें।`,
      eng,
    };
  }
  if (lang === 'Hinglish') {
    return {
      orig: `Hi ${firstName} ji, ek chhota update hai: ${doctorName} ke current patient mein bas kuch extra minutes lag rahe hain, toh sirf ~${safeDelay} min ka chhota delay hoga (zyada nahi). Aapka number bilkul safe hai (${shiftedTime}) — please aaram se bahar wait karein.`,
      eng,
    };
  }
  return { orig: eng, eng };
}

export async function dispatchShortDelayToPatient(
  store: StoreInstance,
  patientId: string,
  doctorName: string,
  delayMins = DEFAULT_SHORT_DELAY_MINUTES,
  source: 'staff' | 'auto_overrun' = 'staff'
): Promise<{ ok: boolean; patientName: string; shiftedTime: string; deliveryStatus: 'sent' | 'not_configured' | 'failed' }> {
  const state = store.getState();
  const patient = state.patients.find((p) => p.id === patientId);
  if (!patient) {
    throw new Error('Patient record not found');
  }

  const nowTime = formatHospitalDateTime(new Date());
  const linkedCall = state.calls.find((c) => c.patientId === patient.id);
  const lang: CallLanguage =
    linkedCall?.language ??
    (patient.languageBadge === 'Kannada' || patient.languageBadge === 'Hindi' || patient.languageBadge === 'Hinglish'
      ? (patient.languageBadge as CallLanguage)
      : 'English');
  const knScript =
    linkedCall?.transcript.some((m) => /[\u0C80-\u0CFF]/.test(m.textOriginal)) ?? false;

  const baseTime = patient.activeWhatsappCard?.dateTime || linkedCall?.whatsappCard?.dateTime || 'your scheduled OPD slot';
  const cleanBase = baseTime.replace(/\s*\(est\.\s*\+\d+m delay\)/gi, '').trim();
  const shiftedTime = shiftSlotTimeLabel(cleanBase, delayMins);
  const firstName = patient.name.split(' ')[0] || 'Patient';
  const notice = buildShortDelayMessage(
    lang,
    firstName,
    doctorName,
    delayMins,
    shiftedTime,
    state.settings.hospitalName,
    knScript
  );

  let deliveryStatus: 'sent' | 'not_configured' | 'failed' = 'not_configured';
  let metaMessageId: string | undefined;
  const waConfigured = getWhatsAppIntegrationStatus().configured;
  const rawPhone = store.getRuntimePhone(patient.id);
  if (waConfigured && rawPhone) {
    const sendRes = await sendWhatsAppTextMessage(rawPhone, notice.orig);
    deliveryStatus = sendRes.sent ? 'sent' : 'failed';
    metaMessageId = sendRes.metaMessageId;
  }

  if (!Array.isArray(state.whatsappMessages)) {
    state.whatsappMessages = [];
  }
  state.whatsappMessages.unshift({
    id: `wa-sdelay-${Date.now()}-${Math.floor(Math.random() * 100)}`,
    callId: linkedCall?.id ?? `pat-${patient.id}`,
    patientId: patient.id,
    patientName: patient.name,
    fromPhoneMasked: patient.phoneMasked,
    direction: 'outbound',
    text: notice.orig,
    timestamp: nowTime,
    deliveryStatus,
    ...(metaMessageId ? { metaMessageId } : {}),
    source: 'console_dispatch',
  });

  if (patient.activeWhatsappCard) {
    patient.activeWhatsappCard.dateTime = shiftedTime;
    patient.activeWhatsappCard.greetingLine = `${doctorName}: brief ~${delayMins} min wait (not a major delay) — turn protected.`;
  }
  if (linkedCall) {
    if (linkedCall.whatsappCard) {
      linkedCall.whatsappCard.dateTime = shiftedTime;
      linkedCall.whatsappCard.greetingLine = `${doctorName}: brief ~${delayMins} min wait (not a major delay) — turn protected.`;
    }
    linkedCall.transcript.push({
      id: `msg-sdelay-${Date.now()}-${Math.floor(Math.random() * 100)}`,
      speaker: 'ai',
      speakerName: source === 'auto_overrun' ? 'CareDesk Auto-Queue' : 'CareDesk Queue Alert',
      timestamp: nowTime,
      textOriginal: notice.orig,
      textEnglish: notice.eng,
      channel: linkedCall.channel ?? 'voice',
    });
  }

  patient.shortDelayMins = delayMins;
  patient.shortDelayNotifiedAt = nowTime;
  patient.journeyStatusLabel = `Short Delay (~+${delayMins}m) · Turn Protected`;
  patient.steps.push({
    stepNumber: patient.steps.length + 1,
    title: `${patient.steps.length + 1}. Short Delay Notice (~+${delayMins}m)`,
    timestamp: nowTime,
    description: `${source === 'auto_overrun' ? 'Auto-detected consultation exceeding 40m window.' : 'Staff sent courteous wait update.'} Reassured patient of minor ~${delayMins}m delay (${shiftedTime}).`,
    iconType: 'reminder',
    tone: 'amber',
  });

  store.recordAudit(
    {
      actorType: source === 'auto_overrun' ? 'deterministic' : 'human_staff',
      actorLabel: source === 'auto_overrun' ? '40-Min Overrun Monitor' : 'Doctor Room Staff',
      action: 'short_delay_notified',
      target: `${doctorName} · ${patient.name}`,
      detail: `Sent reassuring ~${delayMins}m short-delay message to ${patient.name} (${shiftedTime}). Delivery: ${deliveryStatus}.`,
      tone: 'warning',
    },
    linkedCall?.id
  );

  return { ok: true, patientName: patient.name, shiftedTime, deliveryStatus };
}

/**
 * Background monitor: if any `Checked In` patient exceeds their doctor's slot duration
 * (default 40 minutes) without `Follow-Up` checkout, automatically send a calm short-delay notice
 * (~10 min) once to the next queued patient for that doctor.
 */
export async function checkAndNotifyAutoOverrunDelays(store: StoreInstance): Promise<number> {
  const state = store.getState();
  const now = Date.now();
  let notifiedCount = 0;

  const checkedInPatients = state.patients.filter(
    (p) => p.journeyOutcomeBadge === 'Checked In' && Boolean(p.checkedInAtMs)
  );

  for (const activePat of checkedInPatients) {
    const doctorName = activePat.assignedDoctor || activePat.activeWhatsappCard?.doctor;
    if (!doctorName || !activePat.checkedInAtMs) continue;
    const slotMins = getDoctorSlotDuration(doctorName, state);
    const overrunMins = Math.floor((now - activePat.checkedInAtMs - slotMins * 60_000) / 60_000);
    if (overrunMins < 1) continue;

    // Find booked waiting patients for this doctor sorted chronologically by appointment time
    const waitingPatients = state.patients
      .filter((p) => {
        if (p.id === activePat.id) return false;
        const doc = p.assignedDoctor || p.activeWhatsappCard?.doctor;
        if (doc !== doctorName) return false;
        const badge = (p.journeyOutcomeBadge || '').toLowerCase();
        if (badge === 'checked in' || badge === 'follow-up sent' || badge === 'no-show recovery') {
          return false;
        }
        const waStatus = (p.activeWhatsappCard?.status || '').toLowerCase();
        if (!waStatus.includes('booked') && !waStatus.includes('confirm') && !waStatus.includes('resched')) {
          return false;
        }
        return !p.shortDelayNotifiedAt;
      })
      .sort((a, b) => {
        const tA = parseTimeLabelSortKey(a.activeWhatsappCard?.dateTime ?? '');
        const tB = parseTimeLabelSortKey(b.activeWhatsappCard?.dateTime ?? '');
        return tA - tB;
      });

    if (waitingPatients.length === 0) continue;

    const suggestedDelay = Math.max(10, Math.min(20, Math.ceil(overrunMins / 5) * 5));
    // Notify the next queued patient first (the one directly waiting outside)
    const nextWaiting = waitingPatients[0];
    await dispatchShortDelayToPatient(store, nextWaiting.id, doctorName, suggestedDelay, 'auto_overrun');
    notifiedCount += 1;
  }

  if (notifiedCount > 0) {
    await store.commitAsync('state_updated', state);
  }
  return notifiedCount;
}
