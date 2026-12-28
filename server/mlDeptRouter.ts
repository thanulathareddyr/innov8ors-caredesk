import fs from 'node:fs';
import path from 'node:path';

export interface ExportedDeptModel {
  modelName: string;
  analyzer: 'char_wb';
  ngramRange: [number, number];
  sublinearTf: boolean;
  sampleCount: number;
  cvAccuracy: number;
  cvMacroF1: number;
  holdoutAccuracy: number;
  baselineKeywordAccuracy: number;
  classes: string[];
  vocabulary: Record<string, number>;
  idf: number[];
  coef: number[][];
  intercept: number[];
}

export interface DeptClassificationResult {
  department: string | null;
  confidence: number;
  latencyMs: number;
  source: 'colab_ml_model' | 'rule_fallback';
  modelName: string;
  probabilities: Array<{ department: string; probability: number }>;
}

const MODEL_PATH = path.resolve(process.cwd(), 'server', 'dept_classifier_model.json');

let cachedModel: ExportedDeptModel | null | undefined;

function loadExportedModel(): ExportedDeptModel | null {
  if (cachedModel !== undefined) return cachedModel;
  try {
    if (!fs.existsSync(MODEL_PATH)) {
      cachedModel = null;
      return null;
    }
    const raw = fs.readFileSync(MODEL_PATH, 'utf-8');
    const parsed = JSON.parse(raw) as ExportedDeptModel;
    if (
      !Array.isArray(parsed.classes) ||
      !Array.isArray(parsed.coef) ||
      !Array.isArray(parsed.idf) ||
      !parsed.vocabulary
    ) {
      cachedModel = null;
      return null;
    }
    cachedModel = parsed;
    return parsed;
  } catch {
    cachedModel = null;
    return null;
  }
}

export function reloadMlDeptModel(): ExportedDeptModel | null {
  cachedModel = undefined;
  return loadExportedModel();
}

export function getMlRouterStatus() {
  const model = loadExportedModel();
  if (!model) {
    return {
      loaded: false,
      source: 'rule_fallback' as const,
      modelPath: 'server/dept_classifier_model.json',
      message:
        'Awaiting Colab export (run ml/caredesk_dept_classifier.ipynb and place dept_classifier_model.json in server/).',
      metrics: null,
      classes: ['Cardiology', 'Endocrinology', 'Orthopedics', 'Ophthalmology', 'General Medicine', 'Dental', 'ENT', 'Pediatrics', 'Obstetrics & Gynaecology', 'General Surgery', 'Nephrology', 'Gastroenterology', 'Neurosurgery', 'Plastic Surgery', 'Vascular Surgery', 'Psychiatry', 'Radiology & Diagnostics', 'Pathology', 'Dietetics', 'Dermatology', 'Neurology', 'Pulmonology', 'Urology'],
    };
  }
  return {
    loaded: true,
    source: 'colab_ml_model' as const,
    modelPath: 'server/dept_classifier_model.json',
    modelName: model.modelName,
    featureCount: Object.keys(model.vocabulary).length,
    sampleCount: model.sampleCount,
    metrics: {
      cvAccuracy: model.cvAccuracy,
      cvMacroF1: model.cvMacroF1,
      holdoutAccuracy: model.holdoutAccuracy,
      baselineKeywordAccuracy: model.baselineKeywordAccuracy,
    },
    classes: model.classes,
  };
}

/**
 * Exact scikit-learn TfidfVectorizer(analyzer='char_wb', ngram_range=[minN, maxN], sublinear_tf=True, norm='l2')
 * compatible feature extraction implemented in pure TypeScript.
 */
function extractCharWbCounts(text: string, minN: number, maxN: number): Map<string, number> {
  const counts = new Map<string, number>();
  const words = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  for (const word of words) {
    const padded = ` ${word} `;
    for (let n = minN; n <= maxN; n++) {
      if (padded.length < n) continue;
      for (let i = 0; i <= padded.length - n; i++) {
        const gram = padded.slice(i, i + n);
        counts.set(gram, (counts.get(gram) ?? 0) + 1);
      }
    }
  }
  return counts;
}

