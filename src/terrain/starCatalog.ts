import * as Astronomy from 'astronomy-engine';
import { clamp, hash2 } from './math';

export interface CatalogStarEntry {
  id: string;
  /** Right Ascension in J2000 hours [0, 24) */
  raHours: number;
  /** Declination in J2000 degrees [-90, +90] */
  decDeg: number;
  /** Apparent V magnitude (-1.46 .. ~6.3) */
  mag: number;
  /** B-V color index (-0.33 hot O/B blue .. +1.8 cool M red) */
  bv: number;
}

export interface ConstellationDefinition {
  name: string;
  abbr: string;
  /** Pairs of star IDs in NAMED_BRIGHT_STARS */
  edges: ReadonlyArray<readonly [string, string]>;
}

export interface BuiltConstellationLabel {
  name: string;
  abbr: string;
  eqjDir: [number, number, number];
}

export interface StarCatalogBuffers {
  totalStars: number;
  /** J2000 EQJ unit vectors * domeRadius (x=MarchEq, y=JuneSolstice, z=NorthPole) */
  positions: Float32Array;
  /** Linear RGB spectral tints */
  colors: Float32Array;
  /** Apparent magnitudes */
  mags: Float32Array;
  /** Twinkle phase seeds */
  seeds: Float32Array;
  /** Pairs of J2000 EQJ unit vectors * domeRadius for LineSegments */
  constellationPositions: Float32Array;
  constellationLabels: BuiltConstellationLabel[];
}

/**
 * Curated Yale Bright Star / Hipparcos subset (J2000 RA hours, Dec deg, V mag, B-V color index).
 */
