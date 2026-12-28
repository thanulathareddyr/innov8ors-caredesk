import { formatHospitalDateTime } from './timeUtil.ts';
import { getDoctorEffectiveDelay, shiftSlotTimeLabel } from './delayUtil.ts';
import { sendWhatsAppTextMessage, getWhatsAppIntegrationStatus } from './whatsappService.ts';
import type { DoctorSlot } from './seedData.ts';
import type { store as storeType } from './store.ts';
import type {
  CallLanguage,
  LiveCall,
  WaitlistEntry,
  WhatsAppConfirmation,
} from '../src/types/caredesk.ts';

type StoreInstance = typeof storeType;

export function findWaitlistEntryForCall(
  store: StoreInstance,
  call: LiveCall
): WaitlistEntry | undefined {
  const list = store.getState().waitlist ?? [];
  return (
    list.find((w) => w.callId === call.id) ??
    list.find((w) => w.patientId === call.patientId)
  );
}

export function enrollWaitlistCaller(
  store: StoreInstance,
  call: LiveCall,
  doctorName: string,
  department: string
): { entry: WaitlistEntry; alreadyAdded: boolean } {
  const state = store.getState();
  if (!Array.isArray(state.waitlist)) {
    state.waitlist = [];
  }
  const nowTime = formatHospitalDateTime(new Date());
  const cleanDept = department.replace(/\s*OPD$/i, '').trim() || 'General Medicine';

  const existing = state.waitlist.find(
    (w) =>
      w.patientId === call.patientId &&
      w.doctorName.toLowerCase() === doctorName.toLowerCase()
  );

  if (existing) {
    existing.callId = call.id;
    existing.language = call.language;
    existing.phoneMasked = call.phoneMasked;
    existing.requestedAt = nowTime;
    return { entry: existing, alreadyAdded: true };
  }

  const entry: WaitlistEntry = {
    id: `wl-${Date.now()}-${Math.floor(10 + Math.random() * 89)}`,
    patientId: call.patientId,
    callId: call.id,
    patientName: call.patientName,
    phoneMasked: call.phoneMasked,
    language: call.language,
    doctorName,
    department: cleanDept,
    requestedAt: nowTime,
    status: 'waiting',
  };

  state.waitlist.push(entry);

  const patient = state.patients.find((p) => p.id === call.patientId);
  if (patient) {
    const badge = (patient.journeyOutcomeBadge || '').toLowerCase();
    if (badge !== 'checked in' && !patient.activeWhatsappCard?.status.startsWith('Booked')) {
      patient.journeyOutcomeBadge = 'Waitlisted';
    }
    patient.journeyStatusLabel = `Waitlisted · ${doctorName}`;
    patient.assignedDoctor = doctorName;
    patient.department = cleanDept;
    patient.steps.push({
      stepNumber: patient.steps.length + 1,
      title: `${patient.steps.length + 1}. Priority Waitlist Joined`,
      timestamp: nowTime,
      description: `${doctorName} (${cleanDept}) is currently occupied. Added to automatic WhatsApp & in-app waitlist (first to reply YES wins).`,
      iconType: 'reminder',
      tone: 'amber',
    });
  }

  store.recordAudit(
    {
      actorType: 'hospital_tool',
      actorLabel: 'Waitlist Scheduler',
      action: 'waitlist_enrolled',
      target: `${doctorName} · ${call.phoneMasked}`,
      detail: `${call.patientName} auto-waitlisted for ${doctorName} (${cleanDept}).`,
      tone: 'warning',
    },
    call.id
  );

  return { entry, alreadyAdded: false };
}

export function removePatientFromDoctorWaitlist(
  store: StoreInstance,
  patientId: string,
  doctorName?: string
): void {
  const state = store.getState();
  if (!Array.isArray(state.waitlist)) return;
  state.waitlist = state.waitlist.filter((w) => {
    if (w.patientId !== patientId) return true;
    if (!doctorName) return false;
    return w.doctorName.toLowerCase() !== doctorName.toLowerCase();
  });
}

