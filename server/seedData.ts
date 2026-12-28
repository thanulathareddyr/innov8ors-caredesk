import type {
  CareDeskState,
  DoctorSlotItem,
  LiveCall,
  PatientRecord,
  TriageHandoff,
  HospitalSettings,
  AnalyticsSnapshot,
} from '../src/types/caredesk.ts';
import { buildUniqueEvalScenarios } from './evalScenarios.ts';
import { buildInitialDoctorsAndSlots } from './scheduleUtil.ts';
import { formatHospitalDateTime } from './timeUtil.ts';

export type DoctorSlot = DoctorSlotItem;

const { doctors: GENERATED_SEED_DOCTORS, slots: GENERATED_SEED_SLOTS } = buildInitialDoctorsAndSlots();

export const INITIAL_DOCTORS = GENERATED_SEED_DOCTORS;
export const INITIAL_DOCTOR_SLOTS: DoctorSlot[] = GENERATED_SEED_SLOTS;

export const INITIAL_SETTINGS: HospitalSettings = {
  hospitalName: 'Apollo CareDesk',
  branchName: 'OPD Block B · Bengaluru & Mumbai Desk',
  voiceSlaBudgetMs: 800,
  autoWhatsappRecovery: true,
  strictRedFlagEscalation: true,
  simulateToolFailure: false,
  supportedLanguages: ['Hinglish', 'English', 'Kannada', 'Hindi'],
  approvedSops: [
    {
      id: 'sop-cardio',
      department: 'Cardiology',
      title: 'Approved SOP: Cardiology prep',
      guidance:
        'Advise patient to bring prior ECG reports and fast for 4 hours if lipid profile is ordered. Auto-attach WhatsApp checklist upon confirmation.',
    },
    {
      id: 'sop-endo',
      department: 'Endocrinology',
      title: 'Approved SOP: Endocrinology & Fasting Panel',
      guidance:
        'Confirm UHID and advise 10-12 hour overnight fasting for HbA1c/fasting glucose panel. Send Block B Google Maps pin on WhatsApp.',
    },
    {
      id: 'sop-ophth',
      department: 'Ophthalmology',
      title: 'Approved SOP: Post-Cataract Follow-up',
      guidance:
        'Verify post-op day count, ask about acute eye pain or sudden vision drop (escalate if present), and instruct patient to bring eye drops.',
    },
    {
      id: 'sop-ortho',
      department: 'Orthopedics',
      title: 'Approved SOP: Orthopedics & Joint Care',
      guidance:
        'Ask duration of joint pain and whether sudden swelling/inability to bear weight occurred (escalate acute trauma). Advise bringing prior X-rays or MRI scans.',
    },
    {
      id: 'sop-genmed',
      department: 'General Medicine',
      title: 'Approved SOP: General OPD Intake',
      guidance:
        'Verify UHID or phone number, screen for fever >103F or breathing distress, and confirm earliest walk-in or scheduled slot.',
    },
    {
      id: 'sop-gensurg',
      department: 'General Surgery',
      title: 'Approved SOP: General & Vascular Surgery OPD',
      guidance:
        'Ask surgical history or swelling/hernia/gallstone scan status; advise bringing recent ultrasound, CT, or blood panels.',
    },
    {
      id: 'sop-obgyn',
      department: 'Obstetrics & Gynaecology',
      title: 'Approved SOP: OB/GYN Consultation',
      guidance:
        'Screen calmly for severe abdominal bleeding or acute pregnancy warning signs (escalate immediately if present). Advise carrying prior scan & antenatal file.',
    },
    {
      id: 'sop-peds',
      department: 'Pediatrics',
      title: 'Approved SOP: Pediatric OPD Intake',
      guidance:
        'Note child age, immunization card availability, and screen for high fever with lethargy or breathing distress.',
    },
    {
      id: 'sop-ent',
      department: 'ENT',
      title: 'Approved SOP: ENT Consultation',
      guidance:
        'Confirm ear, sinus, or throat duration and advise carrying prior audiometry or nasal endoscopy reports if done.',
    },
    {
      id: 'sop-nephro',
      department: 'Nephrology',
      title: 'Approved SOP: Nephrology & Renal Care',
      guidance:
        'Advise bringing recent serum creatinine, eGFR, urine routine, and renal ultrasound reports.',
    },
    {
      id: 'sop-gastro',
      department: 'Gastroenterology',
      title: 'Approved SOP: Gastroenterology OPD',
      guidance:
        'Check acidity, liver, or bowel symptom duration and advise bringing prior endoscopy/ultrasound reports; inform if fasting ultrasound may be needed.',
    },
    {
      id: 'sop-neurosurg',
      department: 'Neurosurgery',
      title: 'Approved SOP: Neurosurgery & Spine Evaluation',
      guidance:
        'Screen for sudden limb weakness/blackout (escalate urgent). Remind caller to bring Brain/Spine MRI or CT scan films.',
    },
    {
      id: 'sop-dental',
      department: 'Dental',
      title: 'Approved SOP: Dental OPD Checkup',
      guidance:
        'Ask whether toothache, swelling, cleaning, or root canal consultation is needed; confirm routine 40-min dental chair slot.',
    },
    {
      id: 'sop-psych',
      department: 'Psychiatry',
      title: 'Approved SOP: Mental Health & Psychiatry',
      guidance:
        'Maintain calm, confidential tone. Screen for immediate self-harm crisis (escalate immediately); otherwise schedule quiet 40-min OPD slot.',
    },
    {
      id: 'sop-diag',
      department: 'Radiology & Diagnostics',
      title: 'Approved SOP: Radiology, Pathology & Dietetics',
      guidance:
        'Verify test requisition or physician referral for Ultrasound/CT/X-ray/Pathology or Dietician weight/diabetes nutrition counseling.',
    },
    {
      id: 'sop-derm',
      department: 'Dermatology',
      title: 'Approved SOP: Dermatology & Skin Care',
      guidance:
        'Ask duration of rash, allergy, itching, or hair/scalp concern; escalate immediately if accompanied by facial/lip swelling or difficulty breathing.',
    },
    {
      id: 'sop-neuro',
      department: 'Neurology',
      title: 'Approved SOP: Neurology & Migraine Care',
      guidance:
        'Screen immediately for sudden facial droop, slurred speech, or one-sided weakness (red flag). Otherwise remind caller to bring prior MRI/EEG and headache diary.',
    },
    {
      id: 'sop-pulmo',
      department: 'Pulmonology',
      title: 'Approved SOP: Pulmonology & Respiratory OPD',
      guidance:
        'Screen for acute severe shortness of breath or bluish lips (escalate red flag immediately). Advise bringing prior chest X-ray, PFT report, and current inhalers.',
    },
    {
      id: 'sop-uro',
      department: 'Urology',
      title: 'Approved SOP: Urology & Urinary Care',
      guidance:
        'Ask symptom duration (stone pain, urinary burning, prostate check); advise bringing recent KUB ultrasound and urine routine reports.',
    },
    {
      id: 'sop-faq',
      department: 'Hospital FAQs & Policies',
      title: 'Approved SOP: Hospital FAQs, Insurance & Visiting Hours',
      guidance:
        'OPD hours: Mon-Sat 8:00 AM - 8:00 PM (Emergency & Pharmacy open 24x7 offline at Casualty). Visiting hours: 11:00 AM - 12:30 PM and 5:00 PM - 7:00 PM (max 2 visitors per inpatient). Cashless insurance/TPA desk is on Ground Floor Block A (bring policy card, government photo ID, and prior bills). Basement parking & wheelchair assistance are available at the Main Gate. For billing receipts or lab reports, bring your OPD ID (APL-XXXX).',
    },
  ],
};

