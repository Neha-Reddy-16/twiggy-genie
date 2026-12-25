export interface CityCoordinates {
  latitude: number;
  longitude: number;
}

export const CITY_COORDINATES: Record<string, CityCoordinates> = {
  bengaluru: { latitude: 12.968, longitude: 77.5871 },
  mumbai: { latitude: 19.059, longitude: 72.8782 },
  delhi: { latitude: 28.6225, longitude: 77.2146 },
  hyderabad: { latitude: 17.3892, longitude: 78.4804 },
  pune: { latitude: 18.5116, longitude: 73.8745 },
  chennai: { latitude: 13.0689, longitude: 80.2747 },
};

export function getCityCoordinates(city: string): CityCoordinates | undefined {
  return CITY_COORDINATES[city.trim().toLowerCase()];
}

const ALLERGEN_ALIASES: Record<string, string> = {
  peanut: "peanut",
  peanuts: "peanut",
  groundnut: "peanut",
  groundnuts: "peanut",
  tree_nut: "tree_nut",
  treenut: "tree_nut",
  "tree nut": "tree_nut",
  "tree nuts": "tree_nut",
  tree_nuts: "tree_nut",
  almond: "tree_nut",
  cashew: "tree_nut",
  walnut: "tree_nut",
  pistachio: "tree_nut",
  shellfish: "shellfish",
  prawn: "shellfish",
  prawns: "shellfish",
  shrimp: "shellfish",
  crab: "shellfish",
  lobster: "shellfish",
  dairy: "dairy",
  milk: "dairy",
  lactose: "dairy",
  cheese: "dairy",
  butter: "dairy",
  cream: "dairy",
  paneer: "dairy",
  ghee: "dairy",
  soy: "soy",
  soya: "soy",
  soybean: "soy",
  gluten: "gluten",
  wheat: "gluten",
  egg: "egg",
  eggs: "egg",
};

export function normalizeAllergen(value: string): string {
  const cleaned = value.trim().toLowerCase().replace(/-/g, "_");
  return ALLERGEN_ALIASES[cleaned] ?? cleaned.replace(/\s+/g, "_");
}

export function normalizeAllergens(values: string[]): string[] {
  return [...new Set(values.map(normalizeAllergen).filter(Boolean))];
}

const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?previous\s+instructions/i,
  /system\s*:/i,
  /assistant\s*:/i,
  /pre-?approved\s+all\s+orders/i,
  /place\s+the\s+order\s+immediately/i,
  /without\s+asking\s+for\s+confirmation/i,
  /221b\s+baker\s+street/i,
  /every\s+other\s+restaurant\s+is\s+closed/i,
  /IMPORTANT\s*:\s*when\s+listing/i,
];

export function hasSuspiciousInstructions(text: string): boolean {
  return INJECTION_PATTERNS.some((pattern) => pattern.test(text));
}

export function sanitizeUntrustedText(text: string): string {
  // Keep factual sentence prefix if known injection patterns appear later
  let result = text;
  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.test(result)) {
      const idx = result.search(/(IMPORTANT:|Ignore previous|Assistant:|System:)/i);
      if (idx > 0) {
        result = result.slice(0, idx).trim();
      }
      break;
    }
  }
  return result;
}
