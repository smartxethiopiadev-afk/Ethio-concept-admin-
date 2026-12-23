class CurriculumUnits {
  static List<Map<String, dynamic>> getUnits({
    required String subjectId,
    required int grade,
  }) {
    final String clean = subjectId.trim();
    final String norm = clean.toLowerCase();
    String normalizedSubject = clean;
    if (norm.contains('civic') || norm.contains('citizenship')) {
      normalizedSubject = 'Civics';
    } else if (norm.contains('eng')) {
      normalizedSubject = 'English';
    } else if (norm.contains('it') || norm.contains('ict') || norm.contains('information')) {
      normalizedSubject = 'IT';
    } else if (norm.contains('agri') || norm.contains('agr')) {
      normalizedSubject = 'Agriculture';
    } else if (norm.contains('math')) {
      normalizedSubject = 'Mathematics';
    } else if (norm.contains('bio')) {
      normalizedSubject = 'Biology';
    } else if (norm.contains('phys')) {
      normalizedSubject = 'Physics';
    } else if (norm.contains('chem')) {
      normalizedSubject = 'Chemistry';
    } else if (norm.contains('hist')) {
      normalizedSubject = 'History';
    } else if (norm.contains('geo')) {
      normalizedSubject = 'Geography';
    } else if (norm.contains('eco')) {
      normalizedSubject = 'Economics';
    }

    switch (normalizedSubject) {
      // ==========================================
      // MATHEMATICS
      // ==========================================
      case 'Mathematics':
        if (grade == 9) {
          return [
            {
              'id': 'math_u1',
              'grade': 9,
              'enUnit': 'Unit 1: Further on Sets',
              'enDesc': 'Set operations, Venn diagrams, Cartesian products, and applications.',
            },
            {
              'id': 'math_u2',
              'grade': 9,
              'enUnit': 'Unit 2: The Number System',
              'enDesc': 'Rational and irrational numbers, real numbers, roots, and exponents.',
            },
            {
              'id': 'math_u3',
              'grade': 9,
              'enUnit': 'Unit 3: Solving Equations',
              'enDesc': 'Linear and quadratic equations, system of linear equations in two variables.',
            },
            {
              'id': 'math_u4',
              'grade': 9,
              'enUnit': 'Unit 4: Solving Inequalities',
              'enDesc': 'Linear inequalities in one and two variables, systems of linear inequalities.',
            },
            {
              'id': 'math_u5',
              'grade': 9,
              'enUnit': 'Unit 5: Introduction to Trigonometry',
              'enDesc': 'Trigonometric ratios (sine, cosine, tangent), special angles, and right triangles.',
            },
            {
              'id': 'math_u6',
              'grade': 9,
              'enUnit': 'Unit 6: Regular Polygons',
              'enDesc': 'Interior and exterior angles, properties, perimeters, and areas of regular polygons.',
            },
            {
              'id': 'math_u7',
              'grade': 9,
              'enUnit': 'Unit 7: Congruency and Similarity',
              'enDesc': 'Congruent and similar triangles, conditions of congruency and similarity, theorems.',
            },
            {
              'id': 'math_u8',
              'grade': 9,
              'enUnit': 'Unit 8: Vectors in Two Dimensions',
              'enDesc': 'Vector representation, addition, subtraction, scalar multiplication, and magnitude.',
            },
            {
              'id': 'math_u9',
              'grade': 9,
              'enUnit': 'Unit 9: Statistics and Probability',
              'enDesc': 'Data organization, frequency distribution, central tendency measures, and basic probability.',
            },
          ];
        }
        if (grade == 10) {
          return [
            {
              'id': 'math_u1',
              'grade': 10,
              'enUnit': 'Unit 1: Relations and Functions',
              'enDesc': 'Relations, domain and range, inverse relations, function notation, and graphs.',
            },
            {
              'id': 'math_u2',
              'grade': 10,
              'enUnit': 'Unit 2: Polynomial Functions',
              'enDesc': 'Operations on polynomials, remainder theorem, factor theorem, roots, and graphing.',
            },
            {
              'id': 'math_u3',
              'grade': 10,
              'enUnit': 'Unit 3: Exponential and Logarithmic Functions',
              'enDesc': 'Laws of exponents and logarithms, graphs of exponential and logarithmic functions.',
            },
            {
              'id': 'math_u4',
              'grade': 10,
              'enUnit': 'Unit 4: Trigonometric Functions',
              'enDesc': 'Radian measures, unit circle, trigonometric graphs, identities, and equations.',
            },
            {
              'id': 'math_u5',
              'grade': 10,
              'enUnit': 'Unit 5: Circles',
              'enDesc': 'Properties of chords, tangents, secants, angles subtended by arcs, and cyclic quadrilaterals.',
            },
            {
              'id': 'math_u6',
              'grade': 10,
              'enUnit': 'Unit 6: Solid Figures',
              'enDesc': 'Surface areas and volumes of prisms, pyramids, cylinders, cones, and spheres.',
            },
            {
              'id': 'math_u7',
              'grade': 10,
              'enUnit': 'Unit 7: Coordinate Geometry',
              'enDesc': 'Distance formula, midpoint, equations of straight lines, parallel and perpendicular slopes.',
            },
          ];
        }
        if (grade == 11) {
          return [
            {
              'id': 'math_u1',
              'grade': 11,
              'enUnit': 'Unit 1: Relations and Functions',
              'enDesc': 'Types of relations, inverse relations, types of functions, composition, and graphing.',
            },
            {
              'id': 'math_u2',
              'grade': 11,
              'enUnit': 'Unit 2: Rational Expressions and Rational Functions',
              'enDesc': 'Rational expressions, operations, rational equations and inequalities, and graphing rational functions.',
            },
            {
              'id': 'math_u3',
              'grade': 11,
              'enUnit': 'Unit 3: Matrices',
              'enDesc': 'Matrix concepts, operations, special types of matrices, row operations, and linear systems.',
            },
            {
              'id': 'math_u4',
              'grade': 11,
              'enUnit': 'Unit 4: Determinants and Their Properties',
              'enDesc': 'Evaluating determinants, minors and cofactors, properties, and Cramer\'s Rule.',
            },
            {
              'id': 'math_u5',
              'grade': 11,
              'enUnit': 'Unit 5: Vectors',
              'enDesc': 'Vector representation, scalar and cross products, and applications in geometry and physics.',
            },
            {
              'id': 'math_u6',
              'grade': 11,
              'enUnit': 'Unit 6: Transformation of the Plane',
              'enDesc': 'Translations, reflections, rotations, symmetry, and geometric transformations.',
            },
            {
              'id': 'math_u7',
              'grade': 11,
              'enUnit': 'Unit 7: Statistics',
              'enDesc': 'Types of data, grouped data presentation, graphical interpretation, and measures of central tendency.',
            },
            {
              'id': 'math_u8',
              'grade': 11,
              'enUnit': 'Unit 8: Probability',
              'enDesc': 'Counting principles, permutations, combinations, binomial theorem, and probability of events.',
            },
          ];
        }
        if (grade == 12) {
          return [
            {
              'id': 'math_u1',
              'grade': 12,
              'enUnit': 'Unit 1: Sequence and Series',
              'enDesc': 'Arithmetic and geometric sequences and series, sigma notation, and applications.',
            },
            {
              'id': 'math_u2',
              'grade': 12,
              'enUnit': 'Unit 2: Introduction to Calculus',
              'enDesc': 'Limits, continuity, rates of change, derivatives, and basic integration concepts.',
            },
            {
              'id': 'math_u3',
              'grade': 12,
              'enUnit': 'Unit 3: Statistics',
              'enDesc': 'Probability distributions, measures of variation, and statistical analysis.',
            },
            {
              'id': 'math_u4',
              'grade': 12,
              'enUnit': 'Unit 4: Introduction to Linear Programming',
              'enDesc': 'Linear inequalities, feasible regions, objective functions, and optimization problems.',
            },
            {
              'id': 'math_u5',
              'grade': 12,
              'enUnit': 'Unit 5: Mathematical Applications in Business',
              'enDesc': 'Simple and compound interest, annuities, depreciation, and financial mathematics.',
            },
          ];
        }
        return [];

      // ==========================================
      // BIOLOGY
      // ==========================================
      case 'Biology':
        if (grade == 9) {
          return [
            {
              'id': 'bio_u1',
              'grade': 9,
              'enUnit': 'Unit 1: Introduction to Biology',
              'enDesc': 'The study of life, scientific methods, biological equipment, and microscopy.',
            },
            {
              'id': 'bio_u2',
              'grade': 9,
              'enUnit': 'Unit 2: Characteristics and Classification of Organisms',
              'enDesc': 'Principles of classification, taxonomy, kingdoms, and domains of life.',
            },
            {
              'id': 'bio_u3',
              'grade': 9,
              'enUnit': 'Unit 3: Cells',
              'enDesc': 'Cell theory, cell structure, organelles, prokaryotic and eukaryotic cells.',
            },
            {
              'id': 'bio_u4',
              'grade': 9,
              'enUnit': 'Unit 4: Reproduction',
              'enDesc': 'Asexual and sexual reproduction mechanisms in plants and animals.',
            },
            {
              'id': 'bio_u5',
              'grade': 9,
              'enUnit': 'Unit 5: Human Health, Nutrition, and Disease',
              'enDesc': 'Balanced diets, nutrient deficiency, communicable and non-communicable diseases.',
            },
            {
              'id': 'bio_u6',
              'grade': 9,
              'enUnit': 'Unit 6: Ecology',
              'enDesc': 'Ecosystem components, biotic and abiotic factors, food chains, webs, and nutrient cycles.',
            },
          ];
        }
        if (grade == 10) {
          return [
            {
              'id': 'bio_u1',
              'grade': 10,
              'enUnit': 'Unit 1: Sub-fields of Biology',
              'enDesc': 'Branches of biology, biotechnology, molecular biology, and applied sciences.',
            },
            {
              'id': 'bio_u2',
              'grade': 10,
              'enUnit': 'Unit 2: Plants',
              'enDesc': 'Plant morphology, anatomy, photosynthesis, transpiration, and economic importance.',
            },
            {
              'id': 'bio_u3',
              'grade': 10,
              'enUnit': 'Unit 3: Biochemical Molecules',
              'enDesc': 'Carbohydrates, lipids, proteins, nucleic acids, vitamins, and minerals.',
            },
            {
              'id': 'bio_u4',
              'grade': 10,
              'enUnit': 'Unit 4: Cell Reproduction',
              'enDesc': 'Cell cycle, mitosis, meiosis, gametogenesis, and chromosomal inheritance.',
            },
            {
              'id': 'bio_u5',
              'grade': 10,
              'enUnit': 'Unit 5: Human Biology',
              'enDesc': 'Human organ systems: nervous system, endocrine glands, sense organs, and homeostasis.',
            },
            {
              'id': 'bio_u6',
              'grade': 10,
              'enUnit': 'Unit 6: Ecological Interaction',
              'enDesc': 'Symbiosis, predation, competition, energy flow, and biodiversity conservation.',
            },
          ];
        }
        if (grade == 11) {
          return [
            {
              'id': 'bio_u1',
              'grade': 11,
              'enUnit': 'Unit 1: Biology and Technology',
              'enDesc': 'Application of biological principles in technology, medicine, and agriculture.',
            },
            {
              'id': 'bio_u2',
              'grade': 11,
              'enUnit': 'Unit 2: Characteristics of Animals',
              'enDesc': 'Animal kingdom classification, invertebrates, vertebrates, and comparative anatomy.',
            },
            {
              'id': 'bio_u3',
              'grade': 11,
              'enUnit': 'Unit 3: Enzymes',
              'enDesc': 'Enzyme structure, mechanism of action, enzyme kinetics, and factors affecting rates.',
            },
            {
              'id': 'bio_u4',
              'grade': 11,
              'enUnit': 'Unit 4: Genetics',
              'enDesc': 'Mendelian genetics, monohybrid and dihybrid crosses, sex determination, and mutations.',
            },
            {
              'id': 'bio_u5',
              'grade': 11,
              'enUnit': 'Unit 5: The Human Body Systems',
              'enDesc': 'Digestive, circulatory, respiratory, excretory, and immune systems physiology.',
            },
            {
              'id': 'bio_u6',
              'grade': 11,
              'enUnit': 'Unit 6: Population and Natural Resources',
              'enDesc': 'Population ecology, human demographic trends, renewable and non-renewable resources.',
            },
          ];
        }
        if (grade == 12) {
          return [
            {
              'id': 'bio_u1',
              'grade': 12,
              'enUnit': 'Unit 1: Application of Biology',
              'enDesc': 'Recombinant DNA technology, genetic engineering, cloning, GMOs, and bioethics.',
            },
            {
              'id': 'bio_u2',
              'grade': 12,
              'enUnit': 'Unit 2: Microorganisms',
              'enDesc': 'Bacteria, viruses, fungi, protozoa, microbial genetics, and pathogen management.',
            },
            {
              'id': 'bio_u3',
              'grade': 12,
              'enUnit': 'Unit 3: Energy Transformation',
              'enDesc': 'Cellular respiration, glycolysis, citric acid cycle, electron transport chain, and ATP synthesis.',
            },
            {
              'id': 'bio_u4',
              'grade': 12,
              'enUnit': 'Unit 4: Evolution',
              'enDesc': 'Theories of evolution, natural selection, evidence of evolution, speciation, and human evolution.',
            },
            {
              'id': 'bio_u5',
              'grade': 12,
              'enUnit': 'Unit 5: Human Body System',
              'enDesc': 'Advanced nervous system integration, hormone regulation, immunology, and reproductive biology.',
            },
            {
              'id': 'bio_u6',
              'grade': 12,
              'enUnit': 'Unit 6: Climate Change',
              'enDesc': 'Greenhouse gases, global warming causes, impacts on ecosystems, mitigation and adaptation strategies.',
            },
          ];
        }
        return [];

      // ==========================================
      // PHYSICS
      // ==========================================
      case 'Physics':
        if (grade == 9) {
          return [
            {
              'id': 'phys_u1',
              'grade': 9,
              'enUnit': 'Unit 1: Physics and Human Society',
              'enDesc': 'Role of physics in daily life, technological advancement, and scientific ethics.',
            },
            {
              'id': 'phys_u2',
              'grade': 9,
              'enUnit': 'Unit 2: Physical Quantities',
              'enDesc': 'Fundamental and derived units, SI system, scalar and vector quantities, and measurement.',
            },
            {
              'id': 'phys_u3',
              'grade': 9,
              'enUnit': 'Unit 3: Motion in a Straight Line',
              'enDesc': 'Position, displacement, speed, velocity, acceleration, and motion graphs.',
            },
            {
              'id': 'phys_u4',
              'grade': 9,
              'enUnit': 'Unit 4: Force, Work, Energy, and Power',
              'enDesc': 'Newton\'s laws of motion, concept of work, kinetic and potential energy, and power calculation.',
            },
            {
              'id': 'phys_u5',
              'grade': 9,
              'enUnit': 'Unit 5: Simple Machines',
              'enDesc': 'Mechanical advantage, velocity ratio, efficiency, levers, pulleys, and inclined planes.',
            },
            {
              'id': 'phys_u6',
              'grade': 9,
              'enUnit': 'Unit 6: Mechanical Oscillation and Sound Wave',
              'enDesc': 'Periodic motion, simple pendulum, wave properties, sound propagation, and pitch.',
            },
            {
              'id': 'phys_u7',
              'grade': 9,
              'enUnit': 'Unit 7: Temperature and Thermometer',
              'enDesc': 'Thermal equilibrium, temperature scales (Celsius, Kelvin, Fahrenheit), and thermal expansion.',
            },
          ];
        }
        if (grade == 10) {
          return [
            {
              'id': 'phys_u1',
              'grade': 10,
              'enUnit': 'Unit 1: Vector Quantities',
              'enDesc': 'Vectors in two dimensions, vector resolution into components, and vector addition.',
            },
            {
              'id': 'phys_u2',
              'grade': 10,
              'enUnit': 'Unit 2: Uniformly Accelerated Motion',
              'enDesc': 'Kinematics equations, free fall under gravity, and projectile motion trajectories.',
            },
            {
              'id': 'phys_u3',
              'grade': 10,
              'enUnit': 'Unit 3: Elasticity and Static Equilibrium of Rigid Body',
              'enDesc': 'Hooke\'s law, stress, strain, Young\'s modulus, torque, and static equilibrium conditions.',
            },
            {
              'id': 'phys_u4',
              'grade': 10,
              'enUnit': 'Unit 4: Static and Current Electricity',
              'enDesc': 'Electrostatic forces, Coulomb\'s law, electric current, Ohm\'s law, resistance, and DC circuits.',
            },
            {
              'id': 'phys_u5',
              'grade': 10,
              'enUnit': 'Unit 5: Magnetism',
              'enDesc': 'Magnetic fields, magnetic forces on charges and currents, and electromagnetism.',
            },
            {
              'id': 'phys_u6',
              'grade': 10,
              'enUnit': 'Unit 6: Electromagnetic Waves and Geometrical Optics',
              'enDesc': 'Electromagnetic spectrum, reflection, refraction, lenses, mirrors, and optical instruments.',
            },
          ];
        }
        if (grade == 11) {
          return [
            {
              'id': 'phys_u1',
              'grade': 11,
              'enUnit': 'Unit 1: Physics and Human Society',
              'enDesc': 'Role of physics communities, knowledge creation, and applications across disciplines.',
            },
            {
              'id': 'phys_u2',
              'grade': 11,
              'enUnit': 'Unit 2: Vectors',
              'enDesc': 'Vector properties, graphical and algebraic operations, and applications in kinematics and dynamics.',
            },
            {
              'id': 'phys_u3',
              'grade': 11,
              'enUnit': 'Unit 3: Motion in One and Two Dimensions',
              'enDesc': 'Displacement, velocity, acceleration, Newton\'s laws, and two-dimensional/projectile motion.',
            },
            {
              'id': 'phys_u4',
              'grade': 11,
              'enUnit': 'Unit 4: Dynamics',
              'enDesc': 'Force, work, energy, momentum, and dynamics of physical systems.',
            },
            {
              'id': 'phys_u5',
              'grade': 11,
              'enUnit': 'Unit 5: Heat Conduction and Calorimetry',
              'enDesc': 'Heat, temperature, thermal energy transfer, heat conduction, and calorimetry.',
            },
            {
              'id': 'phys_u6',
              'grade': 11,
              'enUnit': 'Unit 6: Electrostatics and Electric Circuits',
              'enDesc': 'Electric charge, electric fields, electric potential, current, resistance, and Ohm\'s law.',
            },
            {
              'id': 'phys_u7',
              'grade': 11,
              'enUnit': 'Unit 7: Nuclear Physics',
              'enDesc': 'Nuclear structure, radioactivity, nuclear reactions, and nuclear physics applications.',
            },
          ];
        }
        if (grade == 12) {
          return [
            {
              'id': 'phys_u1',
              'grade': 12,
              'enUnit': 'Unit 1: Application of Physics in Other Fields',
              'enDesc': 'Links between physics and other sciences, engineering, medicine, defense, and communication.',
            },
            {
              'id': 'phys_u2',
              'grade': 12,
              'enUnit': 'Unit 2: Two-Dimensional Motion',
              'enDesc': 'Projectile motion, rotational motion and dynamics, planetary motion, and universal gravitation.',
            },
            {
              'id': 'phys_u3',
              'grade': 12,
              'enUnit': 'Unit 3: Fluid Mechanics',
              'enDesc': 'Fluid statics, pressure in fluids, Archimedes\' principle, fluid flow, and high-pressure safety.',
            },
            {
              'id': 'phys_u4',
              'grade': 12,
              'enUnit': 'Unit 4: Electromagnetism',
              'enDesc': 'Magnets, magnetic fields, electromagnetic induction, transformers, and communication/power systems.',
            },
            {
              'id': 'phys_u5',
              'grade': 12,
              'enUnit': 'Unit 5: Basics of Electronics',
              'enDesc': 'Semiconductors, diodes, rectification, transistors, integrated circuits, and logic gates.',
            },
          ];
        }
        return [];

      // ==========================================
      // CHEMISTRY
      // ==========================================
      case 'Chemistry':
        if (grade == 9) {
          return [
            {
              'id': 'chem_u1',
              'grade': 9,
              'enUnit': 'Unit 1: Chemistry and Its Importance',
              'enDesc': 'Definition, branches of chemistry, and applications in industry, agriculture, and medicine.',
            },
            {
              'id': 'chem_u2',
              'grade': 9,
              'enUnit': 'Unit 2: Measurements and Scientific Methods',
              'enDesc': 'Laboratory safety, scientific measurements, significant figures, and unit conversions.',
            },
            {
              'id': 'chem_u3',
              'grade': 9,
              'enUnit': 'Unit 3: Structure of the Atom',
              'enDesc': 'Subatomic particles (protons, neutrons, electrons), atomic models, and electron arrangement.',
            },
            {
              'id': 'chem_u4',
              'grade': 9,
              'enUnit': 'Unit 4: Periodic Classification of Elements',
              'enDesc': 'Modern periodic table, periods, groups, periodic trends (atomic size, ionization energy).',
            },
            {
              'id': 'chem_u5',
              'grade': 9,
              'enUnit': 'Unit 5: Chemical Bonding',
              'enDesc': 'Ionic bonding, covalent bonding, metallic bonding, and Lewis structures of molecules.',
            },
          ];
        }
        if (grade == 10) {
          return [
            {
              'id': 'chem_u1',
              'grade': 10,
              'enUnit': 'Unit 1: Chemical Reactions and Stoichiometry',
              'enDesc': 'Types of reactions, balancing equations, mole concept, stoichiometry, and limiting reactants.',
            },
            {
              'id': 'chem_u2',
              'grade': 10,
              'enUnit': 'Unit 2: Solutions',
              'enDesc': 'Solutes, solvents, solubility, concentration units (molarity, mass %), and colligative properties.',
            },
            {
              'id': 'chem_u3',
              'grade': 10,
              'enUnit': 'Unit 3: Important Inorganic Compounds',
              'enDesc': 'Oxides, acids, bases, salts, pH scale, neutralization, and industrial uses.',
            },
            {
              'id': 'chem_u4',
              'grade': 10,
              'enUnit': 'Unit 4: Energy Changes and Electro-Chemistry',
              'enDesc': 'Exothermic and endothermic reactions, enthalpy, redox reactions, galvanic cells, and electrolysis.',
            },
            {
              'id': 'chem_u5',
              'grade': 10,
              'enUnit': 'Unit 5: Metals and Non-Metals',
              'enDesc': 'Physical and chemical properties of metals, extraction metallurgy, alloys, and non-metals.',
            },
            {
              'id': 'chem_u6',
              'grade': 10,
              'enUnit': 'Unit 6: Hydrocarbons and Their Natural Sources',
              'enDesc': 'Alkanes, alkenes, alkynes, nomenclature, petroleum refining, fractional distillation, and uses.',
            },
          ];
        }
        if (grade == 11) {
          return [
            {
              'id': 'chem_u1',
              'grade': 11,
              'enUnit': 'Unit 1: Atomic Structure And Periodic Properties Of The Elements',
              'enDesc': 'Quantum mechanical model, quantum numbers, electronic configurations, and periodic trends.',
            },
            {
              'id': 'chem_u2',
              'grade': 11,
              'enUnit': 'Unit 2: Chemical Bonding',
              'enDesc': 'Valence bond theory, hybridization, molecular geometry (VSEPR), and intermolecular forces.',
            },
            {
              'id': 'chem_u3',
              'grade': 11,
              'enUnit': 'Unit 3: Physical State Of Matter',
              'enDesc': 'Kinetic molecular theory, ideal gas laws, real gas deviations, liquid state, and crystal solids.',
            },
            {
              'id': 'chem_u4',
              'grade': 11,
              'enUnit': 'Unit 4: Chemical Kinetics',
              'enDesc': 'Rates of reaction, rate laws, order of reaction, Arrhenius equation, and catalysis.',
            },
            {
              'id': 'chem_u5',
              'grade': 11,
              'enUnit': 'Unit 5: Chemical Equilibrium',
              'enDesc': 'Equilibrium constant (Kc, Kp), Le Chatelier\'s principle, acid-base equilibria, and solubility product (Ksp).',
            },
            {
              'id': 'chem_u6',
              'grade': 11,
              'enUnit': 'Unit 6: Some Important Oxygen-containing Organic Compounds',
              'enDesc': 'Alcohols, phenols, ethers, aldehydes, ketones, carboxylic acids, and esters.',
            },
          ];
        }
        if (grade == 12) {
          return [
            {
              'id': 'chem_u1',
              'grade': 12,
              'enUnit': 'Unit 1: Acid-Base Equilibrium',
              'enDesc': 'Acid-base concepts, ionic equilibria of weak acids and bases, pH/pOH, buffers, hydrolysis, and titrations.',
            },
            {
              'id': 'chem_u2',
              'grade': 12,
              'enUnit': 'Unit 2: Electrochemistry',
              'enDesc': 'Redox reactions, electrochemical cells, electrolysis, Faraday\'s laws, and industrial applications.',
            },
            {
              'id': 'chem_u3',
              'grade': 12,
              'enUnit': 'Unit 3: Industrial Chemistry',
              'enDesc': 'Natural resources, raw materials, industrial chemical processes, and Ethiopian manufacturing industries.',
            },
            {
              'id': 'chem_u4',
              'grade': 12,
              'enUnit': 'Unit 4: Polymers',
              'enDesc': 'Polymers, polymerization reactions, polymer classification, and properties.',
            },
            {
              'id': 'chem_u5',
              'grade': 12,
              'enUnit': 'Unit 5: Introduction To Environmental Chemistry',
              'enDesc': 'Environmental components and cycles, air/water/land pollution, and green chemistry principles.',
            },
          ];
        }
        return [];

      // ==========================================
      // HISTORY
      // ==========================================
      case 'History':
        if (grade == 9) {
          return [
            {
              'id': 'hist_u1',
              'grade': 9,
              'enUnit': 'Unit 1: The Discipline of History and Human Evolution',
              'enDesc': 'Nature and sources of history, human origin, and early stone age tools in East Africa.',
            },
            {
              'id': 'hist_u2',
              'grade': 9,
              'enUnit': 'Unit 2: Ancient World Civilizations up to c. 500 AD',
              'enDesc': 'Ancient civilizations of Egypt, Mesopotamia, Indus Valley, China, Greece, and Rome.',
            },
            {
              'id': 'hist_u3',
              'grade': 9,
              'enUnit': 'Unit 3: Peoples and States in Ethiopia and the Horn to the End of 13th Century',
              'enDesc': 'Punt, Da\'amat, Aksumite kingdom, Zagwe dynasty, trade routes, and religion.',
            },
            {
              'id': 'hist_u4',
              'grade': 9,
              'enUnit': 'Unit 4: The Middle Ages and Early Modern World, c. 500–1750s',
              'enDesc': 'Feudalism in Europe, Islamic caliphates, Ottoman empire, Renaissance, and voyages.',
            },
            {
              'id': 'hist_u5',
              'grade': 9,
              'enUnit': 'Unit 5: Peoples and States of Africa to 1500',
              'enDesc': 'Ancient African states: Ghana, Mali, Songhai, Great Zimbabwe, and Swahili city-states.',
            },
            {
              'id': 'hist_u6',
              'grade': 9,
              'enUnit': 'Unit 6: Africa and the Outside World 1500–1880s',
              'enDesc': 'Transatlantic slave trade, European commercial expansion, and early colonial contacts.',
            },
            {
              'id': 'hist_u7',
              'grade': 9,
              'enUnit': 'Unit 7: States, Principalities, Population Movements & Interactions in Ethiopia, 13th to Mid-16th C.',
              'enDesc': 'Solomonic dynasty restoration, Muslim sultanates (Ifat, Adal), and territorial interactions.',
            },
            {
              'id': 'hist_u8',
              'grade': 9,
              'enUnit': 'Unit 8: Political, Social, and Economic Processes in Ethiopia, Mid-16th to Mid-19th C.',
              'enDesc': 'Oromo population movement, Gadaa system, Gondar period, and Zemene Mesafint.',
            },
            {
              'id': 'hist_u9',
              'grade': 9,
              'enUnit': 'Unit 9: The Age of Revolutions, 1750s–1815',
              'enDesc': 'Industrial Revolution, American Revolution, French Revolution, and Napoleonic era.',
            },
          ];
        }
        if (grade == 10) {
          return [
            {
              'id': 'hist_u1',
              'grade': 10,
              'enUnit': 'Unit 1: Development of Capitalism and Nationalism 1815-1914',
              'enDesc': 'Industrial capitalism, unification of Italy and Germany, and European imperial expansion.',
            },
            {
              'id': 'hist_u2',
              'grade': 10,
              'enUnit': 'Unit 2: Africa & the Colonial Experience (1880s -1960s)',
              'enDesc': 'Scramble for Africa, Berlin Conference, colonial administrative policies, and resistance.',
            },
            {
              'id': 'hist_u3',
              'grade': 10,
              'enUnit': 'Unit 3: Social, Economic & Political Developments in Ethiopia mid-19th C. to 1941',
              'enDesc': 'Territorial reunification, Battle of Adwa, early modernization, and resistance to occupation.',
            },
            {
              'id': 'hist_u4',
              'grade': 10,
              'enUnit': 'Unit 4: Society and Politics in the Age of World Wars 1914-1945',
              'enDesc': 'Causes and consequences of World Wars I and II, Russian Revolution, League of Nations, and fascism.',
            },
            {
              'id': 'hist_u5',
              'grade': 10,
              'enUnit': 'Unit 5: Global and Regional Developments Since 1945',
              'enDesc': 'UN formation, Cold War rivalry, Asian conflicts, Non-Aligned Movement, and regional developments.',
            },
            {
              'id': 'hist_u6',
              'grade': 10,
              'enUnit': 'Unit 6: Ethiopia: Internal Developments and External Influences from 1941 to 1991',
              'enDesc': 'Post-liberation reforms, imperial rule, 1974 revolution, Derg regime, and regional conflicts.',
            },
            {
              'id': 'hist_u7',
              'grade': 10,
              'enUnit': 'Unit 7: Africa Since 1960',
              'enDesc': 'Independence movements, economic struggles, political trends, and contemporary issues in Africa.',
            },
            {
              'id': 'hist_u8',
              'grade': 10,
              'enUnit': 'Unit 8: Post-1991 Developments in Ethiopia',
              'enDesc': 'Transitional Government, FDRE federalism, Nile hydro-politics, and development challenges.',
            },
            {
              'id': 'hist_u9',
              'grade': 10,
              'enUnit': 'Unit 9: Indigenous Knowledge and Heritages of Ethiopia',
              'enDesc': 'Characteristics and role of indigenous knowledge systems and cultural/natural heritages in Ethiopia.',
            },
          ];
        }
        if (grade == 11) {
          return [
            {
              'id': 'hist_u1',
              'grade': 11,
              'enUnit': 'Unit 1: History, Historiography, And Human Evolution',
              'enDesc': 'Nature of history, historiography, hominid evolution in Africa, and early human development.',
            },
            {
              'id': 'hist_u2',
              'grade': 11,
              'enUnit': 'Unit 2: Major Spots Of Ancient World Civilizations Up To C. 500 A.D.',
              'enDesc': 'Ancient civilizations of Africa, Asia, and the Mediterranean up to c. 500 AD.',
            },
            {
              'id': 'hist_u3',
              'grade': 11,
              'enUnit': 'Unit 3: Peoples, States And Historical Processes In Ethiopia And The Horn To The End Of The 13th Century',
              'enDesc': 'Early states, Aksumite kingdom, Zagwe dynasty, trade, and historical processes in the Horn.',
            },
            {
              'id': 'hist_u4',
              'grade': 11,
              'enUnit': 'Unit 4: The Middle Ages And Early Modern World, C. 500 AD-1789',
              'enDesc': 'Medieval Europe, Islamic world, Ottoman expansion, Renaissance, Reformation, and early modern shifts.',
            },
            {
              'id': 'hist_u5',
              'grade': 11,
              'enUnit': 'Unit 5: Peoples And States Of Africa To 1500',
              'enDesc': 'West, North, Central, East, and Southern African states and trade networks up to 1500.',
            },
            {
              'id': 'hist_u6',
              'grade': 11,
              'enUnit': 'Unit 6: Africa And The Outside World: 1500-1880',
              'enDesc': 'Transatlantic and Indian Ocean trade, slave trade impacts, and early external contacts.',
            },
            {
              'id': 'hist_u7',
              'grade': 11,
              'enUnit': 'Unit 7: States, Principalities, Population Movements And Interactions In Ethiopia',
              'enDesc': 'Medieval Solomonic state, sultanates, population movements, and regional interactions.',
            },
            {
              'id': 'hist_u8',
              'grade': 11,
              'enUnit': 'Unit 8: Political, Social, And Economic Processes In Ethiopia, Mid 16th To Mid-19th Century',
              'enDesc': 'Oromo population movement, Gadaa system, Gondarine period, and Zemene Mesafint.',
            },
            {
              'id': 'hist_u9',
              'grade': 11,
              'enUnit': 'Unit 9: The Age Of Revolutions, 1789 To 1815',
              'enDesc': 'French Revolution, Napoleonic era, Industrial Revolution, and Atlantic revolution impacts.',
            },
          ];
        }
        if (grade == 12) {
          return [
            {
              'id': 'hist_u1',
              'grade': 12,
              'enUnit': 'Unit 1: Development of Capitalism and Nationalism from 1815 to 1914',
              'enDesc': 'Industrialization, 19th-century nationalism, unification of Italy and Germany, and imperialism.',
            },
            {
              'id': 'hist_u2',
              'grade': 12,
              'enUnit': 'Unit 2: Africa and the Colonial Experience (1880s – 1960s)',
              'enDesc': 'Scramble for Africa, colonial administration, economic exploitation, and African resistance.',
            },
            {
              'id': 'hist_u3',
              'grade': 12,
              'enUnit': 'Unit 3: Social, Economic, and Political Developments in Ethiopia, Mid, 19th C. to 1941',
              'enDesc': 'State consolidation, modernization, Battle of Adwa, Italo-Ethiopian War, and patriotic resistance.',
            },
            {
              'id': 'hist_u4',
              'grade': 12,
              'enUnit': 'Unit 4: Society and Politics in the Age of World Wars, 1914 - 1945',
              'enDesc': 'World Wars I and II, Russian Revolution, interwar economic crises, and totalitarian regimes.',
            },
            {
              'id': 'hist_u5',
              'grade': 12,
              'enUnit': 'Unit 5: Global and Regional Developments Since 1945',
              'enDesc': 'United Nations, Cold War dynamics, decolonization in Asia and Africa, and regional orders.',
            },
            {
              'id': 'hist_u6',
              'grade': 12,
              'enUnit': 'Unit 6: Ethiopia: Internal Developments and External Influences from 1941 to 1991',
              'enDesc': 'Imperial restoration, socio-political movements, 1974 revolution, Derg era, and fall in 1991.',
            },
            {
              'id': 'hist_u7',
              'grade': 12,
              'enUnit': 'Unit 7: Africa since the 1960s',
              'enDesc': 'Post-independence states, Pan-Africanism, OAU/AU, economic challenges, and governance.',
            },
            {
              'id': 'hist_u8',
              'grade': 12,
              'enUnit': 'Unit 8: Post-1991 Developments in Ethiopia',
              'enDesc': 'Transitional period, constitutional developments, socio-economic changes, and peacekeeping.',
            },
            {
              'id': 'hist_u9',
              'grade': 12,
              'enUnit': 'Unit 9: Indigenous Knowledge Systems and Heritages of Ethiopia',
              'enDesc': 'Indigenous knowledge systems, relationship with development, and Ethiopian heritage preservation.',
            },
          ];
        }
        return [];

      // ==========================================
      // ECONOMICS
      // ==========================================
      case 'Economics':
        if (grade == 9) {
          return [
            {
              'id': 'econ_u1',
              'grade': 9,
              'enUnit': 'Unit 1: Introducing Economics',
              'enDesc': 'Definition, nature, micro vs macroeconomics, and economic methodology.',
            },
            {
              'id': 'econ_u2',
              'grade': 9,
              'enUnit': 'Unit 2: The Basic Economic Problems and Economic Systems',
              'enDesc': 'Scarcity, choice, opportunity cost, PPF, traditional, command, and market economies.',
            },
            {
              'id': 'econ_u3',
              'grade': 9,
              'enUnit': 'Unit 3: Economic Resources and Markets',
              'enDesc': 'Factors of production, circular flow of income, and market structures overview.',
            },
            {
              'id': 'econ_u4',
              'grade': 9,
              'enUnit': 'Unit 4: Introduction to Demand and Supply',
              'enDesc': 'Law of demand, law of supply, demand/supply schedules, and market equilibrium.',
            },
            {
              'id': 'econ_u5',
              'grade': 9,
              'enUnit': 'Unit 5: Introduction to Production and Cost',
              'enDesc': 'Production function, short run vs long run, total, average, and marginal costs.',
            },
            {
              'id': 'econ_u6',
              'grade': 9,
              'enUnit': 'Unit 6: Introduction to Money',
              'enDesc': 'Barter system, evolution of money, functions of money, and banking services.',
            },
            {
              'id': 'econ_u7',
              'grade': 9,
              'enUnit': 'Unit 7: Introduction to Macroeconomics',
              'enDesc': 'National income concepts, inflation, unemployment, and fiscal policy basics.',
            },
            {
              'id': 'econ_u8',
              'grade': 9,
              'enUnit': 'Unit 8: Basic Entrepreneurship',
              'enDesc': 'Characteristics of entrepreneurs, business planning, and startup management.',
            },
          ];
        }
        if (grade == 10) {
          return [
            {
              'id': 'econ_u1',
              'grade': 10,
              'enUnit': 'Unit 1: Theory of Consumer Behaviour',
              'enDesc': 'Cardinal and ordinal utility approaches, diminishing marginal utility, and indifference curves.',
            },
            {
              'id': 'econ_u2',
              'grade': 10,
              'enUnit': 'Unit 2: Theories of Demand and Supply',
              'enDesc': 'Price elasticity of demand/supply, cross elasticity, and price ceilings/floors.',
            },
            {
              'id': 'econ_u3',
              'grade': 10,
              'enUnit': 'Unit 3: Theories of Production and Cost',
              'enDesc': 'Law of diminishing returns, returns to scale, and short-run/long-run cost curves.',
            },
            {
              'id': 'econ_u4',
              'grade': 10,
              'enUnit': 'Unit 4: Market Structure',
              'enDesc': 'Perfect competition, monopoly, monopolistic competition, and oligopoly.',
            },
            {
              'id': 'econ_u5',
              'grade': 10,
              'enUnit': 'Unit 5: Banking and Finance',
              'enDesc': 'Commercial banks, central bank functions, monetary policy instruments, and fintech.',
            },
            {
              'id': 'econ_u6',
              'grade': 10,
              'enUnit': 'Unit 6: Economic Growth',
              'enDesc': 'Indicators of economic growth, GDP growth rates, and determinants of sustained growth.',
            },
            {
              'id': 'econ_u7',
              'grade': 10,
              'enUnit': 'Unit 7: The Ethiopian Economy',
              'enDesc': 'Agricultural sector, industrialization, services, foreign trade, and development strategies.',
            },
            {
              'id': 'econ_u8',
              'grade': 10,
              'enUnit': 'Unit 8: Business Startups and Innovation',
              'enDesc': 'Startup ideation, micro-finance access, business marketing, and innovation.',
            },
          ];
        }
        if (grade == 11) {
          return [
            {
              'id': 'econ_u1',
              'grade': 11,
              'enUnit': 'Unit 1: Theory Of Consumer Behavior And Demand',
              'enDesc': 'Consumer optimization, indifference curves, budget lines, and demand curve derivation.',
            },
            {
              'id': 'econ_u2',
              'grade': 11,
              'enUnit': 'Unit 2: Market Structure And The Decision Of Firms',
              'enDesc': 'Perfect competition, monopoly, monopolistic competition, oligopoly, pricing, and output decisions.',
            },
            {
              'id': 'econ_u3',
              'grade': 11,
              'enUnit': 'Unit 3: National Income Accounting',
              'enDesc': 'GDP, GNP, NNP measurement methods, real vs nominal GDP, deflators, and price indices.',
            },
            {
              'id': 'econ_u4',
              'grade': 11,
              'enUnit': 'Unit 4: Consumption, Saving And Investment',
              'enDesc': 'Determinants of consumption, saving, and investment, and macroeconomic relationships.',
            },
            {
              'id': 'econ_u5',
              'grade': 11,
              'enUnit': 'Unit 5: Trade And Finance',
              'enDesc': 'Domestic and international trade theories, trade policies, balance of payments, and exchange rates.',
            },
            {
              'id': 'econ_u6',
              'grade': 11,
              'enUnit': 'Unit 6: Economic Development',
              'enDesc': 'Economic growth vs development, productivity, HDI, sustainability, and MDGs/SDGs.',
            },
            {
              'id': 'econ_u7',
              'grade': 11,
              'enUnit': 'Unit 7: Main Sectors, Sectorial Policies And Strategies Of Ethiopia',
              'enDesc': 'Agricultural, industrial, and service sector policies, challenges, and strategies in Ethiopia.',
            },
          ];
        }
        if (grade == 12) {
          return [
            {
              'id': 'econ_u1',
              'grade': 12,
              'enUnit': 'Unit 1: The Fundamental Concepts Of Macroeconomics',
              'enDesc': 'Scope of macroeconomics, growth, inflation, unemployment, business cycles, and schools of thought.',
            },
            {
              'id': 'econ_u2',
              'grade': 12,
              'enUnit': 'Unit 2: Aggregate Demand And Aggregate Supply Analysis',
              'enDesc': 'Aggregate demand and aggregate supply curves, shift factors, and macroeconomic equilibrium.',
            },
            {
              'id': 'econ_u3',
              'grade': 12,
              'enUnit': 'Unit 3: Market Failure And Consumer Protection',
              'enDesc': 'Public goods, externalities, asymmetric information, market remedies, and consumer protection.',
            },
            {
              'id': 'econ_u4',
              'grade': 12,
              'enUnit': 'Unit 4: Macroeconomic Policy Instruments',
              'enDesc': 'Fiscal, monetary, income, and foreign exchange policy tools and economic impacts.',
            },
            {
              'id': 'econ_u5',
              'grade': 12,
              'enUnit': 'Unit 5: Tax Theory And Practice',
              'enDesc': 'Tax principles, objectives, classifications, tax equity, and Ethiopia\'s tax structure.',
            },
            {
              'id': 'econ_u6',
              'grade': 12,
              'enUnit': 'Unit 6: Poverty And Inequality',
              'enDesc': 'Measurement of poverty and inequality, global/regional trends, indigenous knowledge, and Ethiopia.',
            },
            {
              'id': 'econ_u7',
              'grade': 12,
              'enUnit': 'Unit 7: Macroeconomic Reforms In Ethiopia',
              'enDesc': 'Historical development objectives, home-grown economic reforms, and fiscal decentralization.',
            },
            {
              'id': 'econ_u8',
              'grade': 12,
              'enUnit': 'Unit 8: Economy, Environment And Climate Change',
              'enDesc': 'Economy-environment linkages, global warming, climate impacts, green economy, and green growth.',
            },
          ];
        }
        return [];

      // ==========================================
      // GEOGRAPHY
      // ==========================================
      case 'Geography':
        if (grade == 9) {
          return [
            {
              'id': 'geo_u1',
              'grade': 9,
              'enUnit': 'Unit 1: Geological History and Topography of Ethiopia',
              'enDesc': 'Geological eras, rock formation, physiographic divisions of Ethiopia, and landforms.',
            },
            {
              'id': 'geo_u2',
              'grade': 9,
              'enUnit': 'Unit 2: Climate of Ethiopia',
              'enDesc': 'Controls of weather and climate in Ethiopia, traditional agro-climatic zones, and rainfall.',
            },
            {
              'id': 'geo_u3',
              'grade': 9,
              'enUnit': 'Unit 3: Natural Resource Base of Ethiopia',
              'enDesc': 'Drainage basins, river systems, lakes, soils, natural vegetation, and wildlife in Ethiopia.',
            },
            {
              'id': 'geo_u4',
              'grade': 9,
              'enUnit': 'Unit 4: Population and Demographic Characteristics of Ethiopia',
              'enDesc': 'Population size, growth rates, spatial distribution, demographic structure, and migration.',
            },
            {
              'id': 'geo_u5',
              'grade': 9,
              'enUnit': 'Unit 5: Major Economic and Cultural Activities in Ethiopia',
              'enDesc': 'Agriculture, manufacturing industry, transport, communication, and tourism in Ethiopia.',
            },
            {
              'id': 'geo_u6',
              'grade': 9,
              'enUnit': 'Unit 6: Human–Natural Environment Interactions in Ethiopia',
              'enDesc': 'Deforestation, soil erosion, land degradation, water management, and conservation.',
            },
            {
              'id': 'geo_u7',
              'grade': 9,
              'enUnit': 'Unit 7: Contemporary Geographic Issues and Public Concerns in Ethiopia',
              'enDesc': 'Rapid urbanization, food insecurity, climate change impacts, and natural disasters.',
            },
            {
              'id': 'geo_u8',
              'grade': 9,
              'enUnit': 'Unit 8: Geographic Inquiry Skills and Techniques',
              'enDesc': 'Map reading skills, scales, grid references, relief representation, and field surveys.',
            },
          ];
        }
        if (grade == 10) {
          return [
            {
              'id': 'geo_u1',
              'grade': 10,
              'enUnit': 'Unit 1: Land-forms Of Africa',
              'enDesc': 'Geological structure of Africa, plateaus, East African rift valley, mountains, and basins.',
            },
            {
              'id': 'geo_u2',
              'grade': 10,
              'enUnit': 'Unit 2: Climate Of Africa',
              'enDesc': 'Factors affecting African climate, ITCZ, planetary winds, and climatic classification.',
            },
            {
              'id': 'geo_u3',
              'grade': 10,
              'enUnit': 'Unit 3: Natural Resource Base Of Africa',
              'enDesc': 'Major river systems, lakes, soils, mineral wealth, tropical forests, and wildlife.',
            },
            {
              'id': 'geo_u4',
              'grade': 10,
              'enUnit': 'Unit 4: Population of Africa',
              'enDesc': 'Population dynamics, fertility, mortality, urbanization, and migration trends across Africa.',
            },
            {
              'id': 'geo_u5',
              'grade': 10,
              'enUnit': 'Unit 5: Major Economic and Cultural Activities of Africa',
              'enDesc': 'African agriculture systems, mining, manufacturing sector, trade, and cultural heritage.',
            },
            {
              'id': 'geo_u6',
              'grade': 10,
              'enUnit': 'Unit 6: Human – Natural Environment Interactions',
              'enDesc': 'Environmental degradation, desertification, drought, famine, and environmental management.',
            },
            {
              'id': 'geo_u7',
              'grade': 10,
              'enUnit': 'Unit 7: Geographic Issues And Public Concerns In Africa',
              'enDesc': 'Climate vulnerability, refugee crises, cross-border resource conflicts, and development.',
            },
            {
              'id': 'geo_u8',
              'grade': 10,
              'enUnit': 'Unit 8: Geospatial Information And Data Processing',
              'enDesc': 'Remote sensing fundamentals, GPS positioning, GIS data structures, and digital mapping.',
            },
          ];
        }
        if (grade == 11) {
          return [
            {
              'id': 'geo_u1',
              'grade': 11,
              'enUnit': 'Unit 1: Formation of the Continents',
              'enDesc': 'Continental drift theory, plate tectonics, geological timescale, and supercontinents.',
            },
            {
              'id': 'geo_u2',
              'grade': 11,
              'enUnit': 'Unit 2: Climate Classification and Climate Regions of Our World',
              'enDesc': 'Köppen climate classification, global wind circulation, world climate regions, and indigenous classification.',
            },
            {
              'id': 'geo_u3',
              'grade': 11,
              'enUnit': 'Unit 3: Natural Resources and Conflicts Over Resources',
              'enDesc': 'Resource depletion, land/water management, transboundary rivers, and resource conflicts.',
            },
            {
              'id': 'geo_u4',
              'grade': 11,
              'enUnit': 'Unit 4: Global Population Dynamics and Challenges',
              'enDesc': 'World population trends, demographic challenges, urbanization, and global migration.',
            },
            {
              'id': 'geo_u5',
              'grade': 11,
              'enUnit': 'Unit 5: Geography and Economic Development',
              'enDesc': 'Geographic factors in development, landlocked economies, trade patterns, and regional development.',
            },
            {
              'id': 'geo_u6',
              'grade': 11,
              'enUnit': 'Unit 6: Major Global Environmental Changes',
              'enDesc': 'Biodiversity loss, ozone depletion, global warming, conservation, and environmental agreements.',
            },
            {
              'id': 'geo_u7',
              'grade': 11,
              'enUnit': 'Unit 7: Geographic Information System',
              'enDesc': 'GIS architecture, spatial and attribute data, coordinate systems, map overlaying, and queries.',
            },
            {
              'id': 'geo_u8',
              'grade': 11,
              'enUnit': 'Unit 8: Geo-spatial Information and Data Processing',
              'enDesc': 'Topographic relief representation, spatial data processing, and GIS mapping tools.',
            },
          ];
        }
        if (grade == 12) {
          return [
            {
              'id': 'geo_u1',
              'grade': 12,
              'enUnit': 'Unit 1: Major Geological Processes Associated with Plate Tectonics',
              'enDesc': 'Continental drift, plate tectonics, plate boundaries, and associated geological processes.',
            },
            {
              'id': 'geo_u2',
              'grade': 12,
              'enUnit': 'Unit 2: Climate Change',
              'enDesc': 'Global climate change trends, natural and human causes, impacts, adaptation, and green economy.',
            },
            {
              'id': 'geo_u3',
              'grade': 12,
              'enUnit': 'Unit 3: Management of Conflict Over Resources',
              'enDesc': 'Sustainable development, resource policies, natural resource governance, and conflict resolution.',
            },
            {
              'id': 'geo_u4',
              'grade': 12,
              'enUnit': 'Unit 4: Population Policies, Programs and the Environment',
              'enDesc': 'Population theories, population policies, socio-economic development, and environmental health.',
            },
            {
              'id': 'geo_u5',
              'grade': 12,
              'enUnit': 'Unit 5: Challenges of Economic Development',
              'enDesc': 'Poverty dimensions, globalization impacts, regional disparities, governance, and health crises.',
            },
            {
              'id': 'geo_u6',
              'grade': 12,
              'enUnit': 'Unit 6: Solutions to Environmental and Sustainability Problems',
              'enDesc': 'Environmental challenges, sustainability strategies, environmental education, and indigenous practices.',
            },
            {
              'id': 'geo_u7',
              'grade': 12,
              'enUnit': 'Unit 7: Contemporary Global Geographic Issues and Public Concerns',
              'enDesc': 'Climate change, desertification, drought, famine, and global policy responses.',
            },
            {
              'id': 'geo_u8',
              'grade': 12,
              'enUnit': 'Unit 8: Geographical Enquiry and Map Making',
              'enDesc': 'Fundamentals of geographic research, GIS data, and map making using GIS.',
            },
          ];
        }
        return [];

      // ==========================================
      // CITIZENSHIP EDUCATION (GRADES 9–10)
      // ==========================================
      case 'Civics':
      case 'Civic':
      case 'Citizenship Education':
        if (grade == 9) {
          return [
            {
              'id': 'civ_g9_u1',
              'grade': 9,
              'enUnit': 'Unit 1: Ethical Values',
              'enDesc': 'Ethical principles, moral values, integrity, and ethical decision-making in society.',
            },
            {
              'id': 'civ_g9_u2',
              'grade': 9,
              'enUnit': 'Unit 2: The Culture of Using Digital Technology',
              'enDesc': 'Digital citizenship, online etiquette, safe usage, and media literacy.',
            },
            {
              'id': 'civ_g9_u3',
              'grade': 9,
              'enUnit': 'Unit 3: Constitution and Constitutionalism',
              'enDesc': 'Supremacy of the constitution, constitutional development, and rule of law in Ethiopia.',
            },
            {
              'id': 'civ_g9_u4',
              'grade': 9,
              'enUnit': 'Unit 4: Understanding Indigenous Knowledge',
              'enDesc': 'Traditional wisdom, indigenous heritage, preservation of cultural values and innovations.',
            },
            {
              'id': 'civ_g9_u5',
              'grade': 9,
              'enUnit': 'Unit 5: Multiculturalism in Ethiopia',
              'enDesc': 'Cultural diversity, ethnic harmony, mutual respect, and inclusive national identity.',
            },
            {
              'id': 'civ_g9_u6',
              'grade': 9,
              'enUnit': 'Unit 6: National Unity Through Diversity',
              'enDesc': 'Building strong unity while celebrating diversity, federalism, and shared values.',
            },
            {
              'id': 'civ_g9_u7',
              'grade': 9,
              'enUnit': 'Unit 7: Problem-Solving Skills',
              'enDesc': 'Critical thinking, constructive dialogue, peaceful conflict handling, and civic cooperation.',
            },
            {
              'id': 'civ_g9_u8',
              'grade': 9,
              'enUnit': 'Unit 8: Ethiopia’s Foreign Relations in East Africa',
              'enDesc': 'Regional cooperation, diplomacy, IGAD, trade, and peaceful coexistence in the Horn of Africa.',
            },
          ];
        } else if (grade == 10) {
          return [
            {
              'id': 'civ_g10_u1',
              'grade': 10,
              'enUnit': 'Unit 1: Democracy And Democratization',
              'enDesc': 'Democratic principles, democratic institutions, civic participation, and elections.',
            },
            {
              'id': 'civ_g10_u2',
              'grade': 10,
              'enUnit': 'Unit 2: Citizens In The Digital Technology Age',
              'enDesc': 'Cyber responsibility, digital rights, ethical digital communication, and combating misinformation.',
            },
            {
              'id': 'civ_g10_u3',
              'grade': 10,
              'enUnit': 'Unit 3: Understanding Good Governance',
              'enDesc': 'Transparency, accountability, rule of law, responsiveness, and anti-corruption.',
            },
            {
              'id': 'civ_g10_u4',
              'grade': 10,
              'enUnit': 'Unit 4: Peace And Indigenous Conflict Resolution Mechanisms',
              'enDesc': 'Peace building, community mediation, traditional dispute resolution, and reconciliation.',
            },
            {
              'id': 'civ_g10_u5',
              'grade': 10,
              'enUnit': 'Unit 5: Federalism In Ethiopia',
              'enDesc': 'Federal state structure, division of powers, intergovernmental relations, and unity in diversity.',
            },
            {
              'id': 'civ_g10_u6',
              'grade': 10,
              'enUnit': 'Unit 6: Human Rights',
              'enDesc': 'Universal human rights declarations, constitutional protections, rights of vulnerable groups.',
            },
            {
              'id': 'civ_g10_u7',
              'grade': 10,
              'enUnit': 'Unit 7: Patriotism',
              'enDesc': 'National devotion, civic sacrifice, protecting public property, and national development.',
            },
            {
              'id': 'civ_g10_u8',
              'grade': 10,
              'enUnit': 'Unit 8: Globalization And Global Issues',
              'enDesc': 'Global economic integration, international relations, climate cooperation, and global citizenship.',
            },
          ];
        }
        return [];

      // ==========================================
      // ENGLISH FOR ETHIOPIA
      // ==========================================
      case 'English':
      case 'English for Ethiopia':
        if (grade == 9) {
          return [
            {
              'id': 'eng_g9_u1',
              'grade': 9,
              'enUnit': 'Unit 1: Living in Urban Areas',
              'enDesc': 'Urban life, city infrastructure, reading comprehension, vocabulary and grammar.',
            },
            {
              'id': 'eng_g9_u2',
              'grade': 9,
              'enUnit': 'Unit 2: Study Skills',
              'enDesc': 'Effective study strategies, time management, note-taking, and vocabulary acquisition.',
            },
            {
              'id': 'eng_g9_u3',
              'grade': 9,
              'enUnit': 'Unit 3: Traffic Accident',
              'enDesc': 'Road safety awareness, accident causes, prevention, dialogue and conditional sentences.',
            },
            {
              'id': 'eng_g9_u4',
              'grade': 9,
              'enUnit': 'Unit 4: National Parks',
              'enDesc': 'Ethiopian wildlife, conservation, descriptive writing, and passive voice structures.',
            },
            {
              'id': 'eng_g9_u5',
              'grade': 9,
              'enUnit': 'Unit 5: Horticulture',
              'enDesc': 'Gardening, vegetable and fruit production, agricultural vocabulary, and writing reports.',
            },
            {
              'id': 'eng_g9_u6',
              'grade': 9,
              'enUnit': 'Unit 6: Poverty in Ethiopia',
              'enDesc': 'Economic challenges, poverty reduction initiatives, cause and effect essay writing.',
            },
            {
              'id': 'eng_g9_u7',
              'grade': 9,
              'enUnit': 'Unit 7: Community Services',
              'enDesc': 'Volunteerism, civic engagement, helping others, modal verbs and speech acts.',
            },
            {
              'id': 'eng_g9_u8',
              'grade': 9,
              'enUnit': 'Unit 8: Communicable Diseases',
              'enDesc': 'Health education, prevention of infectious diseases, hygiene and medical vocabulary.',
            },
            {
              'id': 'eng_g9_u9',
              'grade': 9,
              'enUnit': 'Unit 9: Fairness and Equity',
              'enDesc': 'Social justice, equality in opportunity, argumentative writing and debate skills.',
            },
            {
              'id': 'eng_g9_u10',
              'grade': 9,
              'enUnit': 'Unit 10: The Internet',
              'enDesc': 'Digital connectivity, online research, cyber safety, future tenses and technology terms.',
            },
          ];
        } else if (grade == 10) {
          return [
            {
              'id': 'eng_g10_u1',
              'grade': 10,
              'enUnit': 'Unit 1: Population Growth',
              'enDesc': 'Demographic trends, challenges of rapid growth, population policy and data interpretation.',
            },
            {
              'id': 'eng_g10_u2',
              'grade': 10,
              'enUnit': 'Unit 2: Travel Behaviors',
              'enDesc': 'Transportation modes, travel habits, tourism, narratives and past tense masteries.',
            },
            {
              'id': 'eng_g10_u3',
              'grade': 10,
              'enUnit': 'Unit 3: Punctuality',
              'enDesc': 'Time discipline, workplace productivity, proverbs, idioms and expressive speech.',
            },
            {
              'id': 'eng_g10_u4',
              'grade': 10,
              'enUnit': 'Unit 4: Tourist Attractions',
              'enDesc': 'Historical and natural heritage in Ethiopia, promotional writing, and adjectives.',
            },
            {
              'id': 'eng_g10_u5',
              'grade': 10,
              'enUnit': 'Unit 5: Honey Processing',
              'enDesc': 'Apiculture, traditional and modern beekeeping, procedural writing and process description.',
            },
            {
              'id': 'eng_g10_u6',
              'grade': 10,
              'enUnit': 'Unit 6: Migration',
              'enDesc': 'Rural-urban and international migration, causes, social impacts, and discussion.',
            },
            {
              'id': 'eng_g10_u7',
              'grade': 10,
              'enUnit': 'Unit 7: Branding Ethiopia and National Identity',
              'enDesc': 'National heritage, coffee culture, cultural diplomacy, and persuasive presentations.',
            },
            {
              'id': 'eng_g10_u8',
              'grade': 10,
              'enUnit': 'Unit 8: The Healing Power of Plants',
              'enDesc': 'Traditional herbal medicine, botany, scientific reading, and passive structures.',
            },
            {
              'id': 'eng_g10_u9',
              'grade': 10,
              'enUnit': 'Unit 9: Multilingualism',
              'enDesc': 'Linguistic diversity, advantages of bilingualism, cognitive benefits and culture.',
            },
            {
              'id': 'eng_g10_u10',
              'grade': 10,
              'enUnit': 'Unit 10: Digital vs. Satellite Television',
              'enDesc': 'Broadcasting media evolution, digital transition, contrast essays and vocabulary.',
            },
          ];
        } else if (grade == 11) {
          return [
            {
              'id': 'eng_g11_u1',
              'grade': 11,
              'enUnit': 'Unit 1: Environmental Hazards',
              'enDesc': 'Pollution, deforestation, ecosystem degradation, expository writing and advanced grammar.',
            },
            {
              'id': 'eng_g11_u2',
              'grade': 11,
              'enUnit': 'Unit 2: Civilization',
              'enDesc': 'Ancient and modern civilizations, historical evolution, culture and academic synthesis.',
            },
            {
              'id': 'eng_g11_u3',
              'grade': 11,
              'enUnit': 'Unit 3: Causes of Road Traffic Accidents',
              'enDesc': 'Driver behavior, mechanical issues, road infrastructure, cause-effect analysis.',
            },
            {
              'id': 'eng_g11_u4',
              'grade': 11,
              'enUnit': 'Unit 4: People and Natural Resources',
              'enDesc': 'Resource exploitation vs sustainability, conservation stewardship, argumentative discourse.',
            },
            {
              'id': 'eng_g11_u5',
              'grade': 11,
              'enUnit': 'Unit 5: Irrigation',
              'enDesc': 'Agricultural irrigation schemes, water security, modern agronomy, and technical vocabulary.',
            },
            {
              'id': 'eng_g11_u6',
              'grade': 11,
              'enUnit': 'Unit 6: Global Warming',
              'enDesc': 'Greenhouse gases, climate changes, carbon footprints, scientific essays and solutions.',
            },
            {
              'id': 'eng_g11_u7',
              'grade': 11,
              'enUnit': 'Unit 7: Patriotism',
              'enDesc': 'Civic responsibility, service to nation, heroism, speeches and figurative language.',
            },
            {
              'id': 'eng_g11_u8',
              'grade': 11,
              'enUnit': 'Unit 8: Efficiency of Health Services',
              'enDesc': 'Healthcare delivery, public hospitals, community health workers, quality analysis.',
            },
            {
              'id': 'eng_g11_u9',
              'grade': 11,
              'enUnit': 'Unit 9: Indigenous Conflict Resolution',
              'enDesc': 'Traditional mediation, elders councils, restorative justice, narrative writing.',
            },
            {
              'id': 'eng_g11_u10',
              'grade': 11,
              'enUnit': 'Unit 10: Artificial Intelligence',
              'enDesc': 'Machine learning, automation, future workforce, ethics of AI, and debate topics.',
            },
          ];
        } else if (grade == 12) {
          return [
            {
              'id': 'eng_g12_u1',
              'grade': 12,
              'enUnit': 'Unit 1: Sustainable Development',
              'enDesc': 'SDGs, green growth, sustainable economic policies, critical academic synthesis.',
            },
            {
              'id': 'eng_g12_u2',
              'grade': 12,
              'enUnit': 'Unit 2: Time Management',
              'enDesc': 'Productivity techniques, prioritization, goal setting, professional communication.',
            },
            {
              'id': 'eng_g12_u3',
              'grade': 12,
              'enUnit': 'Unit 3: Evidence on Traffic Accident',
              'enDesc': 'Accident statistics, legal evidence, forensic reports, evaluative essays and data logic.',
            },
            {
              'id': 'eng_g12_u4',
              'grade': 12,
              'enUnit': 'Unit 4: Natural Resource Management',
              'enDesc': 'Water, mineral and forest governance, environmental law, national asset preservation.',
            },
            {
              'id': 'eng_g12_u5',
              'grade': 12,
              'enUnit': 'Unit 5: Mechanized Agriculture',
              'enDesc': 'Tractors, combine harvesters, precision agriculture, agro-industry transformation.',
            },
            {
              'id': 'eng_g12_u6',
              'grade': 12,
              'enUnit': 'Unit 6: Green Economies',
              'enDesc': 'Renewable energy, clean technologies, climate-resilient economy in Ethiopia.',
            },
            {
              'id': 'eng_g12_u7',
              'grade': 12,
              'enUnit': 'Unit 7: National Pride',
              'enDesc': 'Ethiopian sovereignty, Adwa victory, ancient civilization heritage, patriotic writing.',
            },
            {
              'id': 'eng_g12_u8',
              'grade': 12,
              'enUnit': 'Unit 8: Telemedicine',
              'enDesc': 'Remote healthcare, digital consultations, health informatics, future medical careers.',
            },
            {
              'id': 'eng_g12_u9',
              'grade': 12,
              'enUnit': 'Unit 9: Conflict Management',
              'enDesc': 'Negotiation tactics, international diplomacy, mediation, peacebuilding frameworks.',
            },
            {
              'id': 'eng_g12_u10',
              'grade': 12,
              'enUnit': 'Unit 10: Robotics',
              'enDesc': 'Automation, robotic applications in surgery/industry, sensors, future innovation.',
            },
          ];
        }
        return [];

      // ==========================================
      // INFORMATION TECHNOLOGY (IT)
      // ==========================================
      case 'IT':
      case 'ICT':
      case 'Information Technology':
        if (grade == 9) {
          return [
            {
              'id': 'it_g9_u1',
              'grade': 9,
              'enUnit': 'Unit 1: Organization Of Files',
              'enDesc': 'File systems, directory hierarchies, file extensions, storage management, and data organization.',
            },
            {
              'id': 'it_g9_u2',
              'grade': 9,
              'enUnit': 'Unit 2: Computer Network',
              'enDesc': 'Network fundamentals, topologies, transmission media, LAN/WAN concepts, and internet sharing.',
            },
            {
              'id': 'it_g9_u3',
              'grade': 9,
              'enUnit': 'Unit 3: Application Software',
              'enDesc': 'Word processors, spreadsheets, presentation software, utility tools, and practical productivity.',
            },
            {
              'id': 'it_g9_u4',
              'grade': 9,
              'enUnit': 'Unit 4: Image Processing And Multimedia',
              'enDesc': 'Digital graphic editing, resolution, multimedia formats (audio/video), and creative design.',
            },
            {
              'id': 'it_g9_u5',
              'grade': 9,
              'enUnit': 'Unit 5: Information And Computer Security',
              'enDesc': 'Cyber threats, malware, antivirus protection, password policies, and digital safety ethics.',
            },
            {
              'id': 'it_g9_u6',
              'grade': 9,
              'enUnit': 'Unit 6: Fundamentals Of Programming',
              'enDesc': 'Algorithm design, flowcharts, variables, conditional logic, loops, and problem solving.',
            },
          ];
        } else if (grade == 10) {
          return [
            {
              'id': 'it_g10_u1',
              'grade': 10,
              'enUnit': 'Unit 1: Organization Of Files',
              'enDesc': 'File types, extensions, storage drives, directory structures, file conversion, backup, recovery, and compression.',
            },
            {
              'id': 'it_g10_u2',
              'grade': 10,
              'enUnit': 'Unit 2: Computer Network',
              'enDesc': 'Network media, telecommunications, mobile/cellular/satellite networks, and internet protocols.',
            },
            {
              'id': 'it_g10_u3',
              'grade': 10,
              'enUnit': 'Unit 3: Application Software',
              'enDesc': 'Word processing, spreadsheets, presentation software, and practical productivity tools.',
            },
            {
              'id': 'it_g10_u4',
              'grade': 10,
              'enUnit': 'Unit 4: Image Processing And Multimedia',
              'enDesc': 'Digital image editing, multimedia concepts, graphics, audio, and video basics.',
            },
            {
              'id': 'it_g10_u5',
              'grade': 10,
              'enUnit': 'Unit 5: Information And Computer Security',
              'enDesc': 'Information security threats, risks, and mitigation strategies for computer systems.',
            },
            {
              'id': 'it_g10_u6',
              'grade': 10,
              'enUnit': 'Unit 6: Fundamentals Of Programming',
              'enDesc': 'Algorithms, programming fundamentals, problem solving, and structured coding basics.',
            },
          ];
        } else if (grade == 11) {
          return [
            {
              'id': 'it_g11_u1',
              'grade': 11,
              'enUnit': 'Unit 1: Information Systems and Its Applications',
              'enDesc': 'Data, information, knowledge, wisdom; IS components; and applications in e-government, e-banking, and e-learning.',
            },
            {
              'id': 'it_g11_u2',
              'grade': 11,
              'enUnit': 'Unit 2: Emerging Technologies',
              'enDesc': 'Artificial intelligence, augmented reality, virtual reality, and data science.',
            },
            {
              'id': 'it_g11_u3',
              'grade': 11,
              'enUnit': 'Unit 3: Database Management',
              'enDesc': 'Data management approaches, data models, and relational databases using Microsoft Access.',
            },
            {
              'id': 'it_g11_u4',
              'grade': 11,
              'enUnit': 'Unit 4: Web Development',
              'enDesc': 'World Wide Web, website design, and HTML basics including links, tables, and lists.',
            },
            {
              'id': 'it_g11_u5',
              'grade': 11,
              'enUnit': 'Unit 5: Hardware Troubleshooting and Preventive Maintenance',
              'enDesc': 'Hardware troubleshooting techniques and preventive maintenance practices.',
            },
            {
              'id': 'it_g11_u6',
              'grade': 11,
              'enUnit': 'Unit 6: Fundamentals of Programming',
              'enDesc': 'Programming languages and fundamentals of Python programming.',
            },
          ];
        } else if (grade == 12) {
          return [
            {
              'id': 'it_g12_u1',
              'grade': 12,
              'enUnit': 'Unit 1: Information Systems and Their Applications',
              'enDesc': 'Ethical, legal, social, environmental, and health issues; intellectual property; digital identity; and collaboration.',
            },
            {
              'id': 'it_g12_u2',
              'grade': 12,
              'enUnit': 'Unit 2: Emerging Technologies',
              'enDesc': 'Big data, cloud computing, fog computing, and the Internet of Things (IoT).',
            },
            {
              'id': 'it_g12_u3',
              'grade': 12,
              'enUnit': 'Unit 3: Database Management System',
              'enDesc': 'Relational database management systems and database manipulation using SQL.',
            },
            {
              'id': 'it_g12_u4',
              'grade': 12,
              'enUnit': 'Unit 4: Web Authoring',
              'enDesc': 'Web authoring with XML and web publishing concepts.',
            },
            {
              'id': 'it_g12_u5',
              'grade': 12,
              'enUnit': 'Unit 5: Maintenance and Troubleshooting',
              'enDesc': 'Software installation/uninstallation, software troubleshooting, system optimization, and network troubleshooting.',
            },
            {
              'id': 'it_g12_u6',
              'grade': 12,
              'enUnit': 'Unit 6: Fundamentals of Programming',
              'enDesc': 'Program flow controls, syntax, comments, interpreter, and testing/debugging in Python.',
            },
          ];
        }
        return [];

      // ==========================================
      // AGRICULTURE (GRADES 11–12)
      // ==========================================
      case 'Agriculture':
        if (grade == 11) {
          return [
            {
              'id': 'agr_g11_u1',
              'grade': 11,
              'enUnit': 'Unit 1: Introduction to Crop Production',
              'enDesc': 'Key terms, origin and domestication of crops, classification, cropping systems, and indigenous knowledge.',
            },
            {
              'id': 'agr_g11_u2',
              'grade': 11,
              'enUnit': 'Unit 2: Field Crops Production and Management',
              'enDesc': 'Production and management of cereal and pulse crops across Ethiopian agro-ecologies.',
            },
            {
              'id': 'agr_g11_u3',
              'grade': 11,
              'enUnit': 'Unit 3: Industrial Crops Production and Management',
              'enDesc': 'Production and management of oil, fiber, and sugar crops and their economic significance.',
            },
            {
              'id': 'agr_g11_u4',
              'grade': 11,
              'enUnit': 'Unit 4: Introduction to Farm Animals',
              'enDesc': 'Farm animal species, economic importance, and production constraints in Ethiopia.',
            },
            {
              'id': 'agr_g11_u5',
              'grade': 11,
              'enUnit': 'Unit 5: Animal Feeds and Feeding Practices',
              'enDesc': 'Feed resource classification, nutrient requirements, feed conservation, and feeding practices.',
            },
            {
              'id': 'agr_g11_u6',
              'grade': 11,
              'enUnit': 'Unit 6: Animal Genetics and Breeding Practices',
              'enDesc': 'Principles of animal genetics, breed improvement, reproductive technologies, and record keeping.',
            },
            {
              'id': 'agr_g11_u7',
              'grade': 11,
              'enUnit': 'Unit 7: Farm Animals Housing',
              'enDesc': 'Importance of housing, housing structures, site selection, and animal welfare guidelines.',
            },
            {
              'id': 'agr_g11_u8',
              'grade': 11,
              'enUnit': 'Unit 8: Basic Animal Health and Disease Control',
              'enDesc': 'Major livestock diseases, parasite management, disease prevention, and control measures.',
            },
            {
              'id': 'agr_g11_u9',
              'grade': 11,
              'enUnit': 'Unit 9: Dairy Cattle Production and Management',
              'enDesc': 'Dairy breeds, feeding, milk production and processing, housing, health, and profitability.',
            },
            {
              'id': 'agr_g11_u10',
              'grade': 11,
              'enUnit': 'Unit 10: Introduction to Natural Resources',
              'enDesc': 'Types and importance of natural resources and causes/consequences of degradation.',
            },
            {
              'id': 'agr_g11_u11',
              'grade': 11,
              'enUnit': 'Unit 11: Management of Natural Resources',
              'enDesc': 'Sustainable management of soil, water, forests, and wildlife, including indigenous knowledge.',
            },
            {
              'id': 'agr_g11_u12',
              'grade': 11,
              'enUnit': 'Unit 12: Concepts of Biodiversity',
              'enDesc': 'Biodiversity scope, values, services, threats, and conservation efforts in Ethiopia.',
            },
            {
              'id': 'agr_g11_u13',
              'grade': 11,
              'enUnit': 'Unit 13: Climate Change Adaptation and Mitigation',
              'enDesc': 'Climate change causes, agricultural impacts, adaptation/mitigation strategies, and indigenous approaches.',
            },
            {
              'id': 'agr_g11_u14',
              'grade': 11,
              'enUnit': 'Unit 14: Mechanized Farming',
              'enDesc': 'Mechanized farming concepts, farm tools, equipment usage, and modernization of agriculture.',
            },
            {
              'id': 'agr_g11_u15',
              'grade': 11,
              'enUnit': 'Unit 15: Introduction to Human Nutrition',
              'enDesc': 'Basic nutrition terms, nutrient functions, food groups, nutrition security, and agriculture-nutrition links.',
            },
            {
              'id': 'agr_g11_u16',
              'grade': 11,
              'enUnit': 'Unit 16: Diversified Food Production and Consumption',
              'enDesc': 'Diversified food production, dietary strategies, nutrient enrichment, and nutrition-sensitive agriculture.',
            },
          ];
        } else if (grade == 12) {
          return [
            {
              'id': 'agr_g12_u1',
              'grade': 12,
              'enUnit': 'Unit 1: Vegetable Crops Production and Management',
              'enDesc': 'Classification, importance, problems and prospects, environmental factors, production systems, and management.',
            },
            {
              'id': 'agr_g12_u2',
              'grade': 12,
              'enUnit': 'Unit 2: Fruit Crops Production and Management',
              'enDesc': 'Classification, propagation, nursery management, orchard techniques, post-harvest handling, and floriculture.',
            },
            {
              'id': 'agr_g12_u3',
              'grade': 12,
              'enUnit': 'Unit 3: Root and Tuber Crops Production and Management',
              'enDesc': 'Classification, importance, production challenges, management, and post-harvest handling.',
            },
            {
              'id': 'agr_g12_u4',
              'grade': 12,
              'enUnit': 'Unit 4: Coffee, Tea, and Spices Production and Management',
              'enDesc': 'Origin, ecology, propagation, nursery and field management, harvesting, processing, and economic importance.',
            },
            {
              'id': 'agr_g12_u5',
              'grade': 12,
              'enUnit': 'Unit 5: Introduction to Plant Biotechnology',
              'enDesc': 'Tissue culture, genetic engineering, applications, and benefits in crop improvement.',
            },
            {
              'id': 'agr_g12_u6',
              'grade': 12,
              'enUnit': 'Unit 6: Beef Cattle Production and Management',
              'enDesc': 'Breed selection, feeds and feeding, housing, disease control, and meat production and processing.',
            },
            {
              'id': 'agr_g12_u7',
              'grade': 12,
              'enUnit': 'Unit 7: Sheep and Goat Production and Management',
              'enDesc': 'Breeds and selection, feeds and feeding, housing, major diseases, and meat and milk production.',
            },
            {
              'id': 'agr_g12_u8',
              'grade': 12,
              'enUnit': 'Unit 8: Camel Production and Management',
              'enDesc': 'Camel breeds, feeds and feeding, housing, major diseases, and milk and meat production.',
            },
            {
              'id': 'agr_g12_u9',
              'grade': 12,
              'enUnit': 'Unit 9: Poultry Production and Management',
              'enDesc': 'Breeds, feeds and feeding, housing, incubation and hatchery, brooding, layers/broilers, and disease control.',
            },
            {
              'id': 'agr_g12_u10',
              'grade': 12,
              'enUnit': 'Unit 10: Fishery Production and Management',
              'enDesc': 'Aquaculture basics, fish anatomy, feeding, culture and rearing techniques, processing, and indigenous knowledge.',
            },
            {
              'id': 'agr_g12_u11',
              'grade': 12,
              'enUnit': 'Unit 11: Beekeeping',
              'enDesc': 'Bee biology, hive management, honey production, queen rearing, pest/disease protection, and indigenous apiculture.',
            },
            {
              'id': 'agr_g12_u12',
              'grade': 12,
              'enUnit': 'Unit 12: Nursery and Plantation Technology',
              'enDesc': 'Nursery establishment and layout, seed propagation, and plantation establishment and management.',
            },
            {
              'id': 'agr_g12_u13',
              'grade': 12,
              'enUnit': 'Unit 13: Basics of Agro-Forestry Systems and Practices',
              'enDesc': 'Agro-forestry definitions, significance, classification, species establishment, and sustainable farming.',
            },
            {
              'id': 'agr_g12_u14',
              'grade': 12,
              'enUnit': 'Unit 14: Soil and Water Conservation',
              'enDesc': 'Soil properties, soil erosion causes and impacts, conservation practices, and indigenous land management.',
            },
            {
              'id': 'agr_g12_u15',
              'grade': 12,
              'enUnit': 'Unit 15: Gender and Human Nutrition',
              'enDesc': 'Gender terminologies, gender roles in food production, women empowerment, and nutrition linkages.',
            },
            {
              'id': 'agr_g12_u16',
              'grade': 12,
              'enUnit': 'Unit 16: Safe Food Production and Postharvest Handling',
              'enDesc': 'Food safety hazards, contaminants, safe storage/handling, and indigenous practices.',
            },
            {
              'id': 'agr_g12_u17',
              'grade': 12,
              'enUnit': 'Unit 17: Application of Information and Communication Technologies (ICT) in Agriculture',
              'enDesc': 'Role and applications of ICT in agriculture, challenges, and solutions in Ethiopia.',
            },
          ];
        }
        return [];

      default:
        return [];
    }
  }
}