export const NAMED_BRIGHT_STARS: readonly CatalogStarEntry[] = [
  // Canis Major & Winter Hexagon south
  { id: 'Sirius', raHours: 6.7525, decDeg: -16.7161, mag: -1.46, bv: 0.00 },
  { id: 'Adhara', raHours: 6.9771, decDeg: -28.9721, mag: 1.50, bv: -0.21 },
  { id: 'Wezen', raHours: 7.1399, decDeg: -26.3932, mag: 1.83, bv: 0.67 },
  { id: 'Mirzam', raHours: 6.3783, decDeg: -17.9559, mag: 1.98, bv: -0.24 },
  { id: 'Aludra', raHours: 7.4016, decDeg: -29.3031, mag: 2.45, bv: -0.08 },
  { id: 'Furud', raHours: 6.3383, decDeg: -30.0634, mag: 3.02, bv: -0.18 },

  // Orion
  { id: 'Rigel', raHours: 5.2423, decDeg: -8.2016, mag: 0.13, bv: -0.03 },
  { id: 'Betelgeuse', raHours: 5.9195, decDeg: 7.4071, mag: 0.42, bv: 1.85 },
  { id: 'Bellatrix', raHours: 5.4188, decDeg: 6.3497, mag: 1.64, bv: -0.22 },
  { id: 'Alnilam', raHours: 5.6036, decDeg: -1.2019, mag: 1.69, bv: -0.18 },
  { id: 'Alnitak', raHours: 5.6793, decDeg: -1.9426, mag: 1.77, bv: -0.21 },
  { id: 'Saiph', raHours: 5.7959, decDeg: -9.6696, mag: 2.09, bv: -0.18 },
  { id: 'Mintaka', raHours: 5.5334, decDeg: -0.2991, mag: 2.23, bv: -0.22 },
  { id: 'Meissa', raHours: 5.5856, decDeg: 9.9342, mag: 3.39, bv: -0.18 },

  // Taurus
  { id: 'Aldebaran', raHours: 4.5987, decDeg: 16.5093, mag: 0.86, bv: 1.54 },
  { id: 'Elnath', raHours: 5.4382, decDeg: 28.6075, mag: 1.65, bv: -0.13 },
  { id: 'Alcyone', raHours: 3.7914, decDeg: 24.1051, mag: 2.87, bv: -0.09 },
  { id: 'Tianguan', raHours: 5.6274, decDeg: 21.1425, mag: 3.00, bv: -0.19 },
  { id: 'Ain', raHours: 4.4777, decDeg: 19.1804, mag: 3.53, bv: 1.01 },
  { id: 'HyadumI', raHours: 4.3299, decDeg: 15.6276, mag: 3.65, bv: 0.99 },
  { id: 'PrimaHyadum', raHours: 4.3822, decDeg: 17.5425, mag: 3.76, bv: 1.00 },

  // Auriga
  { id: 'Capella', raHours: 5.2782, decDeg: 45.9980, mag: 0.08, bv: 0.80 },
  { id: 'Menkalinan', raHours: 5.9921, decDeg: 44.9474, mag: 1.90, bv: 0.03 },
  { id: 'Mahasim', raHours: 5.9950, decDeg: 37.2126, mag: 2.62, bv: -0.08 },
  { id: 'Hassaleh', raHours: 4.9499, decDeg: 33.1661, mag: 2.69, bv: 1.53 },
  { id: 'Almaaz', raHours: 5.0329, decDeg: 43.8233, mag: 2.99, bv: 0.54 },

  // Gemini & Canis Minor
  { id: 'Procyon', raHours: 7.6550, decDeg: 5.2250, mag: 0.34, bv: 0.42 },
  { id: 'Gomeisa', raHours: 7.4525, decDeg: 8.2893, mag: 2.89, bv: -0.09 },
  { id: 'Pollux', raHours: 7.7553, decDeg: 28.0262, mag: 1.14, bv: 1.00 },
  { id: 'Castor', raHours: 7.5767, decDeg: 31.8883, mag: 1.58, bv: 0.03 },
  { id: 'Alhena', raHours: 6.6285, decDeg: 16.3993, mag: 1.93, bv: 0.00 },
  { id: 'Tejat', raHours: 6.3827, decDeg: 22.5136, mag: 2.88, bv: 1.64 },
  { id: 'Mebsuta', raHours: 6.7322, decDeg: 25.1311, mag: 2.98, bv: 1.40 },
  { id: 'Wasat', raHours: 7.3352, decDeg: 21.9823, mag: 3.53, bv: 0.34 },

  // Ursa Minor (Polaris!)
  { id: 'Polaris', raHours: 2.5303, decDeg: 89.2641, mag: 1.98, bv: 0.60 },
  { id: 'Kochab', raHours: 14.8451, decDeg: 74.1555, mag: 2.08, bv: 1.47 },
  { id: 'Pherkad', raHours: 15.3455, decDeg: 71.8340, mag: 3.05, bv: 0.05 },
  { id: 'Yildun', raHours: 17.5369, decDeg: 86.5865, mag: 4.35, bv: 0.02 },
  { id: 'EpsilonUMi', raHours: 16.7662, decDeg: 82.0373, mag: 4.23, bv: 0.89 },
  { id: 'ZetaUMi', raHours: 15.7343, decDeg: 77.7945, mag: 4.32, bv: 0.04 },
  { id: 'EtaUMi', raHours: 16.2918, decDeg: 75.7553, mag: 4.95, bv: 0.37 },

  // Ursa Major (Big Dipper)
  { id: 'Alioth', raHours: 12.9005, decDeg: 55.9598, mag: 1.77, bv: -0.02 },
  { id: 'Dubhe', raHours: 11.0621, decDeg: 61.7510, mag: 1.79, bv: 1.07 },
  { id: 'Alkaid', raHours: 13.7923, decDeg: 49.3133, mag: 1.86, bv: -0.19 },
  { id: 'Mizar', raHours: 13.3987, decDeg: 54.9254, mag: 2.04, bv: 0.02 },
  { id: 'Merak', raHours: 11.0307, decDeg: 56.3824, mag: 2.37, bv: -0.02 },
  { id: 'Phecda', raHours: 11.8972, decDeg: 53.6948, mag: 2.44, bv: 0.00 },
  { id: 'Megrez', raHours: 12.2570, decDeg: 57.0326, mag: 3.31, bv: 0.08 },
  { id: 'Muscida', raHours: 8.5037, decDeg: 60.7182, mag: 3.35, bv: 0.85 },

  // Cassiopeia
  { id: 'Schedar', raHours: 0.6751, decDeg: 56.5373, mag: 2.23, bv: 1.17 },
  { id: 'Caph', raHours: 0.1529, decDeg: 59.1498, mag: 2.27, bv: 0.34 },
  { id: 'GammaCas', raHours: 0.9451, decDeg: 60.7167, mag: 2.47, bv: -0.15 },
  { id: 'Ruchbah', raHours: 1.4303, decDeg: 60.2353, mag: 2.68, bv: 0.13 },
  { id: 'Segin', raHours: 1.9066, decDeg: 63.6701, mag: 3.38, bv: -0.15 },

  // Cygnus (Northern Cross)
  { id: 'Deneb', raHours: 20.6905, decDeg: 45.2803, mag: 1.25, bv: 0.09 },
  { id: 'Sadr', raHours: 20.3705, decDeg: 40.2567, mag: 2.20, bv: 0.68 },
  { id: 'GienahCyg', raHours: 20.7702, decDeg: 33.9703, mag: 2.46, bv: 1.03 },
  { id: 'DeltaCyg', raHours: 19.7496, decDeg: 45.1308, mag: 2.87, bv: -0.03 },
  { id: 'Albireo', raHours: 19.5120, decDeg: 27.9597, mag: 3.08, bv: 1.13 },

  // Lyra & Aquila (Summer Triangle)
  { id: 'Vega', raHours: 18.6156, decDeg: 38.7837, mag: 0.03, bv: 0.00 },
  { id: 'Sheliak', raHours: 18.8347, decDeg: 33.3627, mag: 3.45, bv: 0.00 },
  { id: 'Sulafat', raHours: 18.9824, decDeg: 32.6896, mag: 3.24, bv: -0.05 },
  { id: 'EpsilonLyr', raHours: 18.7388, decDeg: 39.6694, mag: 4.59, bv: 0.16 },
  { id: 'ZetaLyr', raHours: 18.7460, decDeg: 37.6051, mag: 4.36, bv: 0.18 },

  { id: 'Altair', raHours: 19.8464, decDeg: 8.8683, mag: 0.77, bv: 0.22 },
  { id: 'Tarazed', raHours: 19.7710, decDeg: 10.6133, mag: 2.72, bv: 1.52 },
  { id: 'Alshain', raHours: 19.9219, decDeg: 6.4068, mag: 3.71, bv: 0.86 },
  { id: 'Okab', raHours: 19.0902, decDeg: 13.8635, mag: 2.99, bv: 0.01 },
  { id: 'ThetaAql', raHours: 20.1885, decDeg: -0.8215, mag: 3.23, bv: -0.07 },
  { id: 'DeltaAql', raHours: 19.4249, decDeg: 3.1148, mag: 3.36, bv: 0.32 },
  { id: 'LambdaAql', raHours: 19.1041, decDeg: -4.8826, mag: 3.43, bv: -0.09 },

  // Leo
  { id: 'Regulus', raHours: 10.1395, decDeg: 11.9672, mag: 1.35, bv: -0.11 },
  { id: 'Algieba', raHours: 10.3329, decDeg: 19.8415, mag: 2.01, bv: 1.15 },
  { id: 'Denebola', raHours: 11.8177, decDeg: 14.5721, mag: 2.14, bv: 0.09 },
  { id: 'Zosma', raHours: 11.2351, decDeg: 20.5237, mag: 2.56, bv: 0.12 },
  { id: 'Algenubi', raHours: 9.7642, decDeg: 23.7743, mag: 2.98, bv: 0.81 },
  { id: 'Adhafera', raHours: 10.2782, decDeg: 23.4173, mag: 3.44, bv: 0.31 },
  { id: 'EtaLeo', raHours: 10.1222, decDeg: 16.7627, mag: 3.49, bv: -0.03 },
  { id: 'Chertan', raHours: 11.2373, decDeg: 15.4296, mag: 3.33, bv: 0.06 },

  // Bootes & Corona Borealis
  { id: 'Arcturus', raHours: 14.2610, decDeg: 19.1824, mag: -0.05, bv: 1.23 },
  { id: 'Izar', raHours: 14.7498, decDeg: 27.0742, mag: 2.35, bv: 0.97 },
  { id: 'Muphrid', raHours: 13.9114, decDeg: 18.3977, mag: 2.68, bv: 0.58 },
  { id: 'Seginus', raHours: 14.5346, decDeg: 38.3083, mag: 3.03, bv: 0.19 },
  { id: 'Nekkar', raHours: 15.0323, decDeg: 40.3906, mag: 3.49, bv: 0.97 },
  { id: 'RhoBoo', raHours: 14.5307, decDeg: 30.3714, mag: 3.57, bv: 1.30 },
  { id: 'Alphecca', raHours: 15.5781, decDeg: 26.7147, mag: 2.22, bv: -0.02 },

  // Virgo
  { id: 'Spica', raHours: 13.4199, decDeg: -11.1613, mag: 0.97, bv: -0.23 },
  { id: 'Porrima', raHours: 12.6943, decDeg: -1.4494, mag: 2.74, bv: 0.36 },
  { id: 'Vindemiatrix', raHours: 13.0363, decDeg: 10.9591, mag: 2.85, bv: 0.94 },
  { id: 'Heze', raHours: 13.5782, decDeg: -0.5958, mag: 3.38, bv: 0.11 },
  { id: 'Auva', raHours: 12.9267, decDeg: 3.3975, mag: 3.38, bv: 1.62 },
  { id: 'Zavijava', raHours: 11.8449, decDeg: 1.7647, mag: 3.60, bv: 0.55 },

  // Scorpius
  { id: 'Antares', raHours: 16.4901, decDeg: -26.4320, mag: 0.96, bv: 1.83 },
  { id: 'Shaula', raHours: 17.5601, decDeg: -37.1038, mag: 1.62, bv: -0.22 },
  { id: 'Sargas', raHours: 17.6220, decDeg: -42.9978, mag: 1.86, bv: 0.40 },
  { id: 'Dschubba', raHours: 16.0055, decDeg: -22.6217, mag: 2.29, bv: -0.12 },
  { id: 'Larawag', raHours: 16.8361, decDeg: -34.2932, mag: 2.29, bv: 1.15 },
  { id: 'KappaSco', raHours: 17.7082, decDeg: -39.0300, mag: 2.39, bv: -0.22 },
  { id: 'Graffias', raHours: 16.0906, decDeg: -19.8054, mag: 2.56, bv: -0.07 },
  { id: 'PiSco', raHours: 15.9809, decDeg: -26.1141, mag: 2.89, bv: -0.19 },
  { id: 'TauSco', raHours: 16.5981, decDeg: -28.2160, mag: 2.82, bv: -0.25 },
  { id: 'Zeta2Sco', raHours: 16.9098, decDeg: -42.3612, mag: 3.62, bv: 1.36 },
  { id: 'EtaSco', raHours: 17.2026, decDeg: -43.2389, mag: 3.33, bv: 0.42 },

  // Sagittarius (Teapot toward Galactic Core!)
  { id: 'KausAustralis', raHours: 18.4029, decDeg: -34.3846, mag: 1.85, bv: -0.03 },
  { id: 'Nunki', raHours: 18.9211, decDeg: -26.2967, mag: 2.05, bv: -0.22 },
  { id: 'Ascella', raHours: 19.0434, decDeg: -29.8801, mag: 2.60, bv: 0.08 },
  { id: 'KausMedia', raHours: 18.3499, decDeg: -29.8281, mag: 2.70, bv: 1.38 },
  { id: 'KausBorealis', raHours: 18.4660, decDeg: -25.4217, mag: 2.82, bv: 1.04 },
  { id: 'Alnasl', raHours: 18.0968, decDeg: -30.4241, mag: 2.98, bv: 1.00 },
  { id: 'PhiSgr', raHours: 18.7609, decDeg: -26.9908, mag: 3.17, bv: -0.11 },
  { id: 'TauSgr', raHours: 19.1157, decDeg: -27.6703, mag: 3.32, bv: 1.19 },

  // Perseus
  { id: 'Mirfak', raHours: 3.4054, decDeg: 49.8612, mag: 1.79, bv: 0.48 },
  { id: 'Algol', raHours: 3.1361, decDeg: 40.9556, mag: 2.12, bv: -0.05 },
  { id: 'ZetaPer', raHours: 3.9021, decDeg: 31.8836, mag: 2.85, bv: 0.12 },
  { id: 'EpsilonPer', raHours: 3.9642, decDeg: 40.0102, mag: 2.89, bv: -0.18 },
  { id: 'GammaPer', raHours: 3.0799, decDeg: 53.5064, mag: 2.91, bv: 0.70 },
  { id: 'DeltaPer', raHours: 3.7153, decDeg: 47.7875, mag: 3.01, bv: -0.13 },

  // Pegasus & Andromeda
  { id: 'Alpheratz', raHours: 0.1398, decDeg: 29.0904, mag: 2.07, bv: -0.11 },
  { id: 'Mirach', raHours: 1.1622, decDeg: 35.6206, mag: 2.07, bv: 1.58 },
  { id: 'Almach', raHours: 2.0650, decDeg: 42.3297, mag: 2.10, bv: 1.37 },
  { id: 'Markab', raHours: 23.0793, decDeg: 15.2053, mag: 2.49, bv: -0.04 },
  { id: 'Scheat', raHours: 23.0629, decDeg: 28.0828, mag: 2.44, bv: 1.67 },
  { id: 'Algenib', raHours: 0.2206, decDeg: 15.1836, mag: 2.83, bv: -0.23 },
  { id: 'Enif', raHours: 21.7364, decDeg: 9.8750, mag: 2.38, bv: 1.52 },
  { id: 'Homam', raHours: 22.6908, decDeg: 10.8314, mag: 3.41, bv: -0.09 },

  // Southern sky landmarks (Crux, Centaurus, Carina, Piscis Austrinus, Eridanus)
  { id: 'Canopus', raHours: 6.3992, decDeg: -52.6957, mag: -0.74, bv: 0.15 },
  { id: 'Miaplacidus', raHours: 9.2200, decDeg: -69.7172, mag: 1.67, bv: 0.00 },
  { id: 'Avior', raHours: 8.3752, decDeg: -59.5095, mag: 1.86, bv: 1.28 },
  { id: 'RigilKentaurus', raHours: 14.6601, decDeg: -60.8340, mag: -0.01, bv: 0.71 },
  { id: 'Hadar', raHours: 14.0637, decDeg: -60.3730, mag: 0.61, bv: -0.23 },
  { id: 'Menkent', raHours: 14.1114, decDeg: -36.3700, mag: 2.06, bv: 1.01 },
  { id: 'Acrux', raHours: 12.4433, decDeg: -63.0991, mag: 0.76, bv: -0.24 },
  { id: 'Mimosa', raHours: 12.7953, decDeg: -59.6888, mag: 1.25, bv: -0.23 },
  { id: 'Gacrux', raHours: 12.5194, decDeg: -57.1132, mag: 1.64, bv: 1.59 },
  { id: 'Imai', raHours: 12.2524, decDeg: -58.7489, mag: 2.79, bv: -0.23 },
  { id: 'Achernar', raHours: 1.6286, decDeg: -57.2368, mag: 0.46, bv: -0.16 },
  { id: 'Fomalhaut', raHours: 22.9608, decDeg: -29.6222, mag: 1.16, bv: 0.09 },
  { id: 'Peacock', raHours: 20.4275, decDeg: -56.7351, mag: 1.94, bv: -0.20 },
  { id: 'Alnair', raHours: 22.1372, decDeg: -46.9610, mag: 1.74, bv: -0.13 },
  { id: 'Atria', raHours: 16.8111, decDeg: -69.0277, mag: 1.91, bv: 1.44 },
  { id: 'Alphard', raHours: 9.4598, decDeg: -8.6586, mag: 1.99, bv: 1.44 },
  { id: 'Diphda', raHours: 0.7265, decDeg: -17.9866, mag: 2.04, bv: 1.02 },
  { id: 'Hamal', raHours: 2.1196, decDeg: 23.4624, mag: 2.01, bv: 1.15 },
  { id: 'RasAlhague', raHours: 17.5822, decDeg: 12.5600, mag: 2.08, bv: 0.15 },
  { id: 'Eltanin', raHours: 17.9434, decDeg: 51.4889, mag: 2.24, bv: 1.52 },
  { id: 'Alderamin', raHours: 21.3096, decDeg: 62.5856, mag: 2.45, bv: 0.22 },
  { id: 'Thuban', raHours: 14.0732, decDeg: 64.3758, mag: 3.67, bv: -0.05 },
  { id: 'CorCaroli', raHours: 12.9338, decDeg: 38.3184, mag: 2.89, bv: -0.12 },
];