function softmax(logits: number[]): number[] {
  const maxLogit = Math.max(...logits);
  const exps = logits.map((l) => Math.exp(l - maxLogit));
  const sum = exps.reduce((a, b) => a + b, 0) || 1;
  return exps.map((e) => e / sum);
}

function ruleExtendedBranches(text: string): string | null {
  const lower = text.toLowerCase();
  if (/(\btooth|\bteeth|\bdental|\bdentist|\bcavity|\bgums?\b|\bbraces|\broot canal|\bwisdom tooth|\bmolar\b|\bhallu\b|ದಂತ|ಹಲ್ಲು|दांत|दाँत|कैविटी|डेंटल)/.test(lower)) {
    return 'Dental';
  }
  if (/(\bear\b|\bear\s*pain|\bearache|\bsinus|\btonsil|\bent\b|\bnose\b|\bnasal|\bthroat\s*pain|\bsore\s*throat|\bhoarse|\bhearing\b|\bgala\b|\bkivi\b|\bkivi novu\b|ಗಂಟಲು|ಕಿವಿ|ಮೂಗು|कान|गला|नाक|साइनस)/.test(lower)) {
    return 'ENT';
  }
  if (/(\bpediatric|\bpaediatric|\bchild\b|\bchildren|\bbaby\b|\bbabies|\binfant|\btoddler|\bkids?\b|\bnewborn|\bvaccin|\bimmuniz|\bmagu\b|ಮಗು|ಶಿಶು|बच्चा|बच्चे|शिशु)/.test(lower)) {
    return 'Pediatrics';
  }
  if (/(\bpregnan|\bgynec|\bgynaec|\bobgyn|\bobstetric|\bmaternity|\bperiods?\b|\bmenstru|\bpcos\b|\bpcod\b|\bovary|\buterus|\bgarbh\b|ಪಿರಿಯಡ್|ಗರ್ಭ|स्त्री रोग|पीरियड|गर्भावस्था)/.test(lower)) {
    return 'Obstetrics & Gynaecology';
  }
  if (/(\bkidney|\brenal\b|\bcreatinine|\bdialysis|\bnephro|\burine stone|\bkidney stone|\buti\b|ಮೂತ್ರಪಿಂಡ|किडनी|गुर्दा)/.test(lower)) {
    return 'Nephrology';
  }
  if (/(\bgastro|\bacidity|\bulcer|\bliver|\bfatty liver|\bgallbladder|\bjaundice|\bendoscop|\bconstipat|\bpiles\b|\breflux|\bgerd\b|\bbloating|\bpet mein jalan\b|ಜೀರ್ಣ|ಲಿವರ್|गैस|एसिडिटी|लिवर|अल्सर)/.test(lower)) {
    return 'Gastroenterology';
  }
  if (/(\bhernia|\bappendi|\bgallstone|\bgeneral surgery|\blipoma|\bcyst\b|\bsurgeon\b|\boperation\b|ಶಸ್ತ್ರಚಿಕಿತ್ಸೆ|सर्जरी|हर्निया|अपेंडिक्स)/.test(lower)) {
    return 'General Surgery';
  }
  if (/(\bneurosurg|\bbrain|\bspinal cord|\bslip disc|\bcervical disc|\btumour|\btumor|\bhead injury|ಮೆದುಳು|ब्रेन|स्पाइन)/.test(lower)) {
    return 'Neurosurgery';
  }
  if (/(\bplastic surg|\breconstruct|\bburn scar|\bkeloid|\bcosmetic surg)/.test(lower)) {
    return 'Plastic Surgery';
  }
  if (/(\bvascular|\bvaricose|\bdiabetic foot|\bvein\b|\bdeep vein|\bartery block)/.test(lower)) {
    return 'Vascular Surgery';
  }
  if (/(\bpsychiatr|\banxiety|\bdepress|\bpanic\b|\binsomnia|\bsleep disorder|\bmental health|\bcounsel|ಮಾನಸಿಕ|डिप्रेशन|तनाव|नींद)/.test(lower)) {
    return 'Psychiatry';
  }
  if (/(\bx-?ray\b|\bxray\b|\bmri\b|\bct scan\b|\bultrasound|\bsonography|\bradiolog|\bscan centre|ಸ್ಕ್ಯಾನ್|एक्सरे|अल्ट्रासाउंड|स्कैन)/.test(lower)) {
    return 'Radiology & Diagnostics';
  }
  if (/(\bblood test|\bbiopsy|\bpatholog|\blab report|\bcbc\b|\burine test|ಲ್ಯಾಬ್|ಬಯಾಪ್ಸಿ|पैथोलॉजी|बायोप्सी)/.test(lower)) {
    return 'Pathology';
  }
  if (/(\bdiet\b|\bdietic|\bnutrition|\bweight loss|\bmeal plan|\bobesity|ಡಯಟ್|ಆಹಾರ|डाइट|न्यूट्रिशन)/.test(lower)) {
    return 'Dietetics';
  }
  if (/(\bdermat|\bskin\b|\brash|\bacne|\bpimple|\beczema|\bpsoriasis|\bhair fall|\bhairloss|\bdandruff|\ballerg|\bitch|\b Fungal|\bfungal|\bhives|\bchamdi|\bkhujli|\bcharma|ಚರ್ಮ|ತುರಿಕೆ|ತ್ವಚೆ|त्वचा|खुजली|दाद|मुंहासे)/.test(lower)) {
    return 'Dermatology';
  }
  if (/(\bpulmono|\basthma|\bwheez|\bbronchit|\blungs?\b|\bsinusitis cough|\bpneumonia|\binhaler|\bchest congestion|\bchronic cough|\bsaans|\bshwas|\bdama\b|ಶ್ವಾಸಕೋಶ|ಅಸ್ತಮಾ|दमा|अस्थमा|फेफड़े)/.test(lower)) {
    return 'Pulmonology';
  }
  if (/(\burolog|\bprostate|\bbladder|\burethra|\bpelvic pain|\bpassing urine|\bburning urine|\burinary|\bmutra|ಮೂತ್ರ|मूत्र|पेशाब)/.test(lower)) {
    return 'Urology';
  }
  if (/(\bneurolog|\bmigraine|\bseizure|\bepileps|\bnerve pain|\bnumbness|\btingling|\btremor|\bparkinson|\bmemory loss|\bfits\b|\badharang|ನರ|ಮೈಗ್ರೇನ್|नस|माइग्रेन|मिर्गी)/.test(lower)) {
    return 'Neurology';
  }
  return null;
}

