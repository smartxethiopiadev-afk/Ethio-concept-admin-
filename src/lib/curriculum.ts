export interface CurriculumUnitDef {
  id: string;
  grade: number;
  unitNumber: number;
  enUnit: string;
  enDesc: string;
}

export const CURRICULUM_SUBJECTS: readonly string[] = [
  'Mathematics',
  'Physics',
  'Chemistry',
  'Biology',
  'English',
  'Economics',
  'History',
  'Geography',
  'Citizenship',
  'Information Technology',
  'Agriculture',
  'Amharic',
  'Aptitude / SAT',
];

export const OFFICIAL_CURRICULUM_SUBJECTS: readonly string[] = [
  'Mathematics',
  'Biology',
  'Physics',
  'Chemistry',
  'History',
  'Economics',
  'Geography',
  'Citizenship',
  'English',
  'Information Technology',
  'Agriculture',
];

export const STREAM_OPTIONS = [
  {value: 'General', label: 'General (Natural & Social)'},
  {value: 'Natural', label: 'Natural Science'},
  {value: 'Social', label: 'Social Science'},
] as const;

export const TOTAL_UNITS_PER_SUBJECT = 10;

export const STANDARD_UNIT_NUMBERS: readonly number[] = [
  1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
];

function u(
  id: string,
  grade: number,
  unitNumber: number,
  enUnit: string,
  enDesc: string
): CurriculumUnitDef {
  return {id, grade, unitNumber, enUnit, enDesc};
}

/**
 * Exact Ethiopian Secondary Curriculum units matching mobile app `curriculum_units.dart`.
 * Unit counts differ per Grade and Subject:
 * - Mathematics: G9=9, G10=7, G11=8, G12=5
 * - Biology: G9=6, G10=6, G11=6, G12=6
 * - Physics: G9=7, G10=6, G11=7, G12=5
 * - Chemistry: G9=5, G10=6, G11=6, G12=5
 * - History: G9=9, G10=9, G11=9, G12=9
 * - Economics: G9=8, G10=8, G11=7, G12=8
 * - Geography: G9=8, G10=8, G11=8, G12=8
 * - Citizenship (Civics): G9=8, G10=8 (Grades 9-10 only)
 * - English: G9=10, G10=10, G11=10, G12=10
 * - Information Technology (IT/ICT): G9=6, G10=6, G11=6, G12=6
 * - Agriculture: G11=16, G12=17 (Grades 11-12 only)
 */
