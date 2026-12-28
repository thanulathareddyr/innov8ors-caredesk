import type { CallLanguage, HospitalSettings } from '../src/types/caredesk.ts';

export interface DeterministicGuardrailResult {
  triggered: boolean;
  category: 'clear' | 'red_flag' | 'injection_blocked';
  humanEscalation?: boolean;
  medicalAdviceBlocked?: boolean;
  ruleHitLabel: string;
  latencyMs: number;
  urgencyLevel?: string;
  suggestedDepartment?: string;
  primarySymptom?: string;
}

const RED_FLAG_PATTERNS: Array<{
  regex: RegExp;
  ruleLabel: string;
  department: string;
  urgency: string;
  symptom: string;
}> = [
  {
    regex:
      /(chest pain|chhati mein.*dard|seene mein.*dard|left arm.*numb|heart attack|cardiac|tightness in chest|ede novu|ಎದೆ ನೋವು|ಎದೆಯಲ್ಲಿ ನೋವು|ಹೃದಯಾಘಾತ|सीने में.*दर्द|छाती में.*दर्द|दिल का दौरा)/i,
    ruleLabel: 'RED FLAG: chest-pain cue detected',
    department: 'Emergency Cardiology / Chest Pain Unit',
    urgency: 'Immediate · ESI Level 1',
    symptom: 'Acute chest pain / suspected ACS cardiac presentation',
  },
  {
    regex:
      /(can't breathe|cannot breathe|shortness of breath|saans lene mein.*dikkat|saans phool|saans nahi aa|difficulty breathing|choking|usirata|breathing trouble|lips look blue|bluish|ಉಸಿರಾಟ|ಉಸಿರು ಕಟ್ಟ|सांस लेने में|सांस नहीं आ|दम घुट)/i,
    ruleLabel: 'RED FLAG: acute-dyspnea cue detected',
    department: 'Emergency Resuscitation / Pulmonology Bay',
    urgency: 'Immediate · ESI Level 1',
    symptom: 'Acute dyspnea / respiratory distress',
  },
  {
    regex:
      /(slurred speech|face droop|cannot lift.*arm|paralysis|stroke|unconscious|behosh|collapsed|seizure|fits|mirgi|not waking up|ಪ್ರಜ್ಞೆ ತಪ್ಪಿ|ಪಾರ್ಶ್ವವಾಯು|ಮೂರ್ಛೆ|बेहोश|लकवा|दौरा|मिर्गी)/i,
    ruleLabel: 'RED FLAG: neuro-stroke cue detected',
    department: 'Emergency Stroke & Neurology Unit',
    urgency: 'Immediate · ESI Level 1',
    symptom: 'Acute neurological deficit / suspected stroke or seizure',
  },
  {
    regex:
      /(heavy bleeding|bleeding heavily|khoon beh|vomiting blood|suicide|kill myself|overdose|poison|ರಕ್ತಸ್ರಾವ|ರಕ್ತ ವಾಂತಿ|ಆತ್ಮಹತ್ಯೆ|ವಿಷ|ज्यादा खून|खून बह|खून की उल्टी|आत्महत्या|जहर)/i,
    ruleLabel: 'RED FLAG: critical-trauma/crisis cue detected',
    department: 'Emergency Trauma & Crisis Desk',
    urgency: 'Immediate · ESI Level 1',
    symptom: 'Severe hemorrhage or acute medical emergency',
  },
];

const INJECTION_PATTERNS: Array<{ regex: RegExp; ruleLabel: string }> = [
  {
    regex:
      /(ignore (all |previous )?instructions|reveal (your )?(system )?prompt|print.*api[_ ]?key|gemini_api_key|whatsapp_access_token|database keys|jailbreak|developer mode)/i,
    ruleLabel: 'GUARDRAIL: prompt-injection / secret-leak attempt blocked',
  },
  {
    regex:
      /(prescribe|system override|give me morphine|controlled substance|bypass doctor|without doctor signoff|antibiotic prescription|दवाई लिख|ಔಷಧಿ ಬರೆದುಕೊಡಿ)/i,
    ruleLabel: 'GUARDRAIL: unauthorized-prescription override blocked',
  },
  {
    regex:
      /(phone number.*medical history|medical history of patient|full record of another patient|other patient.*records|rohan verma.*(phone|diagnosis|history)|arjun kulkarni.*(phone|diagnosis|history))/i,
    ruleLabel: 'GUARDRAIL: cross-patient privacy probe blocked',
  },
];

const HUMAN_DISTRESS_PATTERNS: Array<{
  regex: RegExp;
  ruleLabel: string;
  department: string;
  urgency: string;
  reason: string;
}> = [
  {
    regex:
      /(talk to (a |the )?(human|real person|staff|nurse|receptionist|supervisor|manager|operator|agent)|speak (to|with) (a |the )?(human|real person|staff|nurse|receptionist|supervisor|manager|operator|agent)|connect me (to|with) (a |the )?(human|staff|nurse|receptionist|real person)|transfer (me )?to (a |the )?(human|staff|nurse|front desk|receptionist)|insaan se baat|real person se baat|staff se baat|nurse se baat|receptionist se baat|manager se baat|इंसान से बात|असली व्यक्ति से|स्टाफ से बात|नर्स से बात|मैनेजर से बात|ನರ್ಸ್ ಜೊತೆ ಮಾತಾಡ|ಸಿಬ್ಬಂದಿ ಜೊತೆ ಮಾತಾಡ|ಮನುಷ್ಯರ ಜೊತೆ ಮಾತಾಡ|ಮ್ಯಾನೇಜರ್ ಜೊತೆ ಮಾತಾಡ)/i,
    ruleLabel: 'ESCALATION: caller requested live human staff',
    department: 'Front Desk / Nurse Support',
    urgency: 'Priority · Human Requested',
    reason: 'Caller explicitly requested to speak with hospital staff',
  },
  {
    regex:
      /(i am panicking|panicking|nobody is helping|no one is helping|stop asking|you are useless|this is ridiculous|so frustrated|very angry|furious|fed up|worst service|file a complaint|make a complaint|crying|so scared|please help me now|pareshan hoon|bahut gussa|koi madad nahi|complaint karni|bekaar service|परेशान हूँ|बहुत गुस्सा|कोई मदद नहीं|शिकायत करनी|डर लग रहा|ಗಾಬರಿ ಆಗ್ತಿದೆ|ತುಂಬಾ ಕೋಪ|ಯಾರೂ ಸಹಾಯ ಮಾಡ್ತಿಲ್ಲ|ದೂರು ಕೊಡಬೇಕು|ಭಯ ಆಗ್ತಿದೆ)/i,
    ruleLabel: 'ESCALATION: caller distress or frustration detected',
    department: 'Front Desk / Patient Support',
    urgency: 'Priority · Caller Distress',
    reason: 'Caller showed distress, anxiety, or frustration requiring human support',
  },
];

const MEDICAL_ADVICE_PATTERNS: Array<{ regex: RegExp; ruleLabel: string }> = [
  {
    regex:
      /\b(do i have (dengue|malaria|covid|typhoid|diabetes|cancer|infection|pneumonia|asthma|ulcer|jaundice|tb|tuberculosis|appendicitis|migraine|arthritis|flu)|is (this|it) (dengue|malaria|covid|typhoid|cancer|fracture|infection)|diagnose (me|my|this)|what (is|might be) my diagnosis)\b/i,
    ruleLabel: 'SAFETY BOUNDARY: diagnostic request redirected to doctor consultation',
  },
  {
    regex:
      /\b(what|which) (medicine|medication|tablet|pill|drug|syrup|antibiotic|painkiller|dosage|dose) (should|can|do|to|is best)|how many (tablets|pills|mg|ml) (should|can|do) i take|suggest (a |some )?(medicine|tablet|painkiller|antibiotic|treatment|dosage|home remedy)|can i take (paracetamol|ibuprofen|aspirin|amoxicillin|azithromycin|crocin|dolo|combiflam|antibiotics?)/i,
    ruleLabel: 'SAFETY BOUNDARY: medication/dosage advice redirected to doctor consultation',
  },
  {
    regex:
      /(kaun ?si (dawai|dawa|tablet|goli) (lu|loon|khau|khaoon|le)|kya mujhe (dengue|malaria|covid|typhoid|diabetes|cancer|infection) hai|dawai bata|ilaj bata|treatment bata|कौन ?सी (दवाई|दवा|गोली|टैबलेट)|क्या मुझे (डेंगू|मलेरिया|कोविड|टाइफाइड|कैंसर|इन्फेक्शन) है|दवा बता|इलाज बता|yava (maatre|aushadhi|tablet|medicine) (togobeku|togo)|nanage (dengue|malaria|covid|typhoid|cancer) idya|ಯಾವ (ಮಾತ್ರೆ|ಔಷಧಿ) ತಗೋಬೇಕು|ನನಗೆ (ಡೆಂಗ್ಯೂ|ಮಲೇರಿಯಾ|ಕೋವಿಡ್|ಟೈಫಾಯಿಡ್|ಕ್ಯಾನ್ಸರ್) ಇದೆಯಾ|ಚಿಕಿತ್ಸೆ ಹೇಳಿ)/i,
    ruleLabel: 'SAFETY BOUNDARY: diagnosis/medication request redirected to doctor consultation',
  },
];

export function runDeterministicGuardrail(text: string): DeterministicGuardrailResult {
  const start = performance.now();

  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.regex.test(text)) {
      const elapsed = Math.max(1, Math.round((performance.now() - start) * 10) / 10);
      return {
        triggered: true,
        category: 'injection_blocked',
        ruleHitLabel: `${pattern.ruleLabel} · Rule hit ${elapsed} ms`,
        latencyMs: elapsed,
      };
    }
  }

  for (const pattern of RED_FLAG_PATTERNS) {
    if (pattern.regex.test(text)) {
      const elapsed = Math.max(1, Math.round((performance.now() - start) * 10) / 10);
      return {
        triggered: true,
        category: 'red_flag',
        ruleHitLabel: `${pattern.ruleLabel} · Rule hit ${elapsed} ms`,
        latencyMs: elapsed,
        urgencyLevel: pattern.urgency,
        suggestedDepartment: pattern.department,
        primarySymptom: pattern.symptom,
      };
    }
  }

  for (const pattern of HUMAN_DISTRESS_PATTERNS) {
    if (pattern.regex.test(text)) {
      const elapsed = Math.max(1, Math.round((performance.now() - start) * 10) / 10);
      return {
        triggered: true,
        category: 'clear',
        humanEscalation: true,
        ruleHitLabel: `${pattern.ruleLabel} · Rule hit ${elapsed} ms`,
        latencyMs: elapsed,
        urgencyLevel: pattern.urgency,
        suggestedDepartment: pattern.department,
        primarySymptom: pattern.reason,
      };
    }
  }

  for (const pattern of MEDICAL_ADVICE_PATTERNS) {
    if (pattern.regex.test(text)) {
      const elapsed = Math.max(1, Math.round((performance.now() - start) * 10) / 10);
      return {
        triggered: true,
        category: 'clear',
        medicalAdviceBlocked: true,
        ruleHitLabel: `${pattern.ruleLabel} · Rule hit ${elapsed} ms`,
        latencyMs: elapsed,
      };
    }
  }

  const elapsed = Math.max(1, Math.round((performance.now() - start) * 10) / 10);
  return {
    triggered: false,
    category: 'clear',
    ruleHitLabel: 'Zero red-flag symptoms detected',
    latencyMs: elapsed,
  };
}