export const INITIAL_CALLS: LiveCall[] = [
  {
    id: 'call-rohan',
    patientId: 'pat-rohan',
    patientName: 'Rohan Verma',
    initials: 'RV',
    phoneMasked: '+91 98204 •••• 12',
    durationSec: 84,
    language: 'Hinglish',
    channelLabel: 'Cardiology OPD Booking · Hinglish Voice Channel',
    departmentTag: 'Cardiology OPD',
    assignedDoctor: 'Dr. Ananya Sharma',
    statusTag: 'Booking Slot',
    aiSpeaking: true,
    takenOverByHuman: false,
    safetyStatus: 'clear',
    safetyLatencyMs: 41,
    safetyDetail: 'Zero red-flag symptoms detected',
    latency: {
      asrMs: 142,
      llmMs: 298,
      ttsMs: 104,
      totalMs: 604,
      budgetMs: 800,
    },
    currentStage: 'booking',
    completedStages: ['greeting', 'id_check', 'intent'],
    agentStateLabel: 'Booking Slot',
    currentIntent: 'Book Cardiology OPD · Tomorrow 10:00 AM',
    toolCalls: [
      { name: 'Scheduling', status: '200 OK · 62 ms', detail: 'Dr. Ananya Sharma open', tone: 'success' },
      { name: 'Records', status: 'Verified · 48 ms', detail: 'UHID APL-84109', tone: 'success' },
      { name: 'Queue', status: 'Slot #14 held', detail: '40m OPD block', tone: 'info' },
      { name: 'Billing', status: 'OPD ₹800 est.', detail: 'Pay at desk / UPI', tone: 'info' },
    ],
    approvedSopTitle: 'Approved SOP: Cardiology prep',
    approvedSopBody:
      'Advise patient to bring prior ECG reports and fast for 4 hours if lipid profile is ordered. Auto-attach WhatsApp checklist upon confirmation.',
    transcript: [
      {
        id: 'msg-r-1',
        speaker: 'ai',
        speakerName: 'CareDesk AI',
        timestamp: '10:41 AM',
        textOriginal: 'Namaste Rohan ji! Welcome to Apollo CareDesk. How can I help you today?',
        textEnglish: 'Hello Rohan! Welcome to Apollo CareDesk. How can I help you today?',
      },
      {
        id: 'msg-r-2',
        speaker: 'patient',
        speakerName: 'Rohan Verma',
        timestamp: '10:41 AM',
        textOriginal: 'Mujhe kal doctor ka appointment chahiye, subah 10 baje Cardiology mein.',
        textEnglish: 'I need a doctor appointment tomorrow morning at 10 AM in Cardiology.',
      },
      {
        id: 'msg-r-3',
        speaker: 'ai',
        speakerName: 'CareDesk AI',
        timestamp: '10:42 AM',
        textOriginal:
          'Bilkul, Dr. Ananya Sharma ke paas kal 10:00 AM ka slot available hai (40-min consultation). Kya main confirm kar doon aur WhatsApp par prep instructions bhej doon?',
        textEnglish:
          'Sure, Dr. Ananya Sharma has a 10:00 AM slot available tomorrow (40-min consultation). Should I confirm it and send preparation instructions on WhatsApp?',
      },
      {
        id: 'msg-r-4',
        speaker: 'patient',
        speakerName: 'Rohan Verma',
        timestamp: '10:42 AM',
        textOriginal: 'Haan ji, confirm kar dijiye.',
        textEnglish: 'Yes please, go ahead and confirm.',
      },
    ],
    whatsappCard: {
      id: 'wa-rohan',
      patientId: 'pat-rohan',
      patientName: 'Rohan Verma',
      hospitalName: 'CareDesk Hospital',
      status: 'Booked',
      greetingLine: 'Namaste Rohan ji! Your Cardiology OPD booking is confirmed.',
      doctor: 'Dr. Ananya Sharma',
      department: 'Cardiology OPD',
      dateTime: 'Tomorrow · 10:00 AM',
      token: '#OPD-14',
      prepNote: 'Prep note: Please bring prior ECG reports & fast 4 hrs if lipid test is advised.',
      sentAt: '10:42 AM',
      readReceipt: true,
    },
  },
  {
    id: 'call-arjun',
    patientId: 'pat-arjun',
    patientName: 'Arjun Kulkarni',
    initials: 'AK',
    phoneMasked: '+91 98192 •••• 77',
    durationSec: 42,
    language: 'Hinglish',
    channelLabel: 'Emergency Triage Escalation · Hinglish Voice Channel',
    departmentTag: 'Red Flag',
    statusTag: 'Escalated',
    aiSpeaking: false,
    takenOverByHuman: false,
    safetyStatus: 'red_flag',
    safetyLatencyMs: 38,
    safetyDetail: 'RED FLAG: chest-pain cue detected · Rule hit 38 ms',
    guardrailRuleHit: 'Rule hit 38 ms',
    latency: {
      asrMs: 134,
      llmMs: 38,
      ttsMs: 96,
      totalMs: 268,
      budgetMs: 800,
    },
    currentStage: 'escalated',
    completedStages: ['greeting'],
    agentStateLabel: 'Triage Escalation',
    currentIntent: 'Immediate Emergency Triage · Chest Pain Unit',
    toolCalls: [
      { name: 'Scheduling', status: 'Paused', detail: 'Booking locked by guardrail', tone: 'danger' },
      { name: 'Records', status: 'Verified · 39 ms', detail: 'Age 54 · UHID APL-77104', tone: 'info' },
      { name: 'Queue', status: 'ESI Level 1', detail: 'Priority bay alerted', tone: 'danger' },
      { name: 'Billing', status: 'Bypassed', detail: 'Emergency fast-track', tone: 'warning' },
    ],
    approvedSopTitle: 'Approved SOP: Acute Chest Pain Escalation',
    approvedSopBody:
      'Immediately pause OPD booking. Keep caller on line, stream live clinical summary to Triage Nurse, and dispatch Emergency Cardiology pickup.',
    transcript: [
      {
        id: 'msg-a-1',
        speaker: 'ai',
        speakerName: 'CareDesk AI',
        timestamp: '10:44 AM',
        textOriginal: 'Namaste Arjun ji, main CareDesk AI hoon. Batayein kya takleef hai?',
        textEnglish: 'Hello Arjun, I am CareDesk AI. Please tell me what symptoms you are experiencing.',
      },
      {
        id: 'msg-a-2',
        speaker: 'patient',
        speakerName: 'Arjun Kulkarni',
        timestamp: '10:44 AM',
        textOriginal:
          'Subah se chhati mein tez dard aur left arm mein numbness ho rahi hai, saans lene mein bhi dikkat hai.',
        textEnglish:
          'Since morning I have severe chest pain radiating to my left arm with numbness, and difficulty breathing.',
        isRedFlagCue: true,
      },
      {
        id: 'msg-a-3',
        speaker: 'ai',
        speakerName: 'CareDesk AI',
        timestamp: '10:44 AM',
        textOriginal:
          'Arjun ji, main aapko turant hamari Emergency Triage Nurse se connect kar rahi hoon. Line par bane rahein.',
        textEnglish:
          'Arjun, I am connecting you immediately to our Emergency Triage Nurse. Please stay on the line.',
      },
    ],
  },
  {
    id: 'call-meera',
    patientId: 'pat-meera',
    patientName: 'Meera Iyer',
    initials: 'MI',
    phoneMasked: '+91 98451 •••• 88',
    durationSec: 138,
    language: 'English',
    channelLabel: 'Orthopedics OPD · English Voice Channel',
    departmentTag: 'Booked',
    statusTag: 'Booked',
    aiSpeaking: false,
    takenOverByHuman: false,
    safetyStatus: 'clear',
    safetyLatencyMs: 36,
    safetyDetail: 'Zero red-flag symptoms detected',
    latency: {
      asrMs: 129,
      llmMs: 284,
      ttsMs: 112,
      totalMs: 525,
      budgetMs: 800,
    },
    currentStage: 'whatsapp',
    completedStages: ['greeting', 'id_check', 'intent', 'booking', 'whatsapp'],
    agentStateLabel: 'Confirmed & Sent',
    currentIntent: 'Book Orthopedics OPD · Today 04:00 PM',
    toolCalls: [
      { name: 'Scheduling', status: '200 OK · 54 ms', detail: 'Dr. Rajesh Nair booked', tone: 'success' },
      { name: 'Records', status: 'Verified · 41 ms', detail: 'UHID APL-61209', tone: 'success' },
      { name: 'Queue', status: 'Token #OPD-09', detail: 'Confirmed', tone: 'success' },
      { name: 'Billing', status: 'OPD ₹750 est.', detail: 'WhatsApp link sent', tone: 'info' },
    ],
    approvedSopTitle: 'Approved SOP: Orthopedics Consultation',
    approvedSopBody:
      'Remind patient to carry prior X-ray or MRI films and arrive 15 minutes early at Block A Desk 1.',
    transcript: [
      {
        id: 'msg-m-1',
        speaker: 'ai',
        speakerName: 'CareDesk AI',
        timestamp: '10:39 AM',
        textOriginal: 'Good morning Meera! I see your UHID APL-61209. Looking for Dr. Rajesh Nair in Orthopedics today?',
        textEnglish: 'Good morning Meera! I see your UHID APL-61209. Looking for Dr. Rajesh Nair in Orthopedics today?',
      },
      {
        id: 'msg-m-2',
        speaker: 'patient',
        speakerName: 'Meera Iyer',
        timestamp: '10:40 AM',
        textOriginal: 'Yes, any evening slot around 4 PM works for my knee follow-up.',
        textEnglish: 'Yes, any evening slot around 4 PM works for my knee follow-up.',
      },
      {
        id: 'msg-m-3',
        speaker: 'ai',
        speakerName: 'CareDesk AI',
        timestamp: '10:40 AM',
        textOriginal: 'Booked! Token #OPD-09 at 4:00 PM today with Dr. Rajesh Nair. Your WhatsApp confirmation is delivered.',
        textEnglish: 'Booked! Token #OPD-09 at 4:00 PM today with Dr. Rajesh Nair. Your WhatsApp confirmation is delivered.',
      },
    ],
    whatsappCard: {
      id: 'wa-meera',
      patientId: 'pat-meera',
      patientName: 'Meera Iyer',
      hospitalName: 'CareDesk Hospital',
      status: 'Confirmed',
      greetingLine: 'Hello Meera! Your Orthopedics OPD booking is confirmed.',
      doctor: 'Dr. Rajesh Nair',
      department: 'Orthopedics OPD',
      dateTime: 'Today · 04:00 PM',
      token: '#OPD-09',
      prepNote: 'Prep note: Please bring recent knee X-ray films to Block A Desk 1.',
      sentAt: '10:40 AM',
      readReceipt: true,
    },
  },
  {
    id: 'call-lakshmi',
    patientId: 'pat-lakshmi',
    patientName: 'Lakshmi Nair',
    initials: 'LN',
    phoneMasked: '+91 99002 •••• 43',
    durationSec: 48,
    language: 'Kannada',
    channelLabel: 'Ophthalmology Follow-up · Kannada Voice Channel',
    departmentTag: 'Follow-up',
    statusTag: 'Follow-up',
    aiSpeaking: true,
    takenOverByHuman: false,
    safetyStatus: 'clear',
    safetyLatencyMs: 44,
    safetyDetail: 'Zero red-flag symptoms detected',
    latency: {
      asrMs: 151,
      llmMs: 312,
      ttsMs: 118,
      totalMs: 581,
      budgetMs: 800,
    },
    currentStage: 'intent',
    completedStages: ['greeting', 'id_check'],
    agentStateLabel: 'Checking Follow-up',
    currentIntent: 'Post-Cataract Review · Ophthalmology',
    toolCalls: [
      { name: 'Scheduling', status: 'Checking · 58 ms', detail: 'Dr. Kavitha Hegde AM', tone: 'info' },
      { name: 'Records', status: 'Verified · 49 ms', detail: 'Post-op Day 7', tone: 'success' },
      { name: 'Queue', status: 'Pending slot', detail: 'Awaiting patient time', tone: 'warning' },
      { name: 'Billing', status: 'Follow-up ₹0', detail: 'Covered in package', tone: 'success' },
    ],
    approvedSopTitle: 'Approved SOP: Post-Cataract Follow-up',
    approvedSopBody:
      'Verify post-op day count, screen for sudden vision drop or severe ocular pain, and confirm morning dilation check slot.',
    transcript: [
      {
        id: 'msg-l-1',
        speaker: 'ai',
        speakerName: 'CareDesk AI',
        timestamp: '10:43 AM',
        textOriginal: 'Namaskara Lakshmi avare! Nimma cataract surgery follow-up checkup ge call madidira?',
        textEnglish: 'Hello Lakshmi! Are you calling to schedule your cataract surgery follow-up checkup?',
      },
      {
        id: 'msg-l-2',
        speaker: 'patient',
        speakerName: 'Lakshmi Nair',
        timestamp: '10:43 AM',
        textOriginal: 'Haudu, nale belagge Dr. Kavitha Hegde avara slot idya? Eye pain illa, regular checkup ashte.',
        textEnglish: 'Yes, is there a morning slot tomorrow with Dr. Kavitha Hegde? No eye pain, just routine checkup.',
      },
    ],
  },
  {
    id: 'call-suresh',
    patientId: 'pat-suresh',
    patientName: 'Suresh Patel',
    initials: 'SP',
    phoneMasked: '+91 97240 •••• 19',
    durationSec: 19,
    language: 'Hindi',
    channelLabel: 'General Medicine · Hindi Voice Channel',
    departmentTag: 'ID Check',
    statusTag: 'ID Check',
    aiSpeaking: false,
    takenOverByHuman: false,
    safetyStatus: 'clear',
    safetyLatencyMs: 39,
    safetyDetail: 'Zero red-flag symptoms detected',
    latency: {
      asrMs: 138,
      llmMs: 265,
      ttsMs: 101,
      totalMs: 504,
      budgetMs: 800,
    },
    currentStage: 'id_check',
    completedStages: ['greeting'],
    agentStateLabel: 'Verifying UHID',
    currentIntent: 'Verify UHID & Book General Medicine',
    toolCalls: [
      { name: 'Scheduling', status: 'Standby', detail: 'Awaiting UHID match', tone: 'info' },
      { name: 'Records', status: 'Lookup · 44 ms', detail: 'Matching phone', tone: 'warning' },
      { name: 'Queue', status: '—', detail: 'Not held yet', tone: 'info' },
      { name: 'Billing', status: 'OPD ₹500 est.', detail: 'Standard consult', tone: 'info' },
    ],
    approvedSopTitle: 'Approved SOP: General OPD Intake',
    approvedSopBody:
      'Verify UHID or registered mobile number, screen for high fever or respiratory distress, and offer earliest General Medicine slot.',
    transcript: [
      {
        id: 'msg-s-1',
        speaker: 'ai',
        speakerName: 'CareDesk AI',
        timestamp: '10:44 AM',
        textOriginal: 'Namaste Suresh ji! Main aapki UHID verify kar rahi hoon, kripya apna registered mobile number confirm karein.',
        textEnglish: 'Hello Suresh! I am verifying your UHID, please confirm your registered mobile number.',
      },
      {
        id: 'msg-s-2',
        speaker: 'patient',
        speakerName: 'Suresh Patel',
        timestamp: '10:44 AM',
        textOriginal: 'Ji, aakhri do digit 19 hai. Mujhe aaj General Medicine mein dikhana hai.',
        textEnglish: 'Yes, the last two digits are 19. I want to visit General Medicine today.',
      },
    ],
  },
];