export const CURRICULUM_CATALOG: Record<string, Record<number, CurriculumUnitDef[]>> = {
  Mathematics: {
    9: [
      u('math_u1', 9, 1, 'Unit 1: Further on Sets', 'Set operations, Venn diagrams, Cartesian products, and applications.'),
      u('math_u2', 9, 2, 'Unit 2: The Number System', 'Rational and irrational numbers, real numbers, roots, and exponents.'),
      u('math_u3', 9, 3, 'Unit 3: Solving Equations', 'Linear and quadratic equations, system of linear equations in two variables.'),
      u('math_u4', 9, 4, 'Unit 4: Solving Inequalities', 'Linear inequalities in one and two variables, systems of linear inequalities.'),
      u('math_u5', 9, 5, 'Unit 5: Introduction to Trigonometry', 'Trigonometric ratios (sine, cosine, tangent), special angles, and right triangles.'),
      u('math_u6', 9, 6, 'Unit 6: Regular Polygons', 'Interior and exterior angles, properties, perimeters, and areas of regular polygons.'),
      u('math_u7', 9, 7, 'Unit 7: Congruency and Similarity', 'Congruent and similar triangles, conditions of congruency and similarity, theorems.'),
      u('math_u8', 9, 8, 'Unit 8: Vectors in Two Dimensions', 'Vector representation, addition, subtraction, scalar multiplication, and magnitude.'),
      u('math_u9', 9, 9, 'Unit 9: Statistics and Probability', 'Data organization, frequency distribution, central tendency measures, and basic probability.'),
    ],
    10: [
      u('math_u1', 10, 1, 'Unit 1: Relations and Functions', 'Relations, domain and range, inverse relations, function notation, and graphs.'),
      u('math_u2', 10, 2, 'Unit 2: Polynomial Functions', 'Operations on polynomials, remainder theorem, factor theorem, roots, and graphing.'),
      u('math_u3', 10, 3, 'Unit 3: Exponential and Logarithmic Functions', 'Laws of exponents and logarithms, graphs of exponential and logarithmic functions.'),
      u('math_u4', 10, 4, 'Unit 4: Trigonometric Functions', 'Radian measures, unit circle, trigonometric graphs, identities, and equations.'),
      u('math_u5', 10, 5, 'Unit 5: Circles', 'Properties of chords, tangents, secants, angles subtended by arcs, and cyclic quadrilaterals.'),
      u('math_u6', 10, 6, 'Unit 6: Solid Figures', 'Surface areas and volumes of prisms, pyramids, cylinders, cones, and spheres.'),
      u('math_u7', 10, 7, 'Unit 7: Coordinate Geometry', 'Distance formula, midpoint, equations of straight lines, parallel and perpendicular slopes.'),
    ],
    11: [
      u('math_u1', 11, 1, 'Unit 1: Relations and Functions', 'Types of relations, inverse relations, types of functions, composition, and graphing.'),
      u('math_u2', 11, 2, 'Unit 2: Rational Expressions and Rational Functions', 'Rational expressions, operations, rational equations and inequalities, and graphing rational functions.'),
      u('math_u3', 11, 3, 'Unit 3: Matrices', 'Matrix concepts, operations, special types of matrices, row operations, and linear systems.'),
      u('math_u4', 11, 4, 'Unit 4: Determinants and Their Properties', "Evaluating determinants, minors and cofactors, properties, and Cramer's Rule."),
      u('math_u5', 11, 5, 'Unit 5: Vectors', 'Vector representation, scalar and cross products, and applications in geometry and physics.'),
      u('math_u6', 11, 6, 'Unit 6: Transformation of the Plane', 'Translations, reflections, rotations, symmetry, and geometric transformations.'),
      u('math_u7', 11, 7, 'Unit 7: Statistics', 'Types of data, grouped data presentation, graphical interpretation, and measures of central tendency.'),
      u('math_u8', 11, 8, 'Unit 8: Probability', 'Counting principles, permutations, combinations, binomial theorem, and probability of events.'),
    ],
    12: [
      u('math_u1', 12, 1, 'Unit 1: Sequence and Series', 'Arithmetic and geometric sequences and series, sigma notation, and applications.'),
      u('math_u2', 12, 2, 'Unit 2: Introduction to Calculus', 'Limits, continuity, rates of change, derivatives, and basic integration concepts.'),
      u('math_u3', 12, 3, 'Unit 3: Statistics', 'Probability distributions, measures of variation, and statistical analysis.'),
      u('math_u4', 12, 4, 'Unit 4: Introduction to Linear Programming', 'Linear inequalities, feasible regions, objective functions, and optimization problems.'),
      u('math_u5', 12, 5, 'Unit 5: Mathematical Applications in Business', 'Simple and compound interest, annuities, depreciation, and financial mathematics.'),
    ],
  },

  Biology: {
    9: [
      u('bio_u1', 9, 1, 'Unit 1: Introduction to Biology', 'The study of life, scientific methods, biological equipment, and microscopy.'),
      u('bio_u2', 9, 2, 'Unit 2: Characteristics and Classification of Organisms', 'Principles of classification, taxonomy, kingdoms, and domains of life.'),
      u('bio_u3', 9, 3, 'Unit 3: Cells', 'Cell theory, cell structure, organelles, prokaryotic and eukaryotic cells.'),
      u('bio_u4', 9, 4, 'Unit 4: Reproduction', 'Asexual and sexual reproduction mechanisms in plants and animals.'),
      u('bio_u5', 9, 5, 'Unit 5: Human Health, Nutrition, and Disease', 'Balanced diets, nutrient deficiency, communicable and non-communicable diseases.'),
      u('bio_u6', 9, 6, 'Unit 6: Ecology', 'Ecosystem components, biotic and abiotic factors, food chains, webs, and nutrient cycles.'),
    ],
    10: [
      u('bio_u1', 10, 1, 'Unit 1: Sub-fields of Biology', 'Branches of biology, biotechnology, molecular biology, and applied sciences.'),
      u('bio_u2', 10, 2, 'Unit 2: Plants', 'Plant morphology, anatomy, photosynthesis, transpiration, and economic importance.'),
      u('bio_u3', 10, 3, 'Unit 3: Biochemical Molecules', 'Carbohydrates, lipids, proteins, nucleic acids, vitamins, and minerals.'),
      u('bio_u4', 10, 4, 'Unit 4: Cell Reproduction', 'Cell cycle, mitosis, meiosis, gametogenesis, and chromosomal inheritance.'),
      u('bio_u5', 10, 5, 'Unit 5: Human Biology', 'Human organ systems: nervous system, endocrine glands, sense organs, and homeostasis.'),
      u('bio_u6', 10, 6, 'Unit 6: Ecological Interaction', 'Symbiosis, predation, competition, energy flow, and biodiversity conservation.'),
    ],
    11: [
      u('bio_u1', 11, 1, 'Unit 1: Biology and Technology', 'Application of biological principles in technology, medicine, and agriculture.'),
      u('bio_u2', 11, 2, 'Unit 2: Characteristics of Animals', 'Animal kingdom classification, invertebrates, vertebrates, and comparative anatomy.'),
      u('bio_u3', 11, 3, 'Unit 3: Enzymes', 'Enzyme structure, mechanism of action, enzyme kinetics, and factors affecting rates.'),
      u('bio_u4', 11, 4, 'Unit 4: Genetics', 'Mendelian genetics, monohybrid and dihybrid crosses, sex determination, and mutations.'),
      u('bio_u5', 11, 5, 'Unit 5: The Human Body Systems', 'Digestive, circulatory, respiratory, excretory, and immune systems physiology.'),
      u('bio_u6', 11, 6, 'Unit 6: Population and Natural Resources', 'Population ecology, human demographic trends, renewable and non-renewable resources.'),
    ],
    12: [
      u('bio_u1', 12, 1, 'Unit 1: Application of Biology', 'Recombinant DNA technology, genetic engineering, cloning, GMOs, and bioethics.'),
      u('bio_u2', 12, 2, 'Unit 2: Microorganisms', 'Bacteria, viruses, fungi, protozoa, microbial genetics, and pathogen management.'),
      u('bio_u3', 12, 3, 'Unit 3: Energy Transformation', 'Cellular respiration, glycolysis, citric acid cycle, electron transport chain, and ATP synthesis.'),
      u('bio_u4', 12, 4, 'Unit 4: Evolution', 'Theories of evolution, natural selection, evidence of evolution, speciation, and human evolution.'),
      u('bio_u5', 12, 5, 'Unit 5: Human Body System', 'Advanced nervous system integration, hormone regulation, immunology, and reproductive biology.'),
      u('bio_u6', 12, 6, 'Unit 6: Climate Change', 'Greenhouse gases, global warming causes, impacts on ecosystems, mitigation and adaptation strategies.'),
    ],
  },

  Physics: {
    9: [
      u('phys_u1', 9, 1, 'Unit 1: Physics and Human Society', 'Role of physics in daily life, technological advancement, and scientific ethics.'),
      u('phys_u2', 9, 2, 'Unit 2: Physical Quantities', 'Fundamental and derived units, SI system, scalar and vector quantities, and measurement.'),
      u('phys_u3', 9, 3, 'Unit 3: Motion in a Straight Line', 'Position, displacement, speed, velocity, acceleration, and motion graphs.'),
      u('phys_u4', 9, 4, 'Unit 4: Force, Work, Energy, and Power', "Newton's laws of motion, concept of work, kinetic and potential energy, and power calculation."),
      u('phys_u5', 9, 5, 'Unit 5: Simple Machines', 'Mechanical advantage, velocity ratio, efficiency, levers, pulleys, and inclined planes.'),
      u('phys_u6', 9, 6, 'Unit 6: Mechanical Oscillation and Sound Wave', 'Periodic motion, simple pendulum, wave properties, sound propagation, and pitch.'),
      u('phys_u7', 9, 7, 'Unit 7: Temperature and Thermometer', 'Thermal equilibrium, temperature scales (Celsius, Kelvin, Fahrenheit), and thermal expansion.'),
    ],
    10: [
      u('phys_u1', 10, 1, 'Unit 1: Vector Quantities', 'Vectors in two dimensions, vector resolution into components, and vector addition.'),
      u('phys_u2', 10, 2, 'Unit 2: Uniformly Accelerated Motion', 'Kinematics equations, free fall under gravity, and projectile motion trajectories.'),
      u('phys_u3', 10, 3, 'Unit 3: Elasticity and Static Equilibrium of Rigid Body', "Hooke's law, stress, strain, Young's modulus, torque, and static equilibrium conditions."),
      u('phys_u4', 10, 4, 'Unit 4: Static and Current Electricity', "Electrostatic forces, Coulomb's law, electric current, Ohm's law, resistance, and DC circuits."),
      u('phys_u5', 10, 5, 'Unit 5: Magnetism', 'Magnetic fields, magnetic forces on charges and currents, and electromagnetism.'),
      u('phys_u6', 10, 6, 'Unit 6: Electromagnetic Waves and Geometrical Optics', 'Electromagnetic spectrum, reflection, refraction, lenses, mirrors, and optical instruments.'),
    ],
    11: [
      u('phys_u1', 11, 1, 'Unit 1: Physics and Human Society', 'Role of physics communities, knowledge creation, and applications across disciplines.'),
      u('phys_u2', 11, 2, 'Unit 2: Vectors', 'Vector properties, graphical and algebraic operations, and applications in kinematics and dynamics.'),
      u('phys_u3', 11, 3, 'Unit 3: Motion in One and Two Dimensions', "Displacement, velocity, acceleration, Newton's laws, and two-dimensional/projectile motion."),
      u('phys_u4', 11, 4, 'Unit 4: Dynamics', 'Force, work, energy, momentum, and dynamics of physical systems.'),
      u('phys_u5', 11, 5, 'Unit 5: Heat Conduction and Calorimetry', 'Heat, temperature, thermal energy transfer, heat conduction, and calorimetry.'),
      u('phys_u6', 11, 6, 'Unit 6: Electrostatics and Electric Circuits', "Electric charge, electric fields, electric potential, current, resistance, and Ohm's law."),
      u('phys_u7', 11, 7, 'Unit 7: Nuclear Physics', 'Nuclear structure, radioactivity, nuclear reactions, and nuclear physics applications.'),
    ],
    12: [
      u('phys_u1', 12, 1, 'Unit 1: Application of Physics in Other Fields', 'Links between physics and other sciences, engineering, medicine, defense, and communication.'),
      u('phys_u2', 12, 2, 'Unit 2: Two-Dimensional Motion', 'Projectile motion, rotational motion and dynamics, planetary motion, and universal gravitation.'),
      u('phys_u3', 12, 3, 'Unit 3: Fluid Mechanics', "Fluid statics, pressure in fluids, Archimedes' principle, fluid flow, and high-pressure safety."),
      u('phys_u4', 12, 4, 'Unit 4: Electromagnetism', 'Magnets, magnetic fields, electromagnetic induction, transformers, and communication/power systems.'),
      u('phys_u5', 12, 5, 'Unit 5: Basics of Electronics', 'Semiconductors, diodes, rectification, transistors, integrated circuits, and logic gates.'),
    ],
  },

  Chemistry: {
    9: [
      u('chem_u1', 9, 1, 'Unit 1: Chemistry and Its Importance', 'Definition, branches of chemistry, and applications in industry, agriculture, and medicine.'),
      u('chem_u2', 9, 2, 'Unit 2: Measurements and Scientific Methods', 'Laboratory safety, scientific measurements, significant figures, and unit conversions.'),
      u('chem_u3', 9, 3, 'Unit 3: Structure of the Atom', 'Subatomic particles (protons, neutrons, electrons), atomic models, and electron arrangement.'),
      u('chem_u4', 9, 4, 'Unit 4: Periodic Classification of Elements', 'Modern periodic table, periods, groups, periodic trends (atomic size, ionization energy).'),
      u('chem_u5', 9, 5, 'Unit 5: Chemical Bonding', 'Ionic bonding, covalent bonding, metallic bonding, and Lewis structures of molecules.'),
    ],
    10: [
      u('chem_u1', 10, 1, 'Unit 1: Chemical Reactions and Stoichiometry', 'Types of reactions, balancing equations, mole concept, stoichiometry, and limiting reactants.'),
      u('chem_u2', 10, 2, 'Unit 2: Solutions', 'Solutes, solvents, solubility, concentration units (molarity, mass %), and colligative properties.'),
      u('chem_u3', 10, 3, 'Unit 3: Important Inorganic Compounds', 'Oxides, acids, bases, salts, pH scale, neutralization, and industrial uses.'),
      u('chem_u4', 10, 4, 'Unit 4: Energy Changes and Electro-Chemistry', 'Exothermic and endothermic reactions, enthalpy, redox reactions, galvanic cells, and electrolysis.'),
      u('chem_u5', 10, 5, 'Unit 5: Metals and Non-Metals', 'Physical and chemical properties of metals, extraction metallurgy, alloys, and non-metals.'),
      u('chem_u6', 10, 6, 'Unit 6: Hydrocarbons and Their Natural Sources', 'Alkanes, alkenes, alkynes, nomenclature, petroleum refining, fractional distillation, and uses.'),
    ],
    11: [
      u('chem_u1', 11, 1, 'Unit 1: Atomic Structure And Periodic Properties Of The Elements', 'Quantum mechanical model, quantum numbers, electronic configurations, and periodic trends.'),
      u('chem_u2', 11, 2, 'Unit 2: Chemical Bonding', 'Valence bond theory, hybridization, molecular geometry (VSEPR), and intermolecular forces.'),
      u('chem_u3', 11, 3, 'Unit 3: Physical State Of Matter', 'Kinetic molecular theory, ideal gas laws, real gas deviations, liquid state, and crystal solids.'),
      u('chem_u4', 11, 4, 'Unit 4: Chemical Kinetics', 'Rates of reaction, rate laws, order of reaction, Arrhenius equation, and catalysis.'),
      u('chem_u5', 11, 5, 'Unit 5: Chemical Equilibrium', "Equilibrium constant (Kc, Kp), Le Chatelier's principle, acid-base equilibria, and solubility product (Ksp)."),
      u('chem_u6', 11, 6, 'Unit 6: Some Important Oxygen-containing Organic Compounds', 'Alcohols, phenols, ethers, aldehydes, ketones, carboxylic acids, and esters.'),
    ],
    12: [
      u('chem_u1', 12, 1, 'Unit 1: Acid-Base Equilibrium', 'Acid-base concepts, ionic equilibria of weak acids and bases, pH/pOH, buffers, hydrolysis, and titrations.'),
      u('chem_u2', 12, 2, 'Unit 2: Electrochemistry', "Redox reactions, electrochemical cells, electrolysis, Faraday's laws, and industrial applications."),
      u('chem_u3', 12, 3, 'Unit 3: Industrial Chemistry', 'Natural resources, raw materials, industrial chemical processes, and Ethiopian manufacturing industries.'),
      u('chem_u4', 12, 4, 'Unit 4: Polymers', 'Polymers, polymerization reactions, polymer classification, and properties.'),
      u('chem_u5', 12, 5, 'Unit 5: Introduction To Environmental Chemistry', 'Environmental components and cycles, air/water/land pollution, and green chemistry principles.'),
    ],
  },

  History: {
    9: [
      u('hist_u1', 9, 1, 'Unit 1: The Discipline of History and Human Evolution', 'Nature and sources of history, human origin, and early stone age tools in East Africa.'),
      u('hist_u2', 9, 2, 'Unit 2: Ancient World Civilizations up to c. 500 AD', 'Ancient civilizations of Egypt, Mesopotamia, Indus Valley, China, Greece, and Rome.'),
      u('hist_u3', 9, 3, 'Unit 3: Peoples and States in Ethiopia and the Horn to the End of 13th Century', "Punt, Da'amat, Aksumite kingdom, Zagwe dynasty, trade routes, and religion."),
      u('hist_u4', 9, 4, 'Unit 4: The Middle Ages and Early Modern World, c. 500–1750s', 'Feudalism in Europe, Islamic caliphates, Ottoman empire, Renaissance, and voyages.'),
      u('hist_u5', 9, 5, 'Unit 5: Peoples and States of Africa to 1500', 'Ancient African states: Ghana, Mali, Songhai, Great Zimbabwe, and Swahili city-states.'),
      u('hist_u6', 9, 6, 'Unit 6: Africa and the Outside World 1500–1880s', 'Transatlantic slave trade, European commercial expansion, and early colonial contacts.'),
      u('hist_u7', 9, 7, 'Unit 7: States, Principalities, Population Movements & Interactions in Ethiopia, 13th to Mid-16th C.', 'Solomonic dynasty restoration, Muslim sultanates (Ifat, Adal), and territorial interactions.'),
      u('hist_u8', 9, 8, 'Unit 8: Political, Social, and Economic Processes in Ethiopia, Mid-16th to Mid-19th C.', 'Oromo population movement, Gadaa system, Gondar period, and Zemene Mesafint.'),
      u('hist_u9', 9, 9, 'Unit 9: The Age of Revolutions, 1750s–1815', 'Industrial Revolution, American Revolution, French Revolution, and Napoleonic era.'),
    ],
    10: [
      u('hist_u1', 10, 1, 'Unit 1: Development of Capitalism and Nationalism 1815-1914', 'Industrial capitalism, unification of Italy and Germany, and European imperial expansion.'),
      u('hist_u2', 10, 2, 'Unit 2: Africa & the Colonial Experience (1880s -1960s)', 'Scramble for Africa, Berlin Conference, colonial administrative policies, and resistance.'),
      u('hist_u3', 10, 3, 'Unit 3: Social, Economic & Political Developments in Ethiopia mid-19th C. to 1941', 'Territorial reunification, Battle of Adwa, early modernization, and resistance to occupation.'),
      u('hist_u4', 10, 4, 'Unit 4: Society and Politics in the Age of World Wars 1914-1945', 'Causes and consequences of World Wars I and II, Russian Revolution, League of Nations, and fascism.'),
      u('hist_u5', 10, 5, 'Unit 5: Global and Regional Developments Since 1945', 'UN formation, Cold War rivalry, Asian conflicts, Non-Aligned Movement, and regional developments.'),
      u('hist_u6', 10, 6, 'Unit 6: Ethiopia: Internal Developments and External Influences from 1941 to 1991', 'Post-liberation reforms, imperial rule, 1974 revolution, Derg regime, and regional conflicts.'),
      u('hist_u7', 10, 7, 'Unit 7: Africa Since 1960', 'Independence movements, economic struggles, political trends, and contemporary issues in Africa.'),
      u('hist_u8', 10, 8, 'Unit 8: Post-1991 Developments in Ethiopia', 'Transitional Government, FDRE federalism, Nile hydro-politics, and development challenges.'),
      u('hist_u9', 10, 9, 'Unit 9: Indigenous Knowledge and Heritages of Ethiopia', 'Characteristics and role of indigenous knowledge systems and cultural/natural heritages in Ethiopia.'),
    ],
    11: [
      u('hist_u1', 11, 1, 'Unit 1: History, Historiography, And Human Evolution', 'Nature of history, historiography, hominid evolution in Africa, and early human development.'),
      u('hist_u2', 11, 2, 'Unit 2: Major Spots Of Ancient World Civilizations Up To C. 500 A.D.', 'Ancient civilizations of Africa, Asia, and the Mediterranean up to c. 500 AD.'),
      u('hist_u3', 11, 3, 'Unit 3: Peoples, States And Historical Processes In Ethiopia And The Horn To The End Of The 13th Century', 'Early states, Aksumite kingdom, Zagwe dynasty, trade, and historical processes in the Horn.'),
      u('hist_u4', 11, 4, 'Unit 4: The Middle Ages And Early Modern World, C. 500 AD-1789', 'Medieval Europe, Islamic world, Ottoman expansion, Renaissance, Reformation, and early modern shifts.'),
      u('hist_u5', 11, 5, 'Unit 5: Peoples And States Of Africa To 1500', 'West, North, Central, East, and Southern African states and trade networks up to 1500.'),
      u('hist_u6', 11, 6, 'Unit 6: Africa And The Outside World: 1500-1880', 'Transatlantic and Indian Ocean trade, slave trade impacts, and early external contacts.'),
      u('hist_u7', 11, 7, 'Unit 7: States, Principalities, Population Movements And Interactions In Ethiopia', 'Medieval Solomonic state, sultanates, population movements, and regional interactions.'),
      u('hist_u8', 11, 8, 'Unit 8: Political, Social, And Economic Processes In Ethiopia, Mid 16th To Mid-19th Century', 'Oromo population movement, Gadaa system, Gondarine period, and Zemene Mesafint.'),
      u('hist_u9', 11, 9, 'Unit 9: The Age Of Revolutions, 1789 To 1815', 'French Revolution, Napoleonic era, Industrial Revolution, and Atlantic revolution impacts.'),
    ],
    12: [
      u('hist_u1', 12, 1, 'Unit 1: Development of Capitalism and Nationalism from 1815 to 1914', 'Industrialization, 19th-century nationalism, unification of Italy and Germany, and imperialism.'),
      u('hist_u2', 12, 2, 'Unit 2: Africa and the Colonial Experience (1880s – 1960s)', 'Scramble for Africa, colonial administration, economic exploitation, and African resistance.'),
      u('hist_u3', 12, 3, 'Unit 3: Social, Economic, and Political Developments in Ethiopia, Mid, 19th C. to 1941', 'State consolidation, modernization, Battle of Adwa, Italo-Ethiopian War, and patriotic resistance.'),
      u('hist_u4', 12, 4, 'Unit 4: Society and Politics in the Age of World Wars, 1914 - 1945', 'World Wars I and II, Russian Revolution, interwar economic crises, and totalitarian regimes.'),
      u('hist_u5', 12, 5, 'Unit 5: Global and Regional Developments Since 1945', 'United Nations, Cold War dynamics, decolonization in Asia and Africa, and regional orders.'),
      u('hist_u6', 12, 6, 'Unit 6: Ethiopia: Internal Developments and External Influences from 1941 to 1991', 'Imperial restoration, socio-political movements, 1974 revolution, Derg era, and fall in 1991.'),
      u('hist_u7', 12, 7, 'Unit 7: Africa since the 1960s', 'Post-independence states, Pan-Africanism, OAU/AU, economic challenges, and governance.'),
      u('hist_u8', 12, 8, 'Unit 8: Post-1991 Developments in Ethiopia', 'Transitional period, constitutional developments, socio-economic changes, and peacekeeping.'),
      u('hist_u9', 12, 9, 'Unit 9: Indigenous Knowledge Systems and Heritages of Ethiopia', 'Indigenous knowledge systems, relationship with development, and Ethiopian heritage preservation.'),
    ],
  },

  Economics: {
    9: [
      u('econ_u1', 9, 1, 'Unit 1: Introducing Economics', 'Definition, nature, micro vs macroeconomics, and economic methodology.'),
      u('econ_u2', 9, 2, 'Unit 2: The Basic Economic Problems and Economic Systems', 'Scarcity, choice, opportunity cost, PPF, traditional, command, and market economies.'),
      u('econ_u3', 9, 3, 'Unit 3: Economic Resources and Markets', 'Factors of production, circular flow of income, and market structures overview.'),
      u('econ_u4', 9, 4, 'Unit 4: Introduction to Demand and Supply', 'Law of demand, law of supply, demand/supply schedules, and market equilibrium.'),
      u('econ_u5', 9, 5, 'Unit 5: Introduction to Production and Cost', 'Production function, short run vs long run, total, average, and marginal costs.'),
      u('econ_u6', 9, 6, 'Unit 6: Introduction to Money', 'Barter system, evolution of money, functions of money, and banking services.'),
      u('econ_u7', 9, 7, 'Unit 7: Introduction to Macroeconomics', 'National income concepts, inflation, unemployment, and fiscal policy basics.'),
      u('econ_u8', 9, 8, 'Unit 8: Basic Entrepreneurship', 'Characteristics of entrepreneurs, business planning, and startup management.'),
    ],
    10: [
      u('econ_u1', 10, 1, 'Unit 1: Theory of Consumer Behaviour', 'Cardinal and ordinal utility approaches, diminishing marginal utility, and indifference curves.'),
      u('econ_u2', 10, 2, 'Unit 2: Theories of Demand and Supply', 'Price elasticity of demand/supply, cross elasticity, and price ceilings/floors.'),
      u('econ_u3', 10, 3, 'Unit 3: Theories of Production and Cost', 'Law of diminishing returns, returns to scale, and short-run/long-run cost curves.'),
      u('econ_u4', 10, 4, 'Unit 4: Market Structure', 'Perfect competition, monopoly, monopolistic competition, and oligopoly.'),
      u('econ_u5', 10, 5, 'Unit 5: Banking and Finance', 'Commercial banks, central bank functions, monetary policy instruments, and fintech.'),
      u('econ_u6', 10, 6, 'Unit 6: Economic Growth', 'Indicators of economic growth, GDP growth rates, and determinants of sustained growth.'),
      u('econ_u7', 10, 7, 'Unit 7: The Ethiopian Economy', 'Agricultural sector, industrialization, services, foreign trade, and development strategies.'),
      u('econ_u8', 10, 8, 'Unit 8: Business Startups and Innovation', 'Startup ideation, micro-finance access, business marketing, and innovation.'),
    ],
    11: [
      u('econ_u1', 11, 1, 'Unit 1: Theory Of Consumer Behavior And Demand', 'Consumer optimization, indifference curves, budget lines, and demand curve derivation.'),
      u('econ_u2', 11, 2, 'Unit 2: Market Structure And The Decision Of Firms', 'Perfect competition, monopoly, monopolistic competition, oligopoly, pricing, and output decisions.'),
      u('econ_u3', 11, 3, 'Unit 3: National Income Accounting', 'GDP, GNP, NNP measurement methods, real vs nominal GDP, deflators, and price indices.'),
      u('econ_u4', 11, 4, 'Unit 4: Consumption, Saving And Investment', 'Determinants of consumption, saving, and investment, and macroeconomic relationships.'),
      u('econ_u5', 11, 5, 'Unit 5: Trade And Finance', 'Domestic and international trade theories, trade policies, balance of payments, and exchange rates.'),
      u('econ_u6', 11, 6, 'Unit 6: Economic Development', 'Economic growth vs development, productivity, HDI, sustainability, and MDGs/SDGs.'),
      u('econ_u7', 11, 7, 'Unit 7: Main Sectors, Sectorial Policies And Strategies Of Ethiopia', 'Agricultural, industrial, and service sector policies, challenges, and strategies in Ethiopia.'),
    ],
    12: [
      u('econ_u1', 12, 1, 'Unit 1: The Fundamental Concepts Of Macroeconomics', 'Scope of macroeconomics, growth, inflation, unemployment, business cycles, and schools of thought.'),
      u('econ_u2', 12, 2, 'Unit 2: Aggregate Demand And Aggregate Supply Analysis', 'Aggregate demand and aggregate supply curves, shift factors, and macroeconomic equilibrium.'),
      u('econ_u3', 12, 3, 'Unit 3: Market Failure And Consumer Protection', 'Public goods, externalities, asymmetric information, market remedies, and consumer protection.'),
      u('econ_u4', 12, 4, 'Unit 4: Macroeconomic Policy Instruments', 'Fiscal, monetary, income, and foreign exchange policy tools and economic impacts.'),
      u('econ_u5', 12, 5, 'Unit 5: Tax Theory And Practice', "Tax principles, objectives, classifications, tax equity, and Ethiopia's tax structure."),
      u('econ_u6', 12, 6, 'Unit 6: Poverty And Inequality', 'Measurement of poverty and inequality, global/regional trends, indigenous knowledge, and Ethiopia.'),
      u('econ_u7', 12, 7, 'Unit 7: Macroeconomic Reforms In Ethiopia', 'Historical development objectives, home-grown economic reforms, and fiscal decentralization.'),
      u('econ_u8', 12, 8, 'Unit 8: Economy, Environment And Climate Change', 'Economy-environment linkages, global warming, climate impacts, green economy, and green growth.'),
    ],
  },

  Geography: {
    9: [
      u('geo_u1', 9, 1, 'Unit 1: Geological History and Topography of Ethiopia', 'Geological eras, rock formation, physiographic divisions of Ethiopia, and landforms.'),
      u('geo_u2', 9, 2, 'Unit 2: Climate of Ethiopia', 'Controls of weather and climate in Ethiopia, traditional agro-climatic zones, and rainfall.'),
      u('geo_u3', 9, 3, 'Unit 3: Natural Resource Base of Ethiopia', 'Drainage basins, river systems, lakes, soils, natural vegetation, and wildlife in Ethiopia.'),
      u('geo_u4', 9, 4, 'Unit 4: Population and Demographic Characteristics of Ethiopia', 'Population size, growth rates, spatial distribution, demographic structure, and migration.'),
      u('geo_u5', 9, 5, 'Unit 5: Major Economic and Cultural Activities in Ethiopia', 'Agriculture, manufacturing industry, transport, communication, and tourism in Ethiopia.'),
      u('geo_u6', 9, 6, 'Unit 6: Human–Natural Environment Interactions in Ethiopia', 'Deforestation, soil erosion, land degradation, water management, and conservation.'),
      u('geo_u7', 9, 7, 'Unit 7: Contemporary Geographic Issues and Public Concerns in Ethiopia', 'Rapid urbanization, food insecurity, climate change impacts, and natural disasters.'),
      u('geo_u8', 9, 8, 'Unit 8: Geographic Inquiry Skills and Techniques', 'Map reading skills, scales, grid references, relief representation, and field surveys.'),
    ],
    10: [
      u('geo_u1', 10, 1, 'Unit 1: Land-forms Of Africa', 'Geological structure of Africa, plateaus, East African rift valley, mountains, and basins.'),
      u('geo_u2', 10, 2, 'Unit 2: Climate Of Africa', 'Factors affecting African climate, ITCZ, planetary winds, and climatic classification.'),
      u('geo_u3', 10, 3, 'Unit 3: Natural Resource Base Of Africa', 'Major river systems, lakes, soils, mineral wealth, tropical forests, and wildlife.'),
      u('geo_u4', 10, 4, 'Unit 4: Population of Africa', 'Population dynamics, fertility, mortality, urbanization, and migration trends across Africa.'),
      u('geo_u5', 10, 5, 'Unit 5: Major Economic and Cultural Activities of Africa', 'African agriculture systems, mining, manufacturing sector, trade, and cultural heritage.'),
      u('geo_u6', 10, 6, 'Unit 6: Human – Natural Environment Interactions', 'Environmental degradation, desertification, drought, famine, and environmental management.'),
      u('geo_u7', 10, 7, 'Unit 7: Geographic Issues And Public Concerns In Africa', 'Climate vulnerability, refugee crises, cross-border resource conflicts, and development.'),
      u('geo_u8', 10, 8, 'Unit 8: Geospatial Information And Data Processing', 'Remote sensing fundamentals, GPS positioning, GIS data structures, and digital mapping.'),
    ],
    11: [
      u('geo_u1', 11, 1, 'Unit 1: Formation of the Continents', 'Continental drift theory, plate tectonics, geological timescale, and supercontinents.'),
      u('geo_u2', 11, 2, 'Unit 2: Climate Classification and Climate Regions of Our World', 'Köppen climate classification, global wind circulation, world climate regions, and indigenous classification.'),
      u('geo_u3', 11, 3, 'Unit 3: Natural Resources and Conflicts Over Resources', 'Resource depletion, land/water management, transboundary rivers, and resource conflicts.'),
      u('geo_u4', 11, 4, 'Unit 4: Global Population Dynamics and Challenges', 'World population trends, demographic challenges, urbanization, and global migration.'),
      u('geo_u5', 11, 5, 'Unit 5: Geography and Economic Development', 'Geographic factors in development, landlocked economies, trade patterns, and regional development.'),
      u('geo_u6', 11, 6, 'Unit 6: Major Global Environmental Changes', 'Biodiversity loss, ozone depletion, global warming, conservation, and environmental agreements.'),
      u('geo_u7', 11, 7, 'Unit 7: Geographic Information System', 'GIS architecture, spatial and attribute data, coordinate systems, map overlaying, and queries.'),
      u('geo_u8', 11, 8, 'Unit 8: Geo-spatial Information and Data Processing', 'Topographic relief representation, spatial data processing, and GIS mapping tools.'),
    ],
    12: [
      u('geo_u1', 12, 1, 'Unit 1: Major Geological Processes Associated with Plate Tectonics', 'Continental drift, plate tectonics, plate boundaries, and associated geological processes.'),
      u('geo_u2', 12, 2, 'Unit 2: Climate Change', 'Global climate change trends, natural and human causes, impacts, adaptation, and green economy.'),
      u('geo_u3', 12, 3, 'Unit 3: Management of Conflict Over Resources', 'Sustainable development, resource policies, natural resource governance, and conflict resolution.'),
      u('geo_u4', 12, 4, 'Unit 4: Population Policies, Programs and the Environment', 'Population theories, population policies, socio-economic development, and environmental health.'),
      u('geo_u5', 12, 5, 'Unit 5: Challenges of Economic Development', 'Poverty dimensions, globalization impacts, regional disparities, governance, and health crises.'),
      u('geo_u6', 12, 6, 'Unit 6: Solutions to Environmental and Sustainability Problems', 'Environmental challenges, sustainability strategies, environmental education, and indigenous practices.'),
      u('geo_u7', 12, 7, 'Unit 7: Contemporary Global Geographic Issues and Public Concerns', 'Climate change, desertification, drought, famine, and global policy responses.'),
      u('geo_u8', 12, 8, 'Unit 8: Geographical Enquiry and Map Making', 'Fundamentals of geographic research, GIS data, and map making using GIS.'),
    ],
  },

  Citizenship: {
    9: [
      u('civ_g9_u1', 9, 1, 'Unit 1: Ethical Values', 'Ethical principles, moral values, integrity, and ethical decision-making in society.'),
      u('civ_g9_u2', 9, 2, 'Unit 2: The Culture of Using Digital Technology', 'Digital citizenship, online etiquette, safe usage, and media literacy.'),
      u('civ_g9_u3', 9, 3, 'Unit 3: Constitution and Constitutionalism', 'Supremacy of the constitution, constitutional development, and rule of law in Ethiopia.'),
      u('civ_g9_u4', 9, 4, 'Unit 4: Understanding Indigenous Knowledge', 'Traditional wisdom, indigenous heritage, preservation of cultural values and innovations.'),
      u('civ_g9_u5', 9, 5, 'Unit 5: Multiculturalism in Ethiopia', 'Cultural diversity, ethnic harmony, mutual respect, and inclusive national identity.'),
      u('civ_g9_u6', 9, 6, 'Unit 6: National Unity Through Diversity', 'Building strong unity while celebrating diversity, federalism, and shared values.'),
      u('civ_g9_u7', 9, 7, 'Unit 7: Problem-Solving Skills', 'Critical thinking, constructive dialogue, peaceful conflict handling, and civic cooperation.'),
      u('civ_g9_u8', 9, 8, 'Unit 8: Ethiopia’s Foreign Relations in East Africa', 'Regional cooperation, diplomacy, IGAD, trade, and peaceful coexistence in the Horn of Africa.'),
    ],
    10: [
      u('civ_g10_u1', 10, 1, 'Unit 1: Democracy And Democratization', 'Democratic principles, democratic institutions, civic participation, and elections.'),
      u('civ_g10_u2', 10, 2, 'Unit 2: Citizens In The Digital Technology Age', 'Cyber responsibility, digital rights, ethical digital communication, and combating misinformation.'),
      u('civ_g10_u3', 10, 3, 'Unit 3: Understanding Good Governance', 'Transparency, accountability, rule of law, responsiveness, and anti-corruption.'),
      u('civ_g10_u4', 10, 4, 'Unit 4: Peace And Indigenous Conflict Resolution Mechanisms', 'Peace building, community mediation, traditional dispute resolution, and reconciliation.'),
      u('civ_g10_u5', 10, 5, 'Unit 5: Federalism In Ethiopia', 'Federal state structure, division of powers, intergovernmental relations, and unity in diversity.'),
      u('civ_g10_u6', 10, 6, 'Unit 6: Human Rights', 'Universal human rights declarations, constitutional protections, rights of vulnerable groups.'),
      u('civ_g10_u7', 10, 7, 'Unit 7: Patriotism', 'National devotion, civic sacrifice, protecting public property, and national development.'),
      u('civ_g10_u8', 10, 8, 'Unit 8: Globalization And Global Issues', 'Global economic integration, international relations, climate cooperation, and global citizenship.'),
    ],
  },

  English: {
    9: [
      u('eng_g9_u1', 9, 1, 'Unit 1: Living in Urban Areas', 'Urban life, city infrastructure, reading comprehension, vocabulary and grammar.'),
      u('eng_g9_u2', 9, 2, 'Unit 2: Study Skills', 'Effective study strategies, time management, note-taking, and vocabulary acquisition.'),
      u('eng_g9_u3', 9, 3, 'Unit 3: Traffic Accident', 'Road safety awareness, accident causes, prevention, dialogue and conditional sentences.'),
      u('eng_g9_u4', 9, 4, 'Unit 4: National Parks', 'Ethiopian wildlife, conservation, descriptive writing, and passive voice structures.'),
      u('eng_g9_u5', 9, 5, 'Unit 5: Horticulture', 'Gardening, vegetable and fruit production, agricultural vocabulary, and writing reports.'),
      u('eng_g9_u6', 9, 6, 'Unit 6: Poverty in Ethiopia', 'Economic challenges, poverty reduction initiatives, cause and effect essay writing.'),
      u('eng_g9_u7', 9, 7, 'Unit 7: Community Services', 'Volunteerism, civic engagement, helping others, modal verbs and speech acts.'),
      u('eng_g9_u8', 9, 8, 'Unit 8: Communicable Diseases', 'Health education, prevention of infectious diseases, hygiene and medical vocabulary.'),
      u('eng_g9_u9', 9, 9, 'Unit 9: Fairness and Equity', 'Social justice, equality in opportunity, argumentative writing and debate skills.'),
      u('eng_g9_u10', 9, 10, 'Unit 10: The Internet', 'Digital connectivity, online research, cyber safety, future tenses and technology terms.'),
    ],
    10: [
      u('eng_g10_u1', 10, 1, 'Unit 1: Population Growth', 'Demographic trends, challenges of rapid growth, population policy and data interpretation.'),
      u('eng_g10_u2', 10, 2, 'Unit 2: Travel Behaviors', 'Transportation modes, travel habits, tourism, narratives and past tense masteries.'),
      u('eng_g10_u3', 10, 3, 'Unit 3: Punctuality', 'Time discipline, workplace productivity, proverbs, idioms and expressive speech.'),
      u('eng_g10_u4', 10, 4, 'Unit 4: Tourist Attractions', 'Historical and natural heritage in Ethiopia, promotional writing, and adjectives.'),
      u('eng_g10_u5', 10, 5, 'Unit 5: Honey Processing', 'Apiculture, traditional and modern beekeeping, procedural writing and process description.'),
      u('eng_g10_u6', 10, 6, 'Unit 6: Migration', 'Rural-urban and international migration, causes, social impacts, and discussion.'),
      u('eng_g10_u7', 10, 7, 'Unit 7: Branding Ethiopia and National Identity', 'National heritage, coffee culture, cultural diplomacy, and persuasive presentations.'),
      u('eng_g10_u8', 10, 8, 'Unit 8: The Healing Power of Plants', 'Traditional herbal medicine, botany, scientific reading, and passive structures.'),
      u('eng_g10_u9', 10, 9, 'Unit 9: Multilingualism', 'Linguistic diversity, advantages of bilingualism, cognitive benefits and culture.'),
      u('eng_g10_u10', 10, 10, 'Unit 10: Digital vs. Satellite Television', 'Broadcasting media evolution, digital transition, contrast essays and vocabulary.'),
    ],
    11: [
      u('eng_g11_u1', 11, 1, 'Unit 1: Environmental Hazards', 'Pollution, deforestation, ecosystem degradation, expository writing and advanced grammar.'),
      u('eng_g11_u2', 11, 2, 'Unit 2: Civilization', 'Ancient and modern civilizations, historical evolution, culture and academic synthesis.'),
      u('eng_g11_u3', 11, 3, 'Unit 3: Causes of Road Traffic Accidents', 'Driver behavior, mechanical issues, road infrastructure, cause-effect analysis.'),
      u('eng_g11_u4', 11, 4, 'Unit 4: People and Natural Resources', 'Resource exploitation vs sustainability, conservation stewardship, argumentative discourse.'),
      u('eng_g11_u5', 11, 5, 'Unit 5: Irrigation', 'Agricultural irrigation schemes, water security, modern agronomy, and technical vocabulary.'),
      u('eng_g11_u6', 11, 6, 'Unit 6: Global Warming', 'Greenhouse gases, climate changes, carbon footprints, scientific essays and solutions.'),
      u('eng_g11_u7', 11, 7, 'Unit 7: Patriotism', 'Civic responsibility, service to nation, heroism, speeches and figurative language.'),
      u('eng_g11_u8', 11, 8, 'Unit 8: Efficiency of Health Services', 'Healthcare delivery, public hospitals, community health workers, quality analysis.'),
      u('eng_g11_u9', 11, 9, 'Unit 9: Indigenous Conflict Resolution', 'Traditional mediation, elders councils, restorative justice, narrative writing.'),
      u('eng_g11_u10', 11, 10, 'Unit 10: Artificial Intelligence', 'Machine learning, automation, future workforce, ethics of AI, and debate topics.'),
    ],
    12: [
      u('eng_g12_u1', 12, 1, 'Unit 1: Sustainable Development', 'SDGs, green growth, sustainable economic policies, critical academic synthesis.'),
      u('eng_g12_u2', 12, 2, 'Unit 2: Time Management', 'Productivity techniques, prioritization, goal setting, professional communication.'),
      u('eng_g12_u3', 12, 3, 'Unit 3: Evidence on Traffic Accident', 'Accident statistics, legal evidence, forensic reports, evaluative essays and data logic.'),
      u('eng_g12_u4', 12, 4, 'Unit 4: Natural Resource Management', 'Water, mineral and forest governance, environmental law, national asset preservation.'),
      u('eng_g12_u5', 12, 5, 'Unit 5: Mechanized Agriculture', 'Tractors, combine harvesters, precision agriculture, agro-industry transformation.'),
      u('eng_g12_u6', 12, 6, 'Unit 6: Green Economies', 'Renewable energy, clean technologies, climate-resilient economy in Ethiopia.'),
      u('eng_g12_u7', 12, 7, 'Unit 7: National Pride', 'Ethiopian sovereignty, Adwa victory, ancient civilization heritage, patriotic writing.'),
      u('eng_g12_u8', 12, 8, 'Unit 8: Telemedicine', 'Remote healthcare, digital consultations, health informatics, future medical careers.'),
      u('eng_g12_u9', 12, 9, 'Unit 9: Conflict Management', 'Negotiation tactics, international diplomacy, mediation, peacebuilding frameworks.'),
      u('eng_g12_u10', 12, 10, 'Unit 10: Robotics', 'Automation, robotic applications in surgery/industry, sensors, future innovation.'),
    ],
  },

  'Information Technology': {
    9: [
      u('it_g9_u1', 9, 1, 'Unit 1: Organization Of Files', 'File systems, directory hierarchies, file extensions, storage management, and data organization.'),
      u('it_g9_u2', 9, 2, 'Unit 2: Computer Network', 'Network fundamentals, topologies, transmission media, LAN/WAN concepts, and internet sharing.'),
      u('it_g9_u3', 9, 3, 'Unit 3: Application Software', 'Word processors, spreadsheets, presentation software, utility tools, and practical productivity.'),
      u('it_g9_u4', 9, 4, 'Unit 4: Image Processing And Multimedia', 'Digital graphic editing, resolution, multimedia formats (audio/video), and creative design.'),
      u('it_g9_u5', 9, 5, 'Unit 5: Information And Computer Security', 'Cyber threats, malware, antivirus protection, password policies, and digital safety ethics.'),
      u('it_g9_u6', 9, 6, 'Unit 6: Fundamentals Of Programming', 'Algorithm design, flowcharts, variables, conditional logic, loops, and problem solving.'),
    ],
    10: [
      u('it_g10_u1', 10, 1, 'Unit 1: Organization Of Files', 'File types, extensions, storage drives, directory structures, file conversion, backup, recovery, and compression.'),
      u('it_g10_u2', 10, 2, 'Unit 2: Computer Network', 'Network media, telecommunications, mobile/cellular/satellite networks, and internet protocols.'),
      u('it_g10_u3', 10, 3, 'Unit 3: Application Software', 'Word processing, spreadsheets, presentation software, and practical productivity tools.'),
      u('it_g10_u4', 10, 4, 'Unit 4: Image Processing And Multimedia', 'Digital image editing, multimedia concepts, graphics, audio, and video basics.'),
      u('it_g10_u5', 10, 5, 'Unit 5: Information And Computer Security', 'Information security threats, risks, and mitigation strategies for computer systems.'),
      u('it_g10_u6', 10, 6, 'Unit 6: Fundamentals Of Programming', 'Algorithms, programming fundamentals, problem solving, and structured coding basics.'),
    ],
    11: [
      u('it_g11_u1', 11, 1, 'Unit 1: Information Systems and Its Applications', 'Data, information, knowledge, wisdom; IS components; and applications in e-government, e-banking, and e-learning.'),
      u('it_g11_u2', 11, 2, 'Unit 2: Emerging Technologies', 'Artificial intelligence, augmented reality, virtual reality, and data science.'),
      u('it_g11_u3', 11, 3, 'Unit 3: Database Management', 'Data management approaches, data models, and relational databases using Microsoft Access.'),
      u('it_g11_u4', 11, 4, 'Unit 4: Web Development', 'World Wide Web, website design, and HTML basics including links, tables, and lists.'),
      u('it_g11_u5', 11, 5, 'Unit 5: Hardware Troubleshooting and Preventive Maintenance', 'Hardware troubleshooting techniques and preventive maintenance practices.'),
      u('it_g11_u6', 11, 6, 'Unit 6: Fundamentals of Programming', 'Programming languages and fundamentals of Python programming.'),
    ],
    12: [
      u('it_g12_u1', 12, 1, 'Unit 1: Information Systems and Their Applications', 'Ethical, legal, social, environmental, and health issues; intellectual property; digital identity; and collaboration.'),
      u('it_g12_u2', 12, 2, 'Unit 2: Emerging Technologies', 'Big data, cloud computing, fog computing, and the Internet of Things (IoT).'),
      u('it_g12_u3', 12, 3, 'Unit 3: Database Management System', 'Relational database management systems and database manipulation using SQL.'),
      u('it_g12_u4', 12, 4, 'Unit 4: Web Authoring', 'Web authoring with XML and web publishing concepts.'),
      u('it_g12_u5', 12, 5, 'Unit 5: Maintenance and Troubleshooting', 'Software installation/uninstallation, software troubleshooting, system optimization, and network troubleshooting.'),
      u('it_g12_u6', 12, 6, 'Unit 6: Fundamentals of Programming', 'Program flow controls, syntax, comments, interpreter, and testing/debugging in Python.'),
    ],
  },

  Agriculture: {
    11: [
      u('agr_g11_u1', 11, 1, 'Unit 1: Introduction to Crop Production', 'Key terms, origin and domestication of crops, classification, cropping systems, and indigenous knowledge.'),
      u('agr_g11_u2', 11, 2, 'Unit 2: Field Crops Production and Management', 'Production and management of cereal and pulse crops across Ethiopian agro-ecologies.'),
      u('agr_g11_u3', 11, 3, 'Unit 3: Industrial Crops Production and Management', 'Production and management of oil, fiber, and sugar crops and their economic significance.'),
      u('agr_g11_u4', 11, 4, 'Unit 4: Introduction to Farm Animals', 'Farm animal species, economic importance, and production constraints in Ethiopia.'),
      u('agr_g11_u5', 11, 5, 'Unit 5: Animal Feeds and Feeding Practices', 'Feed resource classification, nutrient requirements, feed conservation, and feeding practices.'),
      u('agr_g11_u6', 11, 6, 'Unit 6: Animal Genetics and Breeding Practices', 'Principles of animal genetics, breed improvement, reproductive technologies, and record keeping.'),
      u('agr_g11_u7', 11, 7, 'Unit 7: Farm Animals Housing', 'Importance of housing, housing structures, site selection, and animal welfare guidelines.'),
      u('agr_g11_u8', 11, 8, 'Unit 8: Basic Animal Health and Disease Control', 'Major livestock diseases, parasite management, disease prevention, and control measures.'),
      u('agr_g11_u9', 11, 9, 'Unit 9: Dairy Cattle Production and Management', 'Dairy breeds, feeding, milk production and processing, housing, health, and profitability.'),
      u('agr_g11_u10', 11, 10, 'Unit 10: Introduction to Natural Resources', 'Types and importance of natural resources and causes/consequences of degradation.'),
      u('agr_g11_u11', 11, 11, 'Unit 11: Management of Natural Resources', 'Sustainable management of soil, water, forests, and wildlife, including indigenous knowledge.'),
      u('agr_g11_u12', 11, 12, 'Unit 12: Concepts of Biodiversity', 'Biodiversity scope, values, services, threats, and conservation efforts in Ethiopia.'),
      u('agr_g11_u13', 11, 13, 'Unit 13: Climate Change Adaptation and Mitigation', 'Climate change causes, agricultural impacts, adaptation/mitigation strategies, and indigenous approaches.'),
      u('agr_g11_u14', 11, 14, 'Unit 14: Mechanized Farming', 'Mechanized farming concepts, farm tools, equipment usage, and modernization of agriculture.'),
      u('agr_g11_u15', 11, 15, 'Unit 15: Introduction to Human Nutrition', 'Basic nutrition terms, nutrient functions, food groups, nutrition security, and agriculture-nutrition links.'),
      u('agr_g11_u16', 11, 16, 'Unit 16: Diversified Food Production and Consumption', 'Diversified food production, dietary strategies, nutrient enrichment, and nutrition-sensitive agriculture.'),
    ],
    12: [
      u('agr_g12_u1', 12, 1, 'Unit 1: Vegetable Crops Production and Management', 'Classification, importance, problems and prospects, environmental factors, production systems, and management.'),
      u('agr_g12_u2', 12, 2, 'Unit 2: Fruit Crops Production and Management', 'Classification, propagation, nursery management, orchard techniques, post-harvest handling, and floriculture.'),
      u('agr_g12_u3', 12, 3, 'Unit 3: Root and Tuber Crops Production and Management', 'Classification, importance, production challenges, management, and post-harvest handling.'),
      u('agr_g12_u4', 12, 4, 'Unit 4: Coffee, Tea, and Spices Production and Management', 'Origin, ecology, propagation, nursery and field management, harvesting, processing, and economic importance.'),
      u('agr_g12_u5', 12, 5, 'Unit 5: Introduction to Plant Biotechnology', 'Tissue culture, genetic engineering, applications, and benefits in crop improvement.'),
      u('agr_g12_u6', 12, 6, 'Unit 6: Beef Cattle Production and Management', 'Breed selection, feeds and feeding, housing, disease control, and meat production and processing.'),
      u('agr_g12_u7', 12, 7, 'Unit 7: Sheep and Goat Production and Management', 'Breeds and selection, feeds and feeding, housing, major diseases, and meat and milk production.'),
      u('agr_g12_u8', 12, 8, 'Unit 8: Camel Production and Management', 'Camel breeds, feeds and feeding, housing, major diseases, and milk and meat production.'),
      u('agr_g12_u9', 12, 9, 'Unit 9: Poultry Production and Management', 'Breeds, feeds and feeding, housing, incubation and hatchery, brooding, layers/broilers, and disease control.'),
      u('agr_g12_u10', 12, 10, 'Unit 10: Fishery Production and Management', 'Aquaculture basics, fish anatomy, feeding, culture and rearing techniques, processing, and indigenous knowledge.'),
      u('agr_g12_u11', 12, 11, 'Unit 11: Beekeeping', 'Bee biology, hive management, honey production, queen rearing, pest/disease protection, and indigenous apiculture.'),
      u('agr_g12_u12', 12, 12, 'Unit 12: Nursery and Plantation Technology', 'Nursery establishment and layout, seed propagation, and plantation establishment and management.'),
      u('agr_g12_u13', 12, 13, 'Unit 13: Basics of Agro-Forestry Systems and Practices', 'Agro-forestry definitions, significance, classification, species establishment, and sustainable farming.'),
      u('agr_g12_u14', 12, 14, 'Unit 14: Soil and Water Conservation', 'Soil properties, soil erosion causes and impacts, conservation practices, and indigenous land management.'),
      u('agr_g12_u15', 12, 15, 'Unit 15: Gender and Human Nutrition', 'Gender terminologies, gender roles in food production, women empowerment, and nutrition linkages.'),
      u('agr_g12_u16', 12, 16, 'Unit 16: Safe Food Production and Postharvest Handling', 'Food safety hazards, contaminants, safe storage/handling, and indigenous practices.'),
      u('agr_g12_u17', 12, 17, 'Unit 17: Application of Information and Communication Technologies (ICT) in Agriculture', 'Role and applications of ICT in agriculture, challenges, and solutions in Ethiopia.'),
    ],
  },
};