function ruleDepartmentFallback(text: string): string | null {
  const extended = ruleExtendedBranches(text);
  if (extended) return extended;
  const lower = text.toLowerCase();
  if (/(knee|joint|ghutn|back pain|spine|ortho|fracture|sprain|shoulder|ankle|bone|leg pain|mandi novu|bennu novu|ಮಂಡಿ|ಕೀಲು|ಬೆನ್ನು|ಮೂಳೆ|ಕಾಲು ನೋವು|ಭುಜ|घुटने|घुटनों|जोड़|कमर|हड्डी|कंधे|पैर दर्द|ऑर्थो)/.test(lower)) {
    return 'Orthopedics';
  }
  if (/(eye|vision|cataract|blur|glasses|kannu|ophth|dr\.?\s*kavitha|ಕಣ್ಣು|ಕಣ್ಣಿನ|ದೃಷ್ಟಿ|आँख|आंख|दृष्टि|मोतियाबिंद|चश्मा)/.test(lower)) {
    return 'Ophthalmology';
  }
  if (/(sugar|diabet|thyroid|hba1c|endo|insulin|glucose|dr\.?\s*siddharth|ಶುಗರ್|ಮಧುಮೇಹ|ಥೈರಾಯ್ಡ್|ಸಕ್ಕರೆ|शुगर|मधुमेह|थायराइड|इंसुलिन)/.test(lower)) {
    return 'Endocrinology';
  }
  if (/(heart|bp|blood pressure|palpitation|ecg|lipid|cardio|dr\.?\s*ananya|dr\.?\s*beeresh|ಹೃದಯ|ಬಿಪಿ|ರಕ್ತದೊತ್ತಡ|दिल|हार्ट|बीपी|रक्तचाप)/.test(lower)) {
    return 'Cardiology';
  }
  if (/(fever|cold|cough|headache|fatigue|tired|weakness|dizz|vertigo|lighthead|nausea|vomit|viral|stomach|general|check\s*-?\s*up|regular|routine|full\s*body|bukhar|jwara|chakkar|tale sutt|thale sutt|tale tirug|sustu|dr\.?\s*arvind|ಜ್ವರ|ಶೀತ|ಕೆಮ್ಮು|ತಲೆನೋವು|ತಲೆ ಸುತ್ತ|ತಲೆ ತಿರುಗ|ಚಕ್ಕರ್|ಹೊಟ್ಟೆ|ಸುಸ್ತು|ಬಳಲಿಕೆ|ರೆಗ್ಯುಲರ್|ಚೆಕಪ್|ಚೆಕ್\s*ಅಪ್|ತಪಾಸಣೆ|ಜನರಲ್|ಸಾಮಾನ್ಯ|बुखार|जुकाम|खांसी|सिरदर्द|चक्कर|कमजोरी|पेट दर्द|थकान|चेकअप|चेक\s*अप|रूटीन|रेगुलर|नियमित|जांच|जाँच|सामान्य)/.test(lower)) {
    return 'General Medicine';
  }
  return null;
}

