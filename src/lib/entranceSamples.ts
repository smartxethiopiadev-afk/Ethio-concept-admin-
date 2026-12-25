export interface EntranceSampleQuestion {
  id: string;
  grade: 12;
  subject: string;
  stream: 'Natural' | 'Social';
  question_category: 'entrance_12';
  question_type: 'multiple_choice';
  order_index: number;
  question_number: number;
  exam_year: number;
  difficulty: 'easy' | 'medium' | 'hard';
  question_text: string;
  options: {A: string; B: string; C: string; D: string};
  correct_answer: 'A' | 'B' | 'C' | 'D';
  explanation: string;
}

export interface EntranceSubjectSamplePack {
  subject: string;
  stream: 'Natural' | 'Social';
  slug: string;
  hfFolder: string;
  fileName: string;
  hfPath: string;
  questions: EntranceSampleQuestion[];
}

export const ENTRANCE_SUBJECT_SAMPLE_PACKS: EntranceSubjectSamplePack[] = [
  // ---------- NATURAL SCIENCE STREAM ----------
  {
    subject: 'Mathematics',
    stream: 'Natural',
    slug: 'mathematics',
    hfFolder: 'entrance/natural',
    fileName: 'g12_mathematics_entrance.json',
    hfPath: 'entrance/natural/g12_mathematics_entrance.json',
    questions: [
      {
        id: 'ent_nat_math_001',
        grade: 12,
        subject: 'Mathematics',
        stream: 'Natural',
        question_category: 'entrance_12',
        question_type: 'multiple_choice',
        order_index: 1,
        question_number: 1,
        exam_year: 2016,
        difficulty: 'medium',
        question_text: 'What is the derivative of f(x) = 3x² - 4x + 7 with respect to x?',
        options: {A: '6x - 4', B: '3x - 4', C: '6x + 7', D: 'x³ - 2x²'},
        correct_answer: 'A',
        explanation: 'Using the power rule: d/dx(3x²) = 6x, d/dx(-4x) = -4, and d/dx(7) = 0.',
      },
      {
        id: 'ent_nat_math_002',
        grade: 12,
        subject: 'Mathematics',
        stream: 'Natural',
        question_category: 'entrance_12',
        question_type: 'multiple_choice',
        order_index: 2,
        question_number: 2,
        exam_year: 2016,
        difficulty: 'medium',
        question_text: 'Evaluate the definite integral ∫₀² 2x dx.',
        options: {A: '2', B: '4', C: '6', D: '8'},
        correct_answer: 'B',
        explanation: 'The antiderivative of 2x is x². Evaluating from 0 to 2 gives 2² - 0² = 4.',
      },
    ],
  },
  {
    subject: 'Physics',
    stream: 'Natural',
    slug: 'physics',
    hfFolder: 'entrance/natural',
    fileName: 'g12_physics_entrance.json',
    hfPath: 'entrance/natural/g12_physics_entrance.json',
    questions: [
      {
        id: 'ent_nat_phys_001',
        grade: 12,
        subject: 'Physics',
        stream: 'Natural',
        question_category: 'entrance_12',
        question_type: 'multiple_choice',
        order_index: 1,
        question_number: 1,
        exam_year: 2016,
        difficulty: 'medium',
        question_text:
          'A projectile is launched horizontally from a height of 20 m (g = 10 m/s²). How long does it take to hit the ground?',
        options: {A: '1 s', B: '2 s', C: '3 s', D: '4 s'},
        correct_answer: 'B',
        explanation: 'Using h = ½gt²: 20 = 5t², so t² = 4 and t = 2 seconds.',
      },
      {
        id: 'ent_nat_phys_002',
        grade: 12,
        subject: 'Physics',
        stream: 'Natural',
        question_category: 'entrance_12',
        question_type: 'multiple_choice',
        order_index: 2,
        question_number: 2,
        exam_year: 2016,
        difficulty: 'easy',
        question_text: 'What is the SI unit of magnetic flux?',
        options: {A: 'Tesla', B: 'Weber', C: 'Henry', D: 'Newton'},
        correct_answer: 'B',
        explanation: 'Magnetic flux is measured in Webers (Wb), where 1 Wb = 1 T·m².',
      },
    ],
  },
  {
    subject: 'Chemistry',
    stream: 'Natural',
    slug: 'chemistry',
    hfFolder: 'entrance/natural',
    fileName: 'g12_chemistry_entrance.json',
    hfPath: 'entrance/natural/g12_chemistry_entrance.json',
    questions: [
      {
        id: 'ent_nat_chem_001',
        grade: 12,
        subject: 'Chemistry',
        stream: 'Natural',
        question_category: 'entrance_12',
        question_type: 'multiple_choice',
        order_index: 1,
        question_number: 1,
        exam_year: 2016,
        difficulty: 'easy',
        question_text: 'Which of the following is the pH of a neutral aqueous solution at 25°C?',
        options: {A: '0', B: '5', C: '7', D: '14'},
        correct_answer: 'C',
        explanation: 'At 25°C, pure water has [H⁺] = 10⁻⁷ M, giving a neutral pH of 7.',
      },
      {
        id: 'ent_nat_chem_002',
        grade: 12,
        subject: 'Chemistry',
        stream: 'Natural',
        question_category: 'entrance_12',
        question_type: 'multiple_choice',
        order_index: 2,
        question_number: 2,
        exam_year: 2016,
        difficulty: 'medium',
        question_text:
          'In an electrochemical cell, oxidation always takes place at which electrode?',
        options: {A: 'Cathode', B: 'Anode', C: 'Salt bridge', D: 'Electrolyte'},
        correct_answer: 'B',
        explanation: 'Loss of electrons (oxidation) always occurs at the anode in all electrochemical cells.',
      },
    ],
  },
  {
    subject: 'Biology',
    stream: 'Natural',
    slug: 'biology',
    hfFolder: 'entrance/natural',
    fileName: 'g12_biology_entrance.json',
    hfPath: 'entrance/natural/g12_biology_entrance.json',
    questions: [
      {
        id: 'ent_nat_bio_001',
        grade: 12,
        subject: 'Biology',
        stream: 'Natural',
        question_category: 'entrance_12',
        question_type: 'multiple_choice',
        order_index: 1,
        question_number: 1,
        exam_year: 2016,
        difficulty: 'easy',
        question_text: 'Which organelle is responsible for producing most of the cell’s ATP?',
        options: {A: 'Ribosome', B: 'Golgi apparatus', C: 'Mitochondrion', D: 'Lysosome'},
        correct_answer: 'C',
        explanation: 'Mitochondria carry out aerobic cellular respiration to synthesize ATP.',
      },
      {
        id: 'ent_nat_bio_002',
        grade: 12,
        subject: 'Biology',
        stream: 'Natural',
        question_category: 'entrance_12',
        question_type: 'multiple_choice',
        order_index: 2,
        question_number: 2,
        exam_year: 2016,
        difficulty: 'medium',
        question_text: 'In DNA, which nitrogenous base pairs with Adenine?',
        options: {A: 'Guanine', B: 'Cytosine', C: 'Thymine', D: 'Uracil'},
        correct_answer: 'C',
        explanation: 'According to Chargaff’s base-pairing rule in DNA, Adenine pairs with Thymine.',
      },
    ],
  },
  {
    subject: 'English',
    stream: 'Natural',
    slug: 'english',
    hfFolder: 'entrance/natural',
    fileName: 'g12_english_entrance.json',
    hfPath: 'entrance/natural/g12_english_entrance.json',
    questions: [
      {
        id: 'ent_nat_eng_001',
        grade: 12,
        subject: 'English',
        stream: 'Natural',
        question_category: 'entrance_12',
        question_type: 'multiple_choice',
        order_index: 1,
        question_number: 1,
        exam_year: 2016,
        difficulty: 'easy',
        question_text: 'Choose the correct word: "If she ______ earlier, she would have caught the bus."',
        options: {A: 'leaves', B: 'left', C: 'had left', D: 'has left'},
        correct_answer: 'C',
        explanation: 'Type 3 conditional uses "if + past perfect" with "would have + past participle".',
      },
      {
        id: 'ent_nat_eng_002',
        grade: 12,
        subject: 'English',
        stream: 'Natural',
        question_category: 'entrance_12',
        question_type: 'multiple_choice',
        order_index: 2,
        question_number: 2,
        exam_year: 2016,
        difficulty: 'medium',
        question_text: 'Which word is closest in meaning to "resilient"?',
        options: {A: 'Fragile', B: 'Adaptable', C: 'Careless', D: 'Silent'},
        correct_answer: 'B',
        explanation: '"Resilient" means able to recover quickly and adapt to difficult conditions.',
      },
    ],
  },
  {
    subject: 'Aptitude / SAT',
    stream: 'Natural',
    slug: 'aptitude',
    hfFolder: 'entrance/natural',
    fileName: 'g12_aptitude_entrance.json',
    hfPath: 'entrance/natural/g12_aptitude_entrance.json',
    questions: [
      {
        id: 'ent_nat_apt_001',
        grade: 12,
        subject: 'Aptitude / SAT',
        stream: 'Natural',
        question_category: 'entrance_12',
        question_type: 'multiple_choice',
        order_index: 1,
        question_number: 1,
        exam_year: 2016,
        difficulty: 'medium',
        question_text: 'What comes next in the number sequence: 3, 6, 12, 24, ___?',
        options: {A: '36', B: '42', C: '48', D: '54'},
        correct_answer: 'C',
        explanation: 'Each term is multiplied by 2: 24 × 2 = 48.',
      },
      {
        id: 'ent_nat_apt_002',
        grade: 12,
        subject: 'Aptitude / SAT',
        stream: 'Natural',
        question_category: 'entrance_12',
        question_type: 'multiple_choice',
        order_index: 2,
        question_number: 2,
        exam_year: 2016,
        difficulty: 'easy',
        question_text: 'BOOK is to READING as FORK is to ______.',
        options: {A: 'Cooking', B: 'Eating', C: 'Cutting', D: 'Writing'},
        correct_answer: 'B',
        explanation: 'A book is used for reading; a fork is used for eating.',
      },
    ],
  },
  {
    subject: 'Agriculture',
    stream: 'Natural',
    slug: 'agriculture',
    hfFolder: 'entrance/natural',
    fileName: 'g12_agriculture_entrance.json',
    hfPath: 'entrance/natural/g12_agriculture_entrance.json',
    questions: [
      {
        id: 'ent_nat_agr_001',
        grade: 12,
        subject: 'Agriculture',
        stream: 'Natural',
        question_category: 'entrance_12',
        question_type: 'multiple_choice',
        order_index: 1,
        question_number: 1,
        exam_year: 2016,
        difficulty: 'easy',
        question_text:
          'Which soil conservation method involves plowing across the slope of the land?',
        options: {
          A: 'Contour plowing',
          B: 'Overgrazing',
          C: 'Deforestation',
          D: 'Monocropping',
        },
        correct_answer: 'A',
        explanation: 'Contour plowing follows the natural elevation lines to slow water runoff and reduce erosion.',
      },
      {
        id: 'ent_nat_agr_002',
        grade: 12,
        subject: 'Agriculture',
        stream: 'Natural',
        question_category: 'entrance_12',
        question_type: 'multiple_choice',
        order_index: 2,
        question_number: 2,
        exam_year: 2016,
        difficulty: 'medium',
        question_text: 'Which cereal crop is Ethiopia’s most famous indigenous staple grain?',
        options: {A: 'Wheat', B: 'Teff', C: 'Rice', D: 'Oats'},
        correct_answer: 'B',
        explanation: 'Teff (Eragrostis tef) originated in Ethiopia and is used to make injera.',
      },
    ],
  },
  {
    subject: 'ICT',
    stream: 'Natural',
    slug: 'ict',
    hfFolder: 'entrance/natural',
    fileName: 'g12_ict_entrance.json',
    hfPath: 'entrance/natural/g12_ict_entrance.json',
    questions: [
      {
        id: 'ent_nat_ict_001',
        grade: 12,
        subject: 'ICT',
        stream: 'Natural',
        question_category: 'entrance_12',
        question_type: 'multiple_choice',
        order_index: 1,
        question_number: 1,
        exam_year: 2016,
        difficulty: 'easy',
        question_text: 'Which SQL command is used to retrieve data from a database table?',
        options: {A: 'INSERT', B: 'DELETE', C: 'SELECT', D: 'UPDATE'},
        correct_answer: 'C',
        explanation: 'SELECT queries and retrieves rows from one or more tables in SQL.',
      },
      {
        id: 'ent_nat_ict_002',
        grade: 12,
        subject: 'ICT',
        stream: 'Natural',
        question_category: 'entrance_12',
        question_type: 'multiple_choice',
        order_index: 2,
        question_number: 2,
        exam_year: 2016,
        difficulty: 'medium',
        question_text: 'What does IoT stand for in emerging technologies?',
        options: {
          A: 'Internet of Things',
          B: 'Input of Technology',
          C: 'Index of Transfers',
          D: 'Internal Operating Tool',
        },
        correct_answer: 'A',
        explanation: 'IoT refers to the Internet of Things — interconnected physical devices exchanging data.',
      },
    ],
  },

  // ---------- SOCIAL SCIENCE STREAM ----------
  {
    subject: 'Economics',
    stream: 'Social',
    slug: 'economics',
    hfFolder: 'entrance/social',
    fileName: 'g12_economics_entrance.json',
    hfPath: 'entrance/social/g12_economics_entrance.json',
    questions: [
      {
        id: 'ent_soc_econ_001',
        grade: 12,
        subject: 'Economics',
        stream: 'Social',
        question_category: 'entrance_12',
        question_type: 'multiple_choice',
        order_index: 1,
        question_number: 1,
        exam_year: 2016,
        difficulty: 'easy',
        question_text:
          'According to the law of demand, when the price of a normal good rises (ceteris paribus), quantity demanded:',
        options: {A: 'Increases', B: 'Decreases', C: 'Stays constant', D: 'Doubles'},
        correct_answer: 'B',
        explanation: 'Price and quantity demanded move inversely when other factors remain constant.',
      },
      {
        id: 'ent_soc_econ_002',
        grade: 12,
        subject: 'Economics',
        stream: 'Social',
        question_category: 'entrance_12',
        question_type: 'multiple_choice',
        order_index: 2,
        question_number: 2,
        exam_year: 2016,
        difficulty: 'medium',
        question_text:
          'Which macroeconomic indicator measures the total market value of all final goods and services produced inside a country in one year?',
        options: {A: 'CPI', B: 'GDP', C: 'Inflation rate', D: 'Exchange rate'},
        correct_answer: 'B',
        explanation: 'Gross Domestic Product (GDP) measures total domestic final output in a given period.',
      },
    ],
  },
  {
    subject: 'History',
    stream: 'Social',
    slug: 'history',
    hfFolder: 'entrance/social',
    fileName: 'g12_history_entrance.json',
    hfPath: 'entrance/social/g12_history_entrance.json',
    questions: [
      {
        id: 'ent_soc_hist_001',
        grade: 12,
        subject: 'History',
        stream: 'Social',
        question_category: 'entrance_12',
        question_type: 'multiple_choice',
        order_index: 1,
        question_number: 1,
        exam_year: 2016,
        difficulty: 'easy',
        question_text: 'In which year did the historic Battle of Adwa take place?',
        options: {A: '1889', B: '1896', C: '1935', D: '1941'},
        correct_answer: 'B',
        explanation: 'Ethiopian forces defeated the invading Italian army at Adwa on March 1, 1896.',
      },
      {
        id: 'ent_soc_hist_002',
        grade: 12,
        subject: 'History',
        stream: 'Social',
        question_category: 'entrance_12',
        question_type: 'multiple_choice',
        order_index: 2,
        question_number: 2,
        exam_year: 2016,
        difficulty: 'medium',
        question_text:
          'Which organization preceded the African Union and was founded in Addis Ababa in 1963?',
        options: {A: 'IGAD', B: 'COMESA', C: 'OAU', D: 'ECOWAS'},
        correct_answer: 'C',
        explanation: 'The Organization of African Unity (OAU) was established in Addis Ababa on May 25, 1963.',
      },
    ],
  },
  {
    subject: 'Geography',
    stream: 'Social',
    slug: 'geography',
    hfFolder: 'entrance/social',
    fileName: 'g12_geography_entrance.json',
    hfPath: 'entrance/social/g12_geography_entrance.json',
    questions: [
      {
        id: 'ent_soc_geo_001',
        grade: 12,
        subject: 'Geography',
        stream: 'Social',
        question_category: 'entrance_12',
        question_type: 'multiple_choice',
        order_index: 1,
        question_number: 1,
        exam_year: 2016,
        difficulty: 'easy',
        question_text: 'Which is the highest mountain peak in Ethiopia?',
        options: {A: 'Mount Batu', B: 'Ras Dashen', C: 'Mount Chilalo', D: 'Mount Guna'},
        correct_answer: 'B',
        explanation: 'Ras Dashen in the Simien Mountains is the highest peak in Ethiopia at about 4,550 m.',
      },
      {
        id: 'ent_soc_geo_002',
        grade: 12,
        subject: 'Geography',
        stream: 'Social',
        question_category: 'entrance_12',
        question_type: 'multiple_choice',
        order_index: 2,
        question_number: 2,
        exam_year: 2016,
        difficulty: 'medium',
        question_text: 'Which river basin covers the largest area in Ethiopia?',
        options: {A: 'Awash Basin', B: 'Abay (Blue Nile) Basin', C: 'Wabi Shebelle Basin', D: 'Baro-Akobo Basin'},
        correct_answer: 'C',
        explanation: 'The Wabi Shebelle Basin is the largest by total drainage area in Ethiopia.',
      },
    ],
  },
  {
    subject: 'Civics',
    stream: 'Social',
    slug: 'civics',
    hfFolder: 'entrance/social',
    fileName: 'g12_civics_entrance.json',
    hfPath: 'entrance/social/g12_civics_entrance.json',
    questions: [
      {
        id: 'ent_soc_civ_001',
        grade: 12,
        subject: 'Civics',
        stream: 'Social',
        question_category: 'entrance_12',
        question_type: 'multiple_choice',
        order_index: 1,
        question_number: 1,
        exam_year: 2016,
        difficulty: 'easy',
        question_text:
          'Which principle means that all citizens, including government leaders, are subject to the law?',
        options: {A: 'Rule of law', B: 'Federalism', C: 'Patriotism', D: 'Diplomacy'},
        correct_answer: 'A',
        explanation: 'The rule of law guarantees equality before the law and prevents arbitrary power.',
      },
      {
        id: 'ent_soc_civ_002',
        grade: 12,
        subject: 'Civics',
        stream: 'Social',
        question_category: 'entrance_12',
        question_type: 'multiple_choice',
        order_index: 2,
        question_number: 2,
        exam_year: 2016,
        difficulty: 'medium',
        question_text: 'Which feature is essential to good governance?',
        options: {A: 'Secrecy', B: 'Accountability', C: 'Corruption', D: 'Favoritism'},
        correct_answer: 'B',
        explanation: 'Accountability requires public officials to answer for their decisions and actions.',
      },
    ],
  },
];

