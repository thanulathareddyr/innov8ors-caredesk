import type { DoctorSlotItem, HospitalDoctor, RedRoomAssignment } from '../src/types/caredesk.ts';

export const HOSPITAL_DEPARTMENTS = [
  'General Medicine',
  'Cardiology',
  'Orthopedics',
  'Endocrinology',
  'Ophthalmology',
  'General Surgery',
  'Obstetrics & Gynaecology',
  'Pediatrics',
  'ENT',
  'Nephrology',
  'Gastroenterology',
  'Neurosurgery',
  'Plastic Surgery',
  'Vascular Surgery',
  'Psychiatry',
  'Dental',
  'Radiology & Diagnostics',
  'Pathology',
  'Dietetics',
  'Dermatology',
  'Neurology',
  'Pulmonology',
  'Urology',
] as const;

export const DEFAULT_SLOT_MINUTES = 40;
export const DEFAULT_LUNCH_START = '13:20';
export const DEFAULT_LUNCH_END = '14:00';

export function parseHHMMToMinutes(hhmm: string, fallbackMinutes = 600): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return fallbackMinutes;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return fallbackMinutes;
  }
  return h * 60 + m;
}

export function formatMinutesTo12h(minutes: number): string {
  const wrapped = ((Math.round(minutes) % (24 * 60)) + 24 * 60) % (24 * 60);
  const hour24 = Math.floor(wrapped / 60);
  const min = wrapped % 60;
  const ampm = hour24 >= 12 ? 'PM' : 'AM';
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${String(hour12).padStart(2, '0')}:${String(min).padStart(2, '0')} ${ampm}`;
}

export function formatMinutesToHHMM(minutes: number): string {
  const wrapped = ((Math.round(minutes) % (24 * 60)) + 24 * 60) % (24 * 60);
  const h = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function parseTimeLabelSortKey(timeLabel: string): number {
  const clean = timeLabel.replace(/\s*\(est\.\s*\+\d+m delay\)/gi, '').trim();
  const isTomorrow = /^tomorrow/i.test(clean);
  const match = /(\d{1,2}):(\d{2})\s*(AM|PM)/i.exec(clean);
  if (!match) return isTomorrow ? 10_000 : 5_000;
  let hour24 = Number(match[1]) % 12;
  const min = Number(match[2]);
  if (match[3].toUpperCase() === 'PM') hour24 += 12;
  return (isTomorrow ? 1440 : 0) + hour24 * 60 + min;
}

export function doctorSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/^dr\.?\s*/i, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28);
}

export function isSlotBlockedByDoctorLeave(
  doc: Pick<HospitalDoctor, 'leaveStatus'> | undefined,
  dayLabel?: string
): boolean {
  const status = doc?.leaveStatus ?? 'none';
  if (status === 'none') return false;
  if (status === 'both') return true;
  const isTomorrow = dayLabel === 'Tomorrow';
  if (status === 'today') return !isTomorrow;
  if (status === 'tomorrow') return isTomorrow;
  return false;
}

export function isDoctorInRedRoom(
  assignments: ReadonlyArray<Pick<RedRoomAssignment, 'doctorId' | 'doctorName'>> | undefined,
  doctorIdOrName: string | undefined,
  dayLabel?: string
): boolean {
  if (!assignments || assignments.length === 0 || !doctorIdOrName) return false;
  if (dayLabel === 'Tomorrow') return false;
  const key = doctorIdOrName.trim().toLowerCase();
  return assignments.some(
    (a) => a.doctorId.toLowerCase() === key || a.doctorName.trim().toLowerCase() === key
  );
}

export function inferEmergencyOpdDepartment(text: string): string | null {
  const lower = text.trim().toLowerCase();
  if (!lower) return null;
  if (/(cardio|chest\s*pain|chest\s*tight|chest\s*pressure|heart|angina|palpitat|left\s*arm|cardiac|mi\b|myocard)/.test(lower)) {
    return 'Cardiology';
  }
  if (/(stroke|seizure|convuls|unconscious|paralys|face\s*droop|slurred\s*speech|neuro|brain\s*bleed|meningit)/.test(lower)) {
    return 'Neurology';
  }
  if (/(shortness\s*of\s*breath|breathless|difficulty\s*breath|cannot\s*breath|can't\s*breath|asthma|oxygen|spo2|pulmo|respir|chok|wheez)/.test(lower)) {
    return 'Pulmonology';
  }
  if (/(fracture|dislocat|broken\s*bone|ortho|spine\s*injur|major\s*joint)/.test(lower)) {
    return 'Orthopedics';
  }
  if (/(pediat|child|baby|infant|newborn|toddler)/.test(lower)) {
    return 'Pediatrics';
  }
  if (/(pregnan|obstet|gyn|labor|contraction|postpartum|ectopic)/.test(lower)) {
    return 'Obstetrics & Gynaecology';
  }
  if (/(vomit\s*blood|hematemesis|severe\s*abdom|stomach\s*bleed|gastro|black\s*stool|appendix|appendic)/.test(lower)) {
    return 'Gastroenterology';
  }
  if (/(bleed|trauma|laceration|wound|accident|crash|burn|stab|gunshot|surgery|hemorrhag|haemorrhag)/.test(lower)) {
    return 'General Surgery';
  }
  return null;
}

export function createDefaultDoctors(): HospitalDoctor[] {
  const makeOpd = (
    id: string,
    name: string,
    department: string,
    feeInr: number
  ): HospitalDoctor => ({
    id,
    name,
    department,
    role: 'opd_appointment',
    feeInr,
    slotMinutes: DEFAULT_SLOT_MINUTES,
    morningStart: '10:00',
    morningEnd: '13:20',
    lunchStart: DEFAULT_LUNCH_START,
    lunchEnd: DEFAULT_LUNCH_END,
    afternoonStart: '14:00',
    afternoonEnd: '17:20',
    active: true,
  });

  return [
    // General Medicine
    makeOpd('doc-jayaprakash-p', 'Dr. Jayaprakash P.', 'General Medicine', 500),
    makeOpd('doc-ananda-rao', 'Dr. Ananda Rao C.G.', 'General Medicine', 500),
    makeOpd('doc-gopalakrishnan-dr', 'Dr. Gopalakrishnan D.R.', 'General Medicine', 550),
    makeOpd('doc-rajdeepak-vs', 'Dr. Rajdeepak V.S.', 'General Medicine', 500),
    makeOpd('doc-arvind-deshpande', 'Dr. Arvind Deshpande', 'General Medicine', 500),

    // Cardiology
    makeOpd('doc-ananya-sharma', 'Dr. Ananya Sharma', 'Cardiology', 800),
    makeOpd('doc-beeresh', 'Dr. Beeresh', 'Cardiology', 800),

    // Orthopedics
    makeOpd('doc-rajesh-nair', 'Dr. Rajesh Nair', 'Orthopedics', 750),
    makeOpd('doc-tanushree-reddy', 'Dr. Tanushree Reddy', 'Orthopedics', 750),
    makeOpd('doc-shanmugam-sundaram', 'Dr. Shanmugam Sundaram', 'Orthopedics', 750),
    makeOpd('doc-gautham-kiron', 'Dr. Gautham Kiron T.', 'Orthopedics', 750),

    // Endocrinology
    makeOpd('doc-siddharth-mehta', 'Dr. Siddharth Mehta', 'Endocrinology', 700),
    makeOpd('doc-sindhu-gowda', 'Dr. Sindhu Gowda', 'Endocrinology', 700),

    // Ophthalmology
    makeOpd('doc-kavitha-hegde', 'Dr. Kavitha Hegde', 'Ophthalmology', 600),
    makeOpd('doc-prasanna-kumar', 'Dr. Prasanna Kumar S.', 'Ophthalmology', 600),
    makeOpd('doc-vidya-dinesh', 'Dr. Vidya Dinesh', 'Ophthalmology', 650),

    // General Surgery
    makeOpd('doc-giridhar-shenoy', 'Dr. Giridhar K. Shenoy', 'General Surgery', 700),
    makeOpd('doc-nagendra-baliga', 'Dr. B. Nagendra Baliga', 'General Surgery', 700),
    makeOpd('doc-ramesh-ts', 'Dr. Ramesh T.S.', 'General Surgery', 700),

    // Obstetrics & Gynaecology
    makeOpd('doc-shyla-raghuram', 'Dr. Shyla Raghuram', 'Obstetrics & Gynaecology', 700),
    makeOpd('doc-vijaya-kumari', 'Dr. Vijaya Kumari T.', 'Obstetrics & Gynaecology', 700),
    makeOpd('doc-triveni-d', 'Dr. Triveni D.', 'Obstetrics & Gynaecology', 650),
    makeOpd('doc-sapana-gudigar', 'Dr. Sapana Gajanan Gudigar', 'Obstetrics & Gynaecology', 650),
    makeOpd('doc-deepu-hebbar', 'Dr. Deepu K. Hebbar', 'Obstetrics & Gynaecology', 700),

    // Pediatrics
    makeOpd('doc-rajashekhara-adiga', 'Dr. Rajashekhara Adiga H.R.', 'Pediatrics', 600),
    makeOpd('doc-malathi-sreedhara', 'Dr. Malathi Sreedhara', 'Pediatrics', 600),
    makeOpd('doc-sr-keshav-murthy', 'Dr. S.R. Keshav Murthy', 'Pediatrics', 600),

    // ENT
    makeOpd('doc-vaishnavi-vasanth', 'Dr. Vaishnavi Vasanth', 'ENT', 600),
    makeOpd('doc-vcb-kumar', 'Dr. V.C.B. Kumar', 'ENT', 600),
    makeOpd('doc-rajkishori-godhi', 'Dr. Rajkishori A. Godhi', 'ENT', 600),

    // Nephrology
    makeOpd('doc-aashish-parekh', 'Dr. Aashish Parekh', 'Nephrology', 800),
    makeOpd('doc-jyothi-hr', 'Dr. Jyothi H.R.', 'Nephrology', 800),

    // Gastroenterology
    makeOpd('doc-vinay-bn', 'Dr. Vinay B.N.', 'Gastroenterology', 750),
    makeOpd('doc-adithya-gk', 'Dr. Adithya G.K.', 'Gastroenterology', 750),

    // Neurosurgery
    makeOpd('doc-prakash-as', 'Dr. Prakash A.S.', 'Neurosurgery', 900),
    makeOpd('doc-ranganathan', 'Dr. Ranganathan', 'Neurosurgery', 900),

    // Plastic Surgery
    makeOpd('doc-karan-shetty', 'Dr. Karan Shetty', 'Plastic Surgery', 800),
    makeOpd('doc-deepak-mr', 'Dr. Deepak M.R.', 'Plastic Surgery', 800),

    // Vascular Surgery
    makeOpd('doc-siddharth-matad', 'Dr. Siddharth Matad', 'Vascular Surgery', 800),

    // Psychiatry
    makeOpd('doc-kshamaa', 'Dr. Kshamaa', 'Psychiatry', 750),

    // Dental
    makeOpd('doc-suparna-upadhyaya', 'Dr. Suparna Upadhyaya', 'Dental', 500),

    // Radiology & Diagnostics
    makeOpd('doc-kailasnath-cc', 'Dr. Kailasnath C.C.', 'Radiology & Diagnostics', 600),

    // Pathology
    makeOpd('doc-mb-bharathi', 'Dr. M.B. Bharathi', 'Pathology', 500),

    // Dietetics
    makeOpd('doc-sevika', 'Dr. Sevika (Dietician)', 'Dietetics', 500),

    // Dermatology
    makeOpd('doc-kavya-menon', 'Dr. Kavya Menon', 'Dermatology', 650),
    makeOpd('doc-rohit-kulkarni', 'Dr. Rohit Kulkarni', 'Dermatology', 650),

    // Neurology
    makeOpd('doc-vivek-deshmukh', 'Dr. Vivek Deshmukh', 'Neurology', 850),
    makeOpd('doc-nandini-rao', 'Dr. Nandini Rao', 'Neurology', 850),

    // Pulmonology
    makeOpd('doc-arvind-subramanian', 'Dr. Arvind Subramanian', 'Pulmonology', 750),
    makeOpd('doc-sneha-patil', 'Dr. Sneha Patil', 'Pulmonology', 750),

    // Urology
    makeOpd('doc-harish-gowda', 'Dr. Harish Gowda', 'Urology', 800),
    makeOpd('doc-manjunath-b', 'Dr. Manjunath B.', 'Urology', 800),
  ];
}

export function generateSlotsForDoctor(
  doc: HospitalDoctor,
  options?: { seedSeqOffset?: number }
): DoctorSlotItem[] {
  if (!doc.active) {
    return [];
  }

  const slotLen = Math.max(15, Math.min(90, Math.round(doc.slotMinutes || DEFAULT_SLOT_MINUTES)));
  const slug = doctorSlug(doc.name);
  const mStart = parseHHMMToMinutes(doc.morningStart || '10:00', 10 * 60);
  const mEnd = parseHHMMToMinutes(doc.morningEnd || '13:20', 13 * 60 + 20);
  const lStart = doc.lunchStart ? parseHHMMToMinutes(doc.lunchStart, 13 * 60 + 20) : -1;
  const lEnd = doc.lunchEnd ? parseHHMMToMinutes(doc.lunchEnd, 14 * 60) : -1;
  const aStart = doc.afternoonStart ? parseHHMMToMinutes(doc.afternoonStart, 14 * 60) : -1;
  const aEnd = doc.afternoonEnd ? parseHHMMToMinutes(doc.afternoonEnd, 17 * 60 + 20) : -1;

  const overlapsLunch = (startMin: number, endMin: number): boolean => {
    if (lStart < 0 || lEnd <= lStart) return false;
    return startMin < lEnd && endMin > lStart;
  };

  const todayMinutes: number[] = [];
  for (let cur = mStart; cur + slotLen <= mEnd; cur += slotLen) {
    if (!overlapsLunch(cur, cur + slotLen)) {
      todayMinutes.push(cur);
    }
  }
  if (aStart >= 0 && aEnd > aStart) {
    for (let cur = aStart; cur + slotLen <= aEnd; cur += slotLen) {
      if (!overlapsLunch(cur, cur + slotLen)) {
        todayMinutes.push(cur);
      }
    }
  }

  // Fallback if custom hours yielded zero slots
  if (todayMinutes.length === 0) {
    todayMinutes.push(10 * 60, 10 * 60 + slotLen, 14 * 60);
  }

  // Tomorrow morning slots (first 3 morning intervals) so "tomorrow morning" bookings work cleanly
  const tomorrowMinutes: number[] = [];
  for (let cur = mStart; cur + slotLen <= mEnd && tomorrowMinutes.length < 3; cur += slotLen) {
    if (!overlapsLunch(cur, cur + slotLen)) {
      tomorrowMinutes.push(cur);
    }
  }

  const baseToken = options?.seedSeqOffset ?? 10;
  let seq = 0;
  const slots: DoctorSlotItem[] = [];

  for (const min of todayMinutes) {
    seq += 1;
    const hhmm = formatMinutesToHHMM(min).replace(':', '');
    slots.push({
      id: `slot-${slug}-today-${hhmm}`,
      doctorId: doc.id,
      doctorName: doc.name,
      department: doc.department,
      timeLabel: `Today · ${formatMinutesTo12h(min)}`,
      dayLabel: 'Today',
      startMinutes: min,
      durationMinutes: slotLen,
      token: `#OPD-${baseToken + seq}`,
      feeInr: doc.feeInr,
      available: true,
    });
  }

  for (const min of tomorrowMinutes) {
    seq += 1;
    const hhmm = formatMinutesToHHMM(min).replace(':', '');
    slots.push({
      id: `slot-${slug}-tomorrow-${hhmm}`,
      doctorId: doc.id,
      doctorName: doc.name,
      department: doc.department,
      timeLabel: `Tomorrow · ${formatMinutesTo12h(min)}`,
      dayLabel: 'Tomorrow',
      startMinutes: min,
      durationMinutes: slotLen,
      token: `#OPD-${baseToken + seq}`,
      feeInr: doc.feeInr,
      available: true,
    });
  }

  return slots;
}