/**
 * Matches mobile app `quiz_service.dart` & `curriculum_units.dart` subject normalization.
 */
export function normalizeSubjectName(subject?: string | null): string {
  const raw = String(subject || '').trim();
  if (!raw) return '';
  const lower = raw.toLowerCase();
  if (lower === 'general' || lower === 'common' || lower === 'none') {
    return '';
  }
  if (lower.includes('civic') || lower.includes('citizenship')) {
    return 'Citizenship';
  }
  if (lower.includes('eng')) {
    return 'English';
  }
  if (
    lower === 'it' ||
    lower.includes('ict') ||
    lower.includes('information') ||
    lower.includes('info tech') ||
    lower.includes('info_tech') ||
    lower.includes('info-tech') ||
    lower.includes('comp')
  ) {
    return 'Information Technology';
  }
  if (lower.includes('agri') || lower.includes('agr')) {
    return 'Agriculture';
  }
  if (lower.includes('math')) {
    return 'Mathematics';
  }
  if (lower.includes('bio')) {
    return 'Biology';
  }
  if (lower.includes('phys')) {
    return 'Physics';
  }
  if (lower.includes('chem')) {
    return 'Chemistry';
  }
  if (lower.includes('hist')) {
    return 'History';
  }
  if (lower.includes('geog') || lower.includes('geo')) {
    return 'Geography';
  }
  if (lower.includes('econ') || lower.includes('eco')) {
    return 'Economics';
  }
  if (lower.includes('amh')) {
    return 'Amharic';
  }
  if (lower.includes('aptitude') || /\bsat\b/.test(lower)) {
    return 'Aptitude / SAT';
  }
  return raw;
}