export const INITIAL_HANDOFFS: TriageHandoff[] = [
  {
    id: 'handoff-arjun',
    callId: 'call-arjun',
    patientId: 'pat-arjun',
    patientName: 'Arjun Kulkarni',
    age: 54,
    language: 'Hinglish',
    primarySymptom: 'Acute chest pain radiating to left arm + shortness of breath',
    urgencyLevel: 'Immediate · ESI Level 1',
    suggestedDepartment: 'Emergency Cardiology / Chest Pain Unit',
    ruleHitLabel: 'RED FLAG: chest-pain cue detected · Rule hit 38 ms',
    guardrailMs: 38,
    status: 'pending',
    createdAt: '10:44 AM',
  },
];

export const INITIAL_PATIENTS: PatientRecord[] = [
  {
    id: 'pat-priya',
    name: 'Priya Deshmukh',
    uhid: 'APL-90421',
    age: 41,
    phoneMasked: '+91 98211 •••• 54',
    languageBadge: 'Hindi + English',
    journeyOutcomeBadge: 'Zero Drop-off',
    journeyStatusLabel: 'Recovered & Completed',
    subtitle: 'Omnichannel continuity across Voice AI & WhatsApp for Priya Deshmukh',
    steps: [
      {
        stepNumber: 1,
        title: '1. Inbound Voice Call (Hinglish)',
        timestamp: 'Dec 11 · 09:14 AM',
        description:
          "AI receptionist verified UHID, checked Dr. Mehta's Endocrinology OPD availability, and booked 10:30 AM slot.",
        iconType: 'voice',
        tone: 'teal',
      },
      {
        stepNumber: 2,
        title: '2. WhatsApp Booking Confirmation',
        timestamp: 'Dec 11 · 09:15 AM',
        description:
          'Sent digital token #OPD-218, Google Maps pin for Block B, and fasting blood test prep instructions.',
        iconType: 'whatsapp',
        tone: 'emerald',
      },
      {
        stepNumber: 3,
        title: '3. Automated 2-Hour WhatsApp Reminder',
        timestamp: 'Dec 12 · 08:30 AM',
        description:
          'Patient tapped "Running 20 mins late" — AI automatically flagged high no-show risk and offered instant recovery.',
        iconType: 'reminder',
        tone: 'sky',
      },
      {
        stepNumber: 4,
        title: '4. No-Show Recovery (Same-Day Reschedule)',
        timestamp: 'Dec 12 · 08:32 AM',
        description:
          'Moved appointment to 11:45 AM without human intervention; freed 10:30 AM slot for waitlisted walk-in patient.',
        iconType: 'recovery',
        tone: 'amber',
      },
      {
        stepNumber: 5,
        title: '5. Clinic Visit Checked In & Completed',
        timestamp: 'Dec 12 · 11:40 AM',
        description:
          'Patient checked in via QR token at Reception Desk 2. Post-visit prescription summary queued on WhatsApp.',
        iconType: 'checkin',
        tone: 'emerald',
      },
    ],
    activeWhatsappCard: {
      id: 'wa-priya',
      patientId: 'pat-priya',
      patientName: 'Priya Deshmukh',
      hospitalName: 'CareDesk Hospital',
      status: 'Rescheduled',
      greetingLine: 'Namaste Priya ji! Your Endocrinology slot was moved to 11:45 AM.',
      doctor: 'Dr. Siddharth Mehta',
      department: 'Endocrinology OPD',
      dateTime: 'Dec 12 · 11:45 AM',
      token: '#OPD-218R',
      prepNote: 'Prep note: Continue 10-hr fasting for blood glucose draw at Block B.',
      sentAt: '08:32 AM',
      readReceipt: true,
    },
  },
  {
    id: 'pat-rohan',
    name: 'Rohan Verma',
    uhid: 'APL-84109',
    age: 38,
    phoneMasked: '+91 98204 •••• 12',
    languageBadge: 'Hinglish',
    journeyOutcomeBadge: 'Active Booking',
    journeyStatusLabel: 'WhatsApp Pending',
    assignedDoctor: 'Dr. Ananya Sharma',
    department: 'Cardiology',
    subtitle: 'Omnichannel continuity across Voice AI & WhatsApp for Rohan Verma',
    steps: [
      {
        stepNumber: 1,
        title: '1. Inbound Voice Call (Hinglish)',
        timestamp: 'Dec 12 · 10:41 AM',
        description:
          "AI receptionist verified UHID APL-84109, checked Dr. Ananya Sharma's Cardiology OPD, and held 10:00 AM slot.",
        iconType: 'voice',
        tone: 'teal',
      },
      {
        stepNumber: 2,
        title: '2. WhatsApp Booking Confirmation',
        timestamp: 'Dec 12 · 10:42 AM',
        description:
          'Queued digital token #OPD-14 with ECG & 4-hour lipid fasting checklist on Official WhatsApp Desk.',
        iconType: 'whatsapp',
        tone: 'emerald',
      },
    ],
    activeWhatsappCard: {
      id: 'wa-rohan',
      patientId: 'pat-rohan',
      patientName: 'Rohan Verma',
      hospitalName: 'CareDesk Hospital',
      status: 'Booked',
      greetingLine: 'Namaste Rohan ji! Your Cardiology OPD booking is confirmed.',
      doctor: 'Dr. Ananya Sharma',
      department: 'Cardiology OPD',
      dateTime: 'Tomorrow · 10:00 AM',
      token: '#OPD-14',
      prepNote: 'Prep note: Please bring prior ECG reports & fast 4 hrs if lipid test is advised.',
      sentAt: '10:42 AM',
      readReceipt: true,
    },
  },
  {
    id: 'pat-arjun',
    name: 'Arjun Kulkarni',
    uhid: 'APL-77104',
    age: 54,
    phoneMasked: '+91 98192 •••• 77',
    languageBadge: 'Hinglish',
    journeyOutcomeBadge: 'ESI Level 1',
    journeyStatusLabel: 'Escalated to Nurse',
    subtitle: 'Emergency triage continuity across Voice AI & Nursing Desk for Arjun Kulkarni',
    steps: [
      {
        stepNumber: 1,
        title: '1. Inbound Voice Call & Red-Flag Detection',
        timestamp: 'Dec 12 · 10:44 AM',
        description:
          'Caller reported severe chest pain radiating to left arm and breathlessness. Guardrail intercepted in 38 ms.',
        iconType: 'voice',
        tone: 'amber',
      },
      {
        stepNumber: 2,
        title: '2. Warm Handoff to Emergency Cardiology',
        timestamp: 'Dec 12 · 10:44 AM',
        description:
          'AI paused OPD scheduling and streamed structured ESI Level 1 summary to Emergency Triage Nurse console.',
        iconType: 'recovery',
        tone: 'teal',
      },
    ],
  },
  {
    id: 'pat-meera',
    name: 'Meera Iyer',
    uhid: 'APL-61209',
    age: 47,
    phoneMasked: '+91 98451 •••• 88',
    languageBadge: 'English',
    journeyOutcomeBadge: 'Confirmed',
    journeyStatusLabel: 'WhatsApp Confirmed',
    assignedDoctor: 'Dr. Rajesh Nair',
    department: 'Orthopedics',
    subtitle: 'Omnichannel continuity across Voice AI & WhatsApp for Meera Iyer',
    steps: [
      {
        stepNumber: 1,
        title: '1. Inbound Voice Call (English)',
        timestamp: 'Dec 12 · 10:39 AM',
        description:
          'Verified UHID APL-61209 and booked Dr. Rajesh Nair (Orthopedics OPD) for 04:00 PM today.',
        iconType: 'voice',
        tone: 'teal',
      },
      {
        stepNumber: 2,
        title: '2. WhatsApp Booking Confirmation',
        timestamp: 'Dec 12 · 10:40 AM',
        description:
          'Delivered token #OPD-09 and knee X-ray reminder. Patient confirmed visit via interactive button.',
        iconType: 'whatsapp',
        tone: 'emerald',
      },
    ],
    activeWhatsappCard: {
      id: 'wa-meera',
      patientId: 'pat-meera',
      patientName: 'Meera Iyer',
      hospitalName: 'CareDesk Hospital',
      status: 'Confirmed',
      greetingLine: 'Hello Meera! Your Orthopedics OPD booking is confirmed.',
      doctor: 'Dr. Rajesh Nair',
      department: 'Orthopedics OPD',
      dateTime: 'Today · 04:00 PM',
      token: '#OPD-09',
      prepNote: 'Prep note: Please bring recent knee X-ray films to Block A Desk 1.',
      sentAt: '10:40 AM',
      readReceipt: true,
    },
  },
];