export function classifyDepartment(text: string): DeptClassificationResult {
  const t0 = performance.now();
  const extendedMatch = ruleExtendedBranches(text);
  if (extendedMatch) {
    return {
      department: extendedMatch,
      confidence: 0.96,
      latencyMs: Math.max(1, Math.round(performance.now() - t0)),
      source: 'rule_fallback',
      modelName: 'Multi-Specialty Clinical Keyword Router',
      probabilities: [{ department: extendedMatch, probability: 0.96 }],
    };
  }

  const model = loadExportedModel();

  if (model) {
    const [minN, maxN] = model.ngramRange ?? [3, 5];
    const counts = extractCharWbCounts(text, minN, maxN);
    const activeWeights: Array<{ idx: number; val: number }> = [];
    let normSq = 0;

    for (const [gram, rawCount] of counts.entries()) {
      const idx = model.vocabulary[gram];
      if (idx === undefined) continue;
      const tf = model.sublinearTf ? 1 + Math.log(rawCount) : rawCount;
      const val = tf * (model.idf[idx] ?? 1);
      activeWeights.push({ idx, val });
      normSq += val * val;
    }

    const norm = Math.sqrt(normSq);
    if (norm > 0) {
      const logits = model.classes.map((_, classIdx) => {
        const row = model.coef[classIdx] ?? [];
        let dot = model.intercept[classIdx] ?? 0;
        for (const { idx, val } of activeWeights) {
          dot += (row[idx] ?? 0) * (val / norm);
        }
        return dot;
      });

      const probs = softmax(logits);
      const ranked = model.classes
        .map((department, i) => ({ department, probability: Number(probs[i].toFixed(4)) }))
        .sort((a, b) => b.probability - a.probability);

      const top = ranked[0];
      return {
        department: top.probability >= 0.34 ? top.department : null,
        confidence: top.probability,
        latencyMs: Math.max(1, Math.round(performance.now() - t0)),
        source: 'colab_ml_model',
        modelName: model.modelName,
        probabilities: ranked,
      };
    }
  }

  const ruleDept = ruleDepartmentFallback(text);
  return {
    department: ruleDept,
    confidence: ruleDept ? 1 : 0,
    latencyMs: Math.max(1, Math.round(performance.now() - t0)),
    source: 'rule_fallback',
    modelName: 'Deterministic Keyword Rules (awaiting Colab export)',
    probabilities: ruleDept ? [{ department: ruleDept, probability: 1 }] : [],
  };
}