export const ENTRANCE_HF_FOLDER_TREE = `dataset-repo/
├── entrance/
│   ├── natural/
│   │   ├── g12_mathematics_entrance.json   (2 sample Qs)
│   │   ├── g12_physics_entrance.json       (2 sample Qs)
│   │   ├── g12_chemistry_entrance.json     (2 sample Qs)
│   │   ├── g12_biology_entrance.json       (2 sample Qs)
│   │   ├── g12_english_entrance.json       (2 sample Qs)
│   │   ├── g12_aptitude_entrance.json      (2 sample Qs)
│   │   ├── g12_agriculture_entrance.json   (2 sample Qs)
│   │   └── g12_ict_entrance.json           (2 sample Qs)
│   └── social/
│       ├── g12_economics_entrance.json     (2 sample Qs)
│       ├── g12_history_entrance.json       (2 sample Qs)
│       ├── g12_geography_entrance.json     (2 sample Qs)
│       └── g12_civics_entrance.json        (2 sample Qs)
└── questions/
    └── g{9-12}_{subject}_u{unit}_questions.json  (Practice Quizzes)`;

export function buildEntranceSubjectSampleJson(pack: EntranceSubjectSamplePack): string {
  return JSON.stringify(
    {
      metadata: {
        content_type: 'entrance_json',
        grade: 12,
        stream: pack.stream,
        subject: pack.subject,
        question_category: 'entrance_12',
        hf_folder: pack.hfFolder,
        hf_path: pack.hfPath,
        total: pack.questions.length,
        source: 'Ethio Concept Admin',
      },
      // Top-level "questions" key is directly read by Flutter entrance_exam_service.dart
      questions: pack.questions,
    },
    null,
    2
  );
}

export function buildAllEntranceSubjectsSampleJson(): string {
  const allQuestions = ENTRANCE_SUBJECT_SAMPLE_PACKS.flatMap((p) => p.questions);
  return JSON.stringify(
    {
      metadata: {
        content_type: 'entrance_json',
        grade: 12,
        question_category: 'entrance_12',
        subjects_count: ENTRANCE_SUBJECT_SAMPLE_PACKS.length,
        samples_per_subject: 2,
        total: allQuestions.length,
        hf_structure: ENTRANCE_SUBJECT_SAMPLE_PACKS.map((p) => ({
          subject: p.subject,
          stream: p.stream,
          hf_path: p.hfPath,
          question_count: p.questions.length,
        })),
      },
      questions: allQuestions,
    },
    null,
    2
  );
}