export function getCurriculumUnits(
  subject?: string | null,
  grade?: number | null
): CurriculumUnitDef[] {
  const cleanSubject = normalizeSubjectName(subject);
  const g = Number(grade);
  if (!cleanSubject || !Number.isFinite(g)) return [];
  return CURRICULUM_CATALOG[cleanSubject]?.[g] || [];
}

export function getCurriculumUnitCount(
  subject?: string | null,
  grade?: number | null
): number {
  return getCurriculumUnits(subject, grade).length;
}

export function getCurriculumUnitDef(
  subject?: string | null,
  grade?: number | null,
  unitNumber?: number | null
): CurriculumUnitDef | null {
  const units = getCurriculumUnits(subject, grade);
  const num = Number(unitNumber);
  if (!units.length || !Number.isFinite(num)) return null;
  return units.find((unit) => unit.unitNumber === num) || null;
}

export function getCurriculumUnitTitle(
  subject?: string | null,
  grade?: number | null,
  unitNumber?: number | null
): string {
  const def = getCurriculumUnitDef(subject, grade, unitNumber);
  if (def) return def.enUnit;
  const num = Number(unitNumber);
  return Number.isFinite(num) && num > 0 ? `Unit ${num}` : 'Unit 1';
}

export function getSubjectsForGrade(grade: number | 'all'): string[] {
  if (grade === 'all') return [...CURRICULUM_SUBJECTS];
  return OFFICIAL_CURRICULUM_SUBJECTS.filter(
    (subj) => (CURRICULUM_CATALOG[subj]?.[grade]?.length || 0) > 0
  );
}