export function buildInitialDoctorsAndSlots(): {
  doctors: HospitalDoctor[];
  slots: DoctorSlotItem[];
} {
  const doctors = createDefaultDoctors();
  const slots: DoctorSlotItem[] = [];

  doctors.forEach((doc, idx) => {
    const generated = generateSlotsForDoctor(doc, { seedSeqOffset: (idx + 1) * 15 });
    for (const s of generated) {
      // Hold Rohan Verma's Cardiology appointment (Tomorrow 10:00 AM block with Dr. Ananya Sharma)
      if (doc.name === 'Dr. Ananya Sharma' && s.dayLabel === 'Tomorrow' && s.startMinutes === 10 * 60) {
        s.token = '#OPD-14';
        s.available = false;
        s.bookedPatientId = 'pat-rohan';
        s.bookedCallId = 'call-rohan';
        s.bookedPatientName = 'Rohan Verma';
      }
      // Hold Meera Iyer's Orthopedics appointment (Today 04:00 PM block with Dr. Rajesh Nair)
      if (doc.name === 'Dr. Rajesh Nair' && s.dayLabel === 'Today' && s.startMinutes === 16 * 60) {
        s.token = '#OPD-09';
        s.available = false;
        s.bookedPatientId = 'pat-meera';
        s.bookedCallId = 'call-meera';
        s.bookedPatientName = 'Meera Iyer';
      }
      slots.push(s);
    }
  });

  return { doctors, slots };
}
