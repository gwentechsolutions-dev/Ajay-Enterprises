import { DEFAULT_STATE, DEFAULT_STATE_CODE, INDIAN_STATES } from "@/lib/constants/geo-locations";

export const SAMPLE_CUSTOMER_TEMPLATE_ROWS = [
  {
    "S.No": 1,
    "Customer Name": "Sri Murugan Constructions Pvt Ltd",
    Address: "No. 42, Anna Salai, Guindy",
    City: "Chennai",
    State: "Tamil Nadu",
    Pincode: "600032",
    Mobile: "9840112233",
    GSTIN: "33AAACS1234F1Z5",
  },
  {
    "S.No": 2,
    "Customer Name": "Kaveri Infrastructure & Builders",
    Address: "Plot 18, Peenya Industrial Area Phase 2",
    City: "Bengaluru",
    State: "Karnataka",
    Pincode: "560058",
    Mobile: "9845098765",
    GSTIN: "29AABCK5678L1Z2",
  },
  {
    "S.No": 3,
    "Customer Name": "Raghavendra Civil Contractors",
    Address: "14/2, Gandhipuram Cross Cut Road",
    City: "Coimbatore",
    State: "Tamil Nadu",
    Pincode: "641012",
    Mobile: "",
    GSTIN: "",
  },
];

export const SAMPLE_CUSTOMER_SITE_TEMPLATE_ROWS = [
  {
    "S.No": 1,
    "Customer Name": "Sri Murugan Constructions Pvt Ltd",
    "Site Name": "Guindy IT Park Phase 2",
    "Site Address": "Plot 12, SIDCO Industrial Estate, Guindy",
    City: "Chennai",
    State: "Tamil Nadu",
    Pincode: "600032",
    Phone: "9840112233",
    "Site In-Charge": "Karthik Raja",
    GSTIN: "33AAACS1234F1Z5",
  },
  {
    "S.No": 2,
    "Customer Name": "Sri Murugan Constructions Pvt Ltd",
    "Site Name": "OMR Sholinganallur Tower B",
    "Site Address": "No. 88, Rajiv Gandhi Salai, Sholinganallur",
    City: "Chennai",
    State: "Tamil Nadu",
    Pincode: "600119",
    Phone: "9840223344",
    "Site In-Charge": "Senthil Kumar",
    GSTIN: "33AAACS1234F1Z5",
  },
];

const STATE_ABBREVIATIONS: Record<string, string> = {
  TN: "Tamil Nadu",
  KA: "Karnataka",
  AP: "Andhra Pradesh",
  KL: "Kerala",
  TS: "Telangana",
  TG: "Telangana",
  PY: "Puducherry",
  MH: "Maharashtra",
  DL: "Delhi",
  GJ: "Gujarat",
  UP: "Uttar Pradesh",
  WB: "West Bengal",
  RJ: "Rajasthan",
  MP: "Madhya Pradesh",
  BR: "Bihar",
  PB: "Punjab",
  HR: "Haryana",
  OR: "Odisha",
  OD: "Odisha",
  AS: "Assam",
  JH: "Jharkhand",
  CG: "Chhattisgarh",
  UK: "Uttarakhand",
  GA: "Goa",
  HP: "Himachal Pradesh",
  JK: "Jammu and Kashmir",
  CH: "Chandigarh",
};

/**
 * Resolves a state name, abbreviation, or GST state code to a canonical
 * Indian state name + 2-digit GST state code.
 */
export function resolveIndianState(rawState?: string | null, exact = false): {
  state: string;
  stateCode: string;
  matched: boolean;
} {
  const cleaned = (rawState || "").trim();
  if (!cleaned) {
    return { state: DEFAULT_STATE, stateCode: DEFAULT_STATE_CODE, matched: false };
  }

  const upper = cleaned.toUpperCase();
  const abbrMatch = STATE_ABBREVIATIONS[upper];
  const targetName = abbrMatch || cleaned;
  const targetLower = targetName.toLowerCase();

  const found =
    INDIAN_STATES.find((s) => s.name.toLowerCase() === targetLower) ||
    INDIAN_STATES.find((s) => s.code === cleaned.padStart(2, "0")) ||
    (exact ? undefined : INDIAN_STATES.find((s) => s.name.toLowerCase().includes(targetLower)));

  if (found) {
    return { state: found.name, stateCode: found.code, matched: true };
  }

  return { state: cleaned, stateCode: DEFAULT_STATE_CODE, matched: false };
}