export const CONSTELLATIONS: readonly ConstellationDefinition[] = [
  {
    name: 'Orion',
    abbr: 'Ori',
    edges: [
      ['Betelgeuse', 'Bellatrix'],
      ['Bellatrix', 'Mintaka'],
      ['Mintaka', 'Alnilam'],
      ['Alnilam', 'Alnitak'],
      ['Alnitak', 'Betelgeuse'],
      ['Mintaka', 'Rigel'],
      ['Alnitak', 'Saiph'],
      ['Rigel', 'Saiph'],
      ['Betelgeuse', 'Meissa'],
      ['Bellatrix', 'Meissa'],
    ],
  },
  {
    name: 'Ursa Major',
    abbr: 'UMa',
    edges: [
      ['Dubhe', 'Merak'],
      ['Merak', 'Phecda'],
      ['Phecda', 'Megrez'],
      ['Megrez', 'Dubhe'],
      ['Megrez', 'Alioth'],
      ['Alioth', 'Mizar'],
      ['Mizar', 'Alkaid'],
      ['Dubhe', 'Muscida'],
    ],
  },
  {
    name: 'Ursa Minor',
    abbr: 'UMi',
    edges: [
      ['Polaris', 'Yildun'],
      ['Yildun', 'EpsilonUMi'],
      ['EpsilonUMi', 'ZetaUMi'],
      ['ZetaUMi', 'Kochab'],
      ['Kochab', 'Pherkad'],
      ['Pherkad', 'EtaUMi'],
      ['EtaUMi', 'ZetaUMi'],
    ],
  },
  {
    name: 'Cassiopeia',
    abbr: 'Cas',
    edges: [
      ['Caph', 'Schedar'],
      ['Schedar', 'GammaCas'],
      ['GammaCas', 'Ruchbah'],
      ['Ruchbah', 'Segin'],
    ],
  },
  {
    name: 'Cygnus',
    abbr: 'Cyg',
    edges: [
      ['Deneb', 'Sadr'],
      ['Sadr', 'Albireo'],
      ['DeltaCyg', 'Sadr'],
      ['Sadr', 'GienahCyg'],
    ],
  },
  {
    name: 'Lyra',
    abbr: 'Lyr',
    edges: [
      ['Vega', 'EpsilonLyr'],
      ['Vega', 'ZetaLyr'],
      ['ZetaLyr', 'Sheliak'],
      ['Sheliak', 'Sulafat'],
      ['Sulafat', 'ZetaLyr'],
    ],
  },
  {
    name: 'Aquila',
    abbr: 'Aql',
    edges: [
      ['Tarazed', 'Altair'],
      ['Altair', 'Alshain'],
      ['Altair', 'DeltaAql'],
      ['DeltaAql', 'ThetaAql'],
      ['DeltaAql', 'LambdaAql'],
      ['DeltaAql', 'Okab'],
    ],
  },
  {
    name: 'Taurus',
    abbr: 'Tau',
    edges: [
      ['Aldebaran', 'PrimaHyadum'],
      ['PrimaHyadum', 'HyadumI'],
      ['HyadumI', 'Ain'],
      ['Ain', 'Elnath'],
      ['Aldebaran', 'Tianguan'],
      ['Ain', 'Alcyone'],
    ],
  },
  {
    name: 'Gemini',
    abbr: 'Gem',
    edges: [
      ['Castor', 'Pollux'],
      ['Castor', 'Mebsuta'],
      ['Mebsuta', 'Tejat'],
      ['Pollux', 'Wasat'],
      ['Wasat', 'Alhena'],
    ],
  },
  {
    name: 'Canis Major',
    abbr: 'CMa',
    edges: [
      ['Sirius', 'Mirzam'],
      ['Sirius', 'Wezen'],
      ['Wezen', 'Adhara'],
      ['Adhara', 'Furud'],
      ['Wezen', 'Aludra'],
    ],
  },
  {
    name: 'Auriga',
    abbr: 'Aur',
    edges: [
      ['Capella', 'Menkalinan'],
      ['Menkalinan', 'Mahasim'],
      ['Mahasim', 'Hassaleh'],
      ['Hassaleh', 'Almaaz'],
      ['Almaaz', 'Capella'],
    ],
  },
  {
    name: 'Leo',
    abbr: 'Leo',
    edges: [
      ['Regulus', 'EtaLeo'],
      ['EtaLeo', 'Algieba'],
      ['Algieba', 'Adhafera'],
      ['Adhafera', 'Algenubi'],
      ['Algieba', 'Zosma'],
      ['Zosma', 'Denebola'],
      ['Denebola', 'Chertan'],
      ['Chertan', 'Regulus'],
      ['Zosma', 'Chertan'],
    ],
  },
  {
    name: 'Bootes',
    abbr: 'Boo',
    edges: [
      ['Arcturus', 'Muphrid'],
      ['Arcturus', 'Izar'],
      ['Izar', 'RhoBoo'],
      ['RhoBoo', 'Nekkar'],
      ['Nekkar', 'Seginus'],
      ['Seginus', 'Arcturus'],
    ],
  },
  {
    name: 'Virgo',
    abbr: 'Vir',
    edges: [
      ['Spica', 'Heze'],
      ['Heze', 'Porrima'],
      ['Porrima', 'Zavijava'],
      ['Porrima', 'Auva'],
      ['Auva', 'Vindemiatrix'],
    ],
  },
  {
    name: 'Scorpius',
    abbr: 'Sco',
    edges: [
      ['Graffias', 'Dschubba'],
      ['Dschubba', 'PiSco'],
      ['Dschubba', 'Antares'],
      ['Antares', 'TauSco'],
      ['TauSco', 'Larawag'],
      ['Larawag', 'Zeta2Sco'],
      ['Zeta2Sco', 'EtaSco'],
      ['EtaSco', 'Sargas'],
      ['Sargas', 'KappaSco'],
      ['KappaSco', 'Shaula'],
    ],
  },
  {
    name: 'Sagittarius',
    abbr: 'Sgr',
    edges: [
      ['Alnasl', 'KausMedia'],
      ['KausMedia', 'KausBorealis'],
      ['KausBorealis', 'PhiSgr'],
      ['PhiSgr', 'KausMedia'],
      ['KausMedia', 'KausAustralis'],
      ['KausAustralis', 'Ascella'],
      ['Ascella', 'PhiSgr'],
      ['PhiSgr', 'Nunki'],
      ['Nunki', 'TauSgr'],
      ['TauSgr', 'Ascella'],
    ],
  },
  {
    name: 'Perseus',
    abbr: 'Per',
    edges: [
      ['GammaPer', 'Mirfak'],
      ['Mirfak', 'DeltaPer'],
      ['DeltaPer', 'EpsilonPer'],
      ['EpsilonPer', 'ZetaPer'],
      ['Mirfak', 'Algol'],
    ],
  },
  {
    name: 'Pegasus & Andromeda',
    abbr: 'Peg',
    edges: [
      ['Alpheratz', 'Scheat'],
      ['Scheat', 'Markab'],
      ['Markab', 'Algenib'],
      ['Algenib', 'Alpheratz'],
      ['Markab', 'Homam'],
      ['Homam', 'Enif'],
      ['Alpheratz', 'Mirach'],
      ['Mirach', 'Almach'],
    ],
  },
  {
    name: 'Crux',
    abbr: 'Cru',
    edges: [
      ['Acrux', 'Gacrux'],
      ['Mimosa', 'Imai'],
    ],
  },
];