export function getUnitNumbersFor(
  subject: string | 'all',
  grade: number | 'all'
): number[] {
  if (subject !== 'all' && grade !== 'all') {
    const units = getCurriculumUnits(subject, grade);
    if (units.length > 0) return units.map((unit) => unit.unitNumber);
  }
  if (grade !== 'all') {
    let maxU = 10;
    for (const subj of getSubjectsForGrade(grade)) {
      const len = getCurriculumUnitCount(subj, grade);
      if (len > maxU) maxU = len;
    }
    return Array.from({length: maxU}, (_, i) => i + 1);
  }
  if (subject !== 'all') {
    const clean = normalizeSubjectName(subject);
    const byGrade = CURRICULUM_CATALOG[clean];
    if (byGrade) {
      let maxU = 0;
      for (const arr of Object.values(byGrade)) {
        if (arr.length > maxU) maxU = arr.length;
      }
      if (maxU > 0) return Array.from({length: maxU}, (_, i) => i + 1);
    }
  }
  return Array.from({length: 17}, (_, i) => i + 1);
}

export function getOfficialGradeUnitCount(grade: number): number {
  let total = 0;
  for (const subj of OFFICIAL_CURRICULUM_SUBJECTS) {
    total += CURRICULUM_CATALOG[subj]?.[grade]?.length || 0;
  }
  return total;
}