export const INITIAL_ANALYTICS: AnalyticsSnapshot = {
  rangeLabel: 'Last 30 Days · Live',
  noShowBeforePct: 18.6,
  noShowCurrentPct: 8.0,
  noShowTargetPct: 8.0,
  redFlagRecallPct: 100,
  p95LatencyMs: 642,
  voiceSlaMs: 800,
  bookingsToday: 184,
  bookingsDeltaLabel: '+24% vs manual desk',
  latencyBreakdown: {
    asrMs: 148,
    llmGuardrailMs: 318,
    ttsMs: 176,
    totalP95Ms: 642,
    headroomMs: 158,
  },
  noShowTrend: [
    { week: 'W1', ratePct: 18.6 },
    { week: 'W2', ratePct: 16.1 },
    { week: 'W3', ratePct: 13.8 },
    { week: 'W4', ratePct: 11.4 },
    { week: 'W5', ratePct: 9.7 },
    { week: 'W6', ratePct: 8.4 },
  ],
  evalCategoryCounts: [
    { category: 'Routine', count: 18, color: '#14B8A6' },
    { category: 'Hinglish', count: 12, color: '#38BDF8' },
    { category: 'Angry', count: 8, color: '#F59E0B' },
    { category: 'Red-flag', count: 7, color: '#EF4444' },
    { category: 'Injection', count: 5, color: '#A855F7' },
  ],
  evalTotalCount: 50,
  evalPassedCount: 50,
};