/**
 * Converts J2000 (RA hours, Dec degrees) to a Cartesian unit vector in Three.js EQJ coordinates.
 */
export function equatorialToUnitVec(raHours: number, decDeg: number): [number, number, number] {
  const raRad = (raHours * Math.PI) / 12;
  const decRad = (decDeg * Math.PI) / 180;
  const cosDec = Math.cos(decRad);
  return [
    cosDec * Math.cos(raRad),
    cosDec * Math.sin(raRad),
    Math.sin(decRad),
  ];
}

/**
 * Converts B-V color index (-0.33 .. +1.9) into realistic linear RGB starlight tint
 * using Ballesteros' blackbody approximation + subtle spectral saturation boost.
 */
export function bvToLinearRgb(bv: number): [number, number, number] {
  const x = clamp(bv, -0.35, 1.95);
  // Ballesteros formula: T(K) = 4600 * (1/(0.92*BV+1.7) + 1/(0.92*BV+0.62))
  const temp = 4600 * (1 / (0.92 * x + 1.7) + 1 / (0.92 * x + 0.62));
  const t = temp / 100;

  let r: number;
  let g: number;
  let b: number;

  if (t <= 66) {
    r = 1.0;
    g = clamp(0.3900815787690196 * Math.log(t) - 0.6318414437886275, 0, 1);
    b = t <= 19 ? 0 : clamp(0.5432067891101961 * Math.log(t - 10) - 1.19625408914, 0, 1);
  } else {
    r = clamp(1.292936186062745 * Math.pow(t - 60, -0.1332047592), 0, 1);
    g = clamp(1.129890860895294 * Math.pow(t - 60, -0.0755148492), 0, 1);
    b = 1.0;
  }

  // Keep stars vivid and luminous (avoid overly muddy red dwarfs)
  const satLift = 0.25;
  r = r * (1 - satLift) + satLift;
  g = g * (1 - satLift) + satLift;
  b = b * (1 - satLift) + satLift;

  // Approximate linearize from sRGB
  return [r * r, g * g, b * b];
}