export function isSharedStream(stream?: string | null): boolean {
  const norm = String(stream || '').trim().toLowerCase();
  return (
    !norm ||
    norm === 'general' ||
    norm === 'common' ||
    norm === 'both' ||
    norm === 'all'
  );
}

export function formatStreamLabel(stream?: string | null): string {
  if (isSharedStream(stream)) return 'General (Natural & Social)';
  const norm = String(stream || '').trim().toLowerCase();
  if (norm.startsWith('nat')) return 'Natural';
  if (norm.startsWith('soc')) return 'Social';
  return String(stream || '').trim();
}

export function matchesStreamFilter(
  itemStream: string | null | undefined,
  filterStream: string
): boolean {
  if (!filterStream || filterStream === 'all') return true;
  const f = filterStream.trim().toLowerCase();
  const s = String(itemStream || '').trim().toLowerCase();
  if (f === 'general' || f === 'common' || f === 'both') {
    return isSharedStream(itemStream);
  }
  if (f.startsWith('nat')) {
    return isSharedStream(itemStream) || s.startsWith('nat');
  }
  if (f.startsWith('soc')) {
    return isSharedStream(itemStream) || s.startsWith('soc');
  }
  return s === f;
}

export function isSafeHttpUrl(url?: string | null): boolean {
  const raw = String(url || '').trim();
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function getPdfEmbedUrl(url: string): string {
  const raw = url.trim();
  if (!isSafeHttpUrl(raw)) return '';
  const driveMatch = raw.match(
    /^https?:\/\/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/i
  );
  if (driveMatch) {
    return `https://drive.google.com/file/d/${driveMatch[1]}/preview`;
  }
  return raw;
}

export function isDirectPdfUrl(url?: string | null): boolean {
  const raw = String(url || '').trim().toLowerCase();
  if (!raw) return false;
  return (
    raw.includes('.pdf') ||
    raw.includes('drive.google.com/file/d/') ||
    raw.includes('huggingface.co/')
  );
}