function buildWaitlistAlertText(
  lang: CallLanguage,
  firstName: string,
  doctorName: string,
  department: string,
  effectiveTime: string,
  token: string,
  hospitalName: string,
  knScript: boolean
): { orig: string; eng: string } {
  const eng = `Good news ${firstName}! ${doctorName} (${department} at ${hospitalName}) just became available at ${effectiveTime} (token ${token}). Reply YES now to confirm — first to confirm gets this slot!`;
  if (lang === 'Kannada') {
    return knScript
      ? {
          orig: `ಶುಭ ಸುದ್ದಿ ${firstName}! ${doctorName} (${department}) ಈಗ ${effectiveTime} ಕ್ಕೆ ಲಭ್ಯರಾಗಿದ್ದಾರೆ (ಟೋಕನ್ ${token}). ದಯವಿಟ್ಟು ತಕ್ಷಣ YES ಎಂದು ಉತ್ತರಿಸಿ — ಮೊದಲು ಖಚಿತಪಡಿಸಿದವರಿಗೆ ಸ್ಲಾಟ್ ಸಿಗುತ್ತದೆ!`,
          eng,
        }
      : {
          orig: `Good news ${firstName}! ${doctorName} (${department}) eega ${effectiveTime} ge available iddare (token ${token}). Confirm madalu YES anta reply madi — modalu confirm madidavarige slot sigutte!`,
          eng,
        };
  }
  if (lang === 'Hindi') {
    return {
      orig: `खुशखबरी ${firstName} जी! ${doctorName} (${department}) अभी ${effectiveTime} के लिए उपलब्ध हो गए हैं (टोकन ${token})। कन्फर्म करने के लिए तुरंत YES लिखकर भेजें — जो पहले कन्फर्म करेगा उसे स्लॉट मिलेगा!`,
      eng,
    };
  }
  if (lang === 'Hinglish') {
    return {
      orig: `Good news ${firstName} ji! ${doctorName} (${department}) abhi ${effectiveTime} ke liye free ho gaye hain (token ${token}). Confirm karne ke liye jaldi YES reply karein — jo pehle confirm karega usse slot milega!`,
      eng,
    };
  }
  return { orig: eng, eng };
}