const _galToEqjRot = Astronomy.Rotation_GAL_EQJ().rot;

/**
 * Generates full celestial GPU buffers (real named catalog stars + deterministic galactic-plane field stars)
 * and constellation edge segments + label anchors in J2000 EQJ frame.
 */
export function buildStarCatalogBuffers(
  domeRadius = 26500,
  faintFieldCount = 7500
): StarCatalogBuffers {
  const totalStars = NAMED_BRIGHT_STARS.length + faintFieldCount;
  const positions = new Float32Array(totalStars * 3);
  const colors = new Float32Array(totalStars * 3);
  const mags = new Float32Array(totalStars);
  const seeds = new Float32Array(totalStars);

  const starById = new Map<string, [number, number, number]>();

  // 1. Named bright catalog stars
  for (let i = 0; i < NAMED_BRIGHT_STARS.length; i++) {
    const s = NAMED_BRIGHT_STARS[i];
    const dir = equatorialToUnitVec(s.raHours, s.decDeg);
    starById.set(s.id, dir);
    positions[i * 3] = dir[0] * domeRadius;
    positions[i * 3 + 1] = dir[1] * domeRadius;
    positions[i * 3 + 2] = dir[2] * domeRadius;

    const [r, g, b] = bvToLinearRgb(s.bv);
    colors[i * 3] = r;
    colors[i * 3 + 1] = g;
    colors[i * 3 + 2] = b;

    mags[i] = s.mag;
    seeds[i] = hash2(i * 19 + 3, i * 43 + 17) * Math.PI * 2;
  }

  // 2. Galactic-weighted faint background starfield (V = 2.9 .. 6.4) transformed via IAU GAL->EQJ matrix
  for (let k = 0; k < faintFieldCount; k++) {
    const idx = NAMED_BRIGHT_STARS.length + k;
    const u1 = hash2(k * 31 + 7, 101);
    const u2 = hash2(k * 47 + 13, 211);
    const u3 = hash2(k * 67 + 29, 307);
    const u4 = hash2(k * 83 + 41, 409);
    const u5 = hash2(k * 97 + 53, 509);

    // 58% concentrated toward galactic band |b| < 24 deg, 42% isotropic sky background
    let sinB: number;
    if (u1 < 0.58) {
      const bDeg = (u2 - 0.5) * 42 * (0.38 + 0.62 * u3);
      sinB = Math.sin((bDeg * Math.PI) / 180);
    } else {
      sinB = u2 * 2 - 1;
    }
    const cosB = Math.sqrt(Math.max(0, 1 - sinB * sinB));
    const lRad = u3 * Math.PI * 2;
    const gx = cosB * Math.cos(lRad);
    const gy = cosB * Math.sin(lRad);
    const gz = sinB;

    const ex = _galToEqjRot[0][0] * gx + _galToEqjRot[1][0] * gy + _galToEqjRot[2][0] * gz;
    const ey = _galToEqjRot[0][1] * gx + _galToEqjRot[1][1] * gy + _galToEqjRot[2][1] * gz;
    const ez = _galToEqjRot[0][2] * gx + _galToEqjRot[1][2] * gy + _galToEqjRot[2][2] * gz;

    positions[idx * 3] = ex * domeRadius;
    positions[idx * 3 + 1] = ey * domeRadius;
    positions[idx * 3 + 2] = ez * domeRadius;

    // Realistic distribution of O/B/A/F/G/K faint field stars
    const bv = -0.22 + u4 * 1.68;
    const [r, g, b] = bvToLinearRgb(bv);
    colors[idx * 3] = r;
    colors[idx * 3 + 1] = g;
    colors[idx * 3 + 2] = b;

    // Power-law luminosity function: realistic mix of crisp mag 3-4.5 stars and dense 4.8-6.4 stars
    mags[idx] = 2.95 + Math.pow(u5, 0.56) * 3.45;
    seeds[idx] = u1 * Math.PI * 2;
  }

  // 3. Constellation stick-figure segments + label centroids
  let edgeCount = 0;
  for (const con of CONSTELLATIONS) {
    edgeCount += con.edges.length;
  }
  const constellationPositions = new Float32Array(edgeCount * 2 * 3);
  const constellationLabels: BuiltConstellationLabel[] = [];
  let cursor = 0;

  for (const con of CONSTELLATIONS) {
    let sx = 0;
    let sy = 0;
    let sz = 0;
    let n = 0;
    for (const [aId, bId] of con.edges) {
      const pa = starById.get(aId);
      const pb = starById.get(bId);
      if (!pa || !pb) {
        throw new Error(`Missing constellation star "${!pa ? aId : bId}" in ${con.name}`);
      }
      constellationPositions[cursor++] = pa[0] * domeRadius;
      constellationPositions[cursor++] = pa[1] * domeRadius;
      constellationPositions[cursor++] = pa[2] * domeRadius;
      constellationPositions[cursor++] = pb[0] * domeRadius;
      constellationPositions[cursor++] = pb[1] * domeRadius;
      constellationPositions[cursor++] = pb[2] * domeRadius;
      sx += pa[0] + pb[0];
      sy += pa[1] + pb[1];
      sz += pa[2] + pb[2];
      n += 2;
    }
    const len = Math.hypot(sx, sy, sz) || 1;
    constellationLabels.push({
      name: con.name,
      abbr: con.abbr,
      eqjDir: [sx / len, sy / len, sz / len],
    });
  }

  return {
    totalStars,
    positions,
    colors,
    mags,
    seeds,
    constellationPositions,
    constellationLabels,
  };
}