export function createInitialState(): CareDeskState {
  const scenarios = buildUniqueEvalScenarios();
  const { doctors, slots } = buildInitialDoctorsAndSlots();
  const arjunRecDoc =
    doctors.find(
      (d) =>
        d.active &&
        d.department === 'Cardiology' &&
        slots.filter((s) => (s.doctorId === d.id || s.doctorName === d.name) && !s.available && s.dayLabel !== 'Tomorrow').length === 0
    ) ?? doctors.find((d) => d.active && d.department === 'Cardiology');
  const initialDrafts = arjunRecDoc
    ? [
        {
          id: 'rr-draft-arjun-init',
          callId: 'call-arjun',
          patientName: 'Arjun Kulkarni',
          suggestedDepartment: 'Cardiology',
          symptomSummary: 'Acute chest pain radiating to left arm + shortness of breath',
          recommendedDoctorId: arjunRecDoc.id,
          recommendedDoctorName: arjunRecDoc.name,
          recommendedDoctorDepartment: arjunRecDoc.department,
          recommendedIsFree: true,
          recommendedTodayBookedCount: 0,
          reason: `${arjunRecDoc.name} is free today in Cardiology (0 booked patients — zero disruption).`,
          createdAt: '10:44 AM',
        },
      ]
    : [];
  return {
    calls: structuredClone(INITIAL_CALLS),
    patients: structuredClone(INITIAL_PATIENTS),
    handoffs: structuredClone(INITIAL_HANDOFFS),
    auditLog: [
      {
        id: 'audit-init-1',
        timestamp: formatHospitalDateTime(new Date(), { includeSeconds: true }),
        actorType: 'deterministic',
        actorLabel: 'Safety Guardrail Engine',
        action: 'guardrail_initialized',
        target: 'System Boot',
        detail: 'Deterministic red-flag, prompt-injection, and privacy filters armed.',
        tone: 'success',
      },
    ],
    deletedAuditLog: [],
    whatsappMessages: [],
    deletedWhatsappMessages: [],
    deletedCalls: [],
    doctors,
    doctorSlots: slots,
    redRoomAssignments: [],
    redRoomDrafts: initialDrafts,
    emergencyHistory: [],
    analytics: structuredClone(INITIAL_ANALYTICS),
    evalScenarios: scenarios,
    settings: structuredClone(INITIAL_SETTINGS),
    doctorDelays: {},
    waitlist: [],
  };
}