export async function notifyWaitlistForReleasedSlot(
  store: StoreInstance,
  releasedSlot: DoctorSlot,
  excludePatientId?: string
): Promise<{ notifiedCount: number; notifiedNames: string[] }> {
  const state = store.getState();
  if (!Array.isArray(state.waitlist) || state.waitlist.length === 0) {
    return { notifiedCount: 0, notifiedNames: [] };
  }

  const matchingEntries = state.waitlist.filter((w) => {
    if (excludePatientId && w.patientId === excludePatientId) return false;
    if (w.doctorName) {
      return w.doctorName.toLowerCase() === releasedSlot.doctorName.toLowerCase();
    }
    return w.department.toLowerCase() === releasedSlot.department.toLowerCase();
  });

  if (matchingEntries.length === 0) {
    return { notifiedCount: 0, notifiedNames: [] };
  }

  const nowTime = formatHospitalDateTime(new Date());
  const waConfigured = getWhatsAppIntegrationStatus().configured;
  const delayMins = getDoctorEffectiveDelay(releasedSlot.doctorName, state).totalDelayMins;
  const effectiveTime =
    delayMins > 0
      ? shiftSlotTimeLabel(releasedSlot.timeLabel, delayMins)
      : releasedSlot.timeLabel;

  if (!Array.isArray(state.whatsappMessages)) {
    state.whatsappMessages = [];
  }

  const notifiedNames: string[] = [];

  for (const entry of matchingEntries) {
    const firstName = entry.patientName.split(' ')[0] || 'Patient';
    const linkedCall =
      state.calls.find((c) => c.id === entry.callId) ??
      state.calls.find((c) => c.patientId === entry.patientId);
    const knScript =
      linkedCall?.transcript.some((m) => /[\u0C80-\u0CFF]/.test(m.textOriginal)) ?? false;

    const alertText = buildWaitlistAlertText(
      linkedCall?.language ?? entry.language ?? 'English',
      firstName,
      releasedSlot.doctorName,
      releasedSlot.department,
      effectiveTime,
      releasedSlot.token,
      state.settings.hospitalName,
      knScript
    );

    entry.status = 'notified';
    entry.lastNotifiedAt = nowTime;
    entry.offeredSlotId = releasedSlot.id;
    entry.offeredTimeLabel = effectiveTime;
    entry.offeredToken = releasedSlot.token;

    // 1) Real WhatsApp delivery (when Meta Cloud API + runtime phone are available) + WhatsApp Bot Feed log
    let deliveryStatus: 'sent' | 'not_configured' | 'failed' = 'not_configured';
    let metaMessageId: string | undefined;
    const rawPhone = store.getRuntimePhone(entry.patientId);
    if (waConfigured && rawPhone) {
      const sendRes = await sendWhatsAppTextMessage(rawPhone, alertText.orig);
      deliveryStatus = sendRes.sent ? 'sent' : 'failed';
      metaMessageId = sendRes.metaMessageId;
    }

    state.whatsappMessages.unshift({
      id: `wa-wl-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      callId: linkedCall?.id ?? entry.callId,
      patientId: entry.patientId,
      patientName: entry.patientName,
      fromPhoneMasked: entry.phoneMasked,
      direction: 'outbound',
      text: alertText.orig,
      timestamp: nowTime,
      deliveryStatus,
      ...(metaMessageId ? { metaMessageId } : {}),
      source: 'console_dispatch',
    });

    // 2) In-App Mirror (Patient Portal call transcript & waitlist card)
    const offerCard: WhatsAppConfirmation = {
      id: `wa-wl-card-${Date.now()}-${Math.floor(Math.random() * 100)}`,
      patientId: entry.patientId,
      patientName: entry.patientName,
      hospitalName: state.settings.hospitalName,
      status: 'Slot Open · Reply YES',
      greetingLine: alertText.orig,
      doctor: releasedSlot.doctorName,
      department: `${releasedSlot.department} OPD`,
      dateTime: effectiveTime,
      token: releasedSlot.token,
      prepNote: 'First waitlisted patient to reply YES claims this slot.',
      sentAt: nowTime,
      readReceipt: deliveryStatus === 'sent',
      deliveryMode: deliveryStatus === 'sent' ? 'meta_cloud_api' : deliveryStatus,
      ...(metaMessageId ? { metaMessageId } : {}),
    };

    if (linkedCall) {
      linkedCall.assignedDoctor = releasedSlot.doctorName;
      linkedCall.departmentTag = releasedSlot.department;
      linkedCall.statusTag = 'Waitlist Alert';
      linkedCall.currentIntent = `Waitlist Alert · ${releasedSlot.doctorName} Free`;
      linkedCall.agentStateLabel = 'Waitlist Notified';
      linkedCall.transcript.push({
        id: `msg-wl-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        speaker: 'ai',
        speakerName: 'CareDesk Waitlist Alert',
        timestamp: nowTime,
        textOriginal: alertText.orig,
        textEnglish: alertText.eng,
        channel: linkedCall.channel ?? 'voice',
      });
      if (
        !linkedCall.whatsappCard ||
        linkedCall.whatsappCard.status.startsWith('Expired') ||
        linkedCall.whatsappCard.status.startsWith('Waitlisted') ||
        linkedCall.whatsappCard.status.startsWith('Slot Open')
      ) {
        linkedCall.whatsappCard = offerCard;
      }
    }

    const patient = state.patients.find((p) => p.id === entry.patientId);
    if (patient) {
      patient.journeyStatusLabel = 'Waitlist Notified · Reply YES';
      if (
        !patient.activeWhatsappCard ||
        patient.activeWhatsappCard.status.startsWith('Expired') ||
        patient.activeWhatsappCard.status.startsWith('Waitlisted') ||
        patient.activeWhatsappCard.status.startsWith('Slot Open')
      ) {
        patient.activeWhatsappCard = offerCard;
      }
      patient.steps.push({
        stepNumber: patient.steps.length + 1,
        title: `${patient.steps.length + 1}. Waitlist Slot Alert Sent`,
        timestamp: nowTime,
        description: `Notified via WhatsApp & App that ${releasedSlot.doctorName} (${effectiveTime}, ${releasedSlot.token}) opened up. First YES wins.`,
        iconType: 'reminder',
        tone: 'sky',
      });
    }

    notifiedNames.push(entry.patientName);
  }

  store.recordAudit({
    actorType: 'whatsapp_api',
    actorLabel: 'Waitlist Broadcast',
    action: 'waitlist_broadcast_notified',
    target: releasedSlot.doctorName,
    detail: `Alerted ${notifiedNames.length} waitlisted patient(s) (${notifiedNames.join(', ')}) via WhatsApp & In-App for ${releasedSlot.doctorName} (${effectiveTime}). First YES wins.`,
    tone: 'info',
  });

  return { notifiedCount: notifiedNames.length, notifiedNames };
}