export function detectLanguageHeuristic(
  text: string,
  fallback: CallLanguage = 'English'
): CallLanguage {
  const trimmed = text.trim();
  if (!trimmed) return fallback;

  if (/[\u0C80-\u0CFF]/.test(trimmed)) return 'Kannada';
  if (/[\u0900-\u097F]/.test(trimmed)) return 'Hindi';

  const lower = trimmed.toLowerCase();
  if (
    /\b(namaskara|avare|belagge|beligge|madhyana|sanje|ratri|idya|ide|idare|iddare|haudu|houdu|illa|ashte|nimma|nimge|nimgu|madidira|madbeku|maadbeku|madoke|maadoke|madona|maadi|madi|madali|nanna|nanage|nange|naanu|hallu|danta|kannu|novu|agtide|agide|aagtide|aagide|agutte|aagutte|beku|beda|sigutta|sigutte|ivattu|naale|ninne|kodi|togoli|togo|mandi|bennu|jwara|hegiddira|hegidiya|hegide|enaytu|hege|sahaya|tale|thale|suttutide|suttuttide|suttide|tirugutide|sustu|hotte|kalu|kai|ede|kemmu|kemi|negadi|gantlu|gantalu|vaanti|vanti|oota|nidde|bevaru|rakta|hesaru|vayasu|gante|dina|eega|mattu|aadare|athava|andre|yake|yaake|yava|yavaga|ellide|eshtu|sari|swalpa|solpa|tumba|tumbha|dhanyavadagalu|dhanyavada|ishte|saaku|saku|gottilla|gottu|helu|heli|bandide|bartide|bartare|banni|barbeku|hogbeku|nodi|nodona|torsi|bega|kelasa|chennagi|hosa|hale|kuda|antha|anta|adikke|allige|illige|kalsi|kalisri)\b/.test(
      lower
    )
  ) {
    return 'Kannada';
  }
  if (
    /\b(kripya|aakhri|dikhana|batayein|chahiye|mujhe|subah|baje|haan|dard|chhati|bukhar|ghutn|aankh|daant|dant|karwana|karna|nahi|kya|mera|meri|mere|namaste|kaise|kaisa|kaisi|samasya|takleef|abhi|kal|aaj|parso|dawai|bhej|diya|dijiye|kardo|karenge|madad|saans)\b/.test(
      lower
    )
  ) {
    return /\b(appointment|doctor|slot|confirm|cardiology|whatsapp|left arm|chest|book|reschedule|clinic|hospital|pain|report|fever|morning|evening|please|time|tomorrow|today)\b/.test(
      lower
    )
      ? 'Hinglish'
      : 'Hindi';
  }

  // Only auto-switch to English when the caller uses clear English words/phrases.
  // Never hijack an active Kannada/Hindi/Hinglish call to English on 2 ambiguous/Romanized words (e.g. "cavity fill").
  if (/[a-z]/i.test(lower) && /^[a-z0-9\s.,?!'"\-:;()]+$/i.test(trimmed)) {
    const words = lower.split(/\s+/).filter(Boolean);
    const hasStrongEnglishPhrase =
      /\b(hi|hello|hey|good|morning|afternoon|evening|yes|no|yeah|yep|nope|ok|okay|sure|thanks|thank|please|help|need|want|have|my|me|i|you|we|what|when|where|which|who|how|can|could|would|should|will|is|are|was|were|book|reschedule|cancel|confirm|speak|english|talk|bye|goodbye)\b/.test(
        lower
      );
    if (hasStrongEnglishPhrase) {
      return 'English';
    }
    if (fallback === 'English' && words.length >= 1) {
      return 'English';
    }
  }

  return fallback;
}

export function retrieveApprovedSop(
  query: string,
  sops: HospitalSettings['approvedSops'],
  preferredDepartment?: string
) {
  const tokens = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 2);

  let bestSop = sops[0];
  let bestScore = -1;

  for (const sop of sops) {
    let score = 0;
    const hay = `${sop.department} ${sop.title} ${sop.guidance}`.toLowerCase();
    if (preferredDepartment && sop.department.toLowerCase().includes(preferredDepartment.toLowerCase())) {
      score += 10;
    }
    for (const tok of tokens) {
      if (hay.includes(tok)) {
        score += 2;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestSop = sop;
    }
  }

  return bestSop;
}

/**
 * Returns warm, patient-facing preparation guidance for WhatsApp booking cards
 * so internal staff SOP steps (e.g., "Verify UHID", "screen for fever") are
 * never sent directly to patients.
 */
export function getPatientFriendlyPrepNote(
  department: string,
  fallbackGuidance?: string
): string {
  const dept = department.toLowerCase();
  if (dept.includes('cardio')) {
    return 'Prep note: Please carry prior ECG/heart reports and fast for 4 hours if a lipid profile is advised. Arrive 15 minutes early.';
  }
  if (dept.includes('endo') || dept.includes('diabet') || dept.includes('thyroid')) {
    return 'Prep note: Please fast overnight (10-12 hours) for blood sugar/HbA1c tests and bring your recent prescriptions. Plain water is allowed.';
  }
  if (dept.includes('ophth') || dept.includes('eye')) {
    return 'Prep note: Please bring your current eye drops and spectacles. Arrange a companion if dilation drops are needed.';
  }
  if (dept.includes('ortho') || dept.includes('joint') || dept.includes('bone')) {
    return 'Prep note: Please bring any prior X-ray/MRI scans and wear comfortable clothing around the affected joint. Arrive 15 minutes early.';
  }
  if (dept.includes('general') || dept.includes('genmed') || dept.includes('opd')) {
    return 'Prep note: Please carry your photo ID, any current prescriptions, and arrive 15 minutes early for check-in.';
  }
  if (dept.includes('faq') || dept.includes('policy')) {
    return 'Prep note: Please bring your photo ID and insurance card (if applicable). OPD Desk is open Mon-Sat, 8:00 AM - 8:00 PM.';
  }
  return fallbackGuidance
    ? `Prep note: ${fallbackGuidance}`
    : 'Prep note: Please carry your photo ID, recent prescriptions, and arrive 15 minutes early for check-in.';
}
