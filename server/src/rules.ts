// Deterministic DGCA rules engine.
// Source: DGCA Civil Aviation Requirements, Section 3, Series M, Part IV,
// Issue I, Rev. 4 dated 25 Jan 2023 (effective 15 Feb 2023) — full text read
// from the DGCA CAR PDF hosted by IndiGo:
// https://www.goindigo.in/content/dam/s6web/in/en/assets/static-pages/conditions-of-carriage/D3M_M4_R4_Jan2023.pdf
// Refund timelines: CAR Section 3, Series M, Part II, Rev. 3 dated 24 Feb 2026
// (in force 26 Mar 2026), cross-checked across secondary reporting.
// The model never decides entitlements; this table does.

export type Facts = {
  airline: string;
  flightNumber: string;
  origin: string;
  destination: string;
  flightDate: string;
  departureTime: string;
  disruptionType: "cancelled" | "delayed" | "denied_boarding";
  reasonCategory:
    | "fog_weather"
    | "atc"
    | "technical"
    | "crew_operations"
    | "overbooking"
    | "security"
    | "other"
    | "unknown";
  reasonText: string;
  noticeTiming: "over_2_weeks" | "2_weeks_to_24h" | "under_24h" | "at_airport" | "unknown";
  blockTimeHours: number | null;
  delayHours: number | null;
  checkedIn: boolean | null;
  contactProvided: boolean | null;
  bookingChannel: "airline_direct" | "agent_portal" | "unknown";
  paymentMethod: "credit_card" | "cash" | "other" | "unknown";
  fareInr: number | null;
  // Involuntary downgrade (CAR para 3.5.1): carried in a lower class than
  // ticketed, without the passenger choosing it. Null = not asked/unsure.
  downgraded?: boolean | null;
  // Full ticket cost including taxes — the para 3.5.1 base. Different from
  // fareInr (one-way basic fare + fuel charge, the compensation cap base).
  ticketCostInr?: number | null;
  preferredOption?: "alternate" | "refund" | "undecided";
  // Task 3 exact edge-case facts (all optional; absent = previous
  // bucket/generic behaviour, never guessed). Minutes avoid float
  // boundary errors at -1/at/+1 minute thresholds.
  noticeMinutesBeforeDeparture?: number | null;
  missedConnectionSameTicket?: boolean | null;
  alternateOffered?: boolean | null;
  alternateDepartureAfterOriginalMinutes?: number | null;
  passengerAcceptsAlternate?: boolean | null;
  volunteer?: boolean | null;
  confirmedTicket?: boolean | null;
  reportedOnTime?: boolean | null;
  // Para 3.2.2 applies only when boarding was denied due to the
  // para 3.2.1 over-capacity condition (confirmed, timely-reported
  // passengers exceeding available seats). Null/absent = not
  // established; reasonCategory "overbooking" also establishes it
  // unless this explicit fact says false.
  deniedDueOvercapacity?: boolean | null;
  // Para 3.2.3 connecting-flight facts: booked on connecting
  // flights and denied boarding on the first leg.
  bookedConnectingFlights?: boolean | null;
  deniedFirstLeg?: boolean | null;
  finalArrivalDelayMinutes?: number | null;
  sectorType?: "domestic" | "international" | null;
  downgradeDistanceKm?: number | null;
  // Source date/times the passenger entered (airport-local wall clock,
  // "YYYY-MM-DDTHH:MM"); derived minutes above decide entitlements,
  // these keep the case traceable/editable. Null/absent = not entered.
  notifiedAt?: string | null;
  revisedDepartureAt?: string | null;
  revisedCommunicatedAt?: string | null;
  alternateDepartureAt?: string | null;
  finalArrivalScheduledAt?: string | null;
  finalArrivalActualAt?: string | null;
};

export type VerdictItem = {
  title: string;
  detail: string;
  clause: string;
  status: "entitled" | "not_entitled" | "uncertain" | "ask";
};

export type Verdict = {
  headline: string;
  summary: string;
  items: VerdictItem[];
  nextSteps: string[];
  refundTimeline: string;
  extraordinary: boolean;
  // Round 3: the cause exactly as the airline stated it (their words, or
  // "not stated") — shown on every result so nobody has to guess whether
  // fog was actually the recorded cause.
  statedReason: string;
  // Round 3: non-null when the situation has a wrinkle this fixed table
  // cannot decide (denied boarding timings, agent/portal disputes,
  // long-haul/international sectors, unconfirmed cause…). The UI shows it
  // as a "needs a human look" outcome instead of a false-clean verdict.
  humanReview: string | null;
  disclaimer: string;
  // Round 4: how strong the recorded evidence is (strong/medium/weak),
  // from facts completeness only — never from the model's opinion.
  evidenceStrength: { level: "strong" | "medium" | "weak"; score: number; missing: string[]; note: string };
  // Round 5 Skeptic Mode: airline's claim vs what DGCA still requires.
  skeptic: { causeStatus: "claimed_unverified" | "stated" | "not_stated"; airlineClaims: string[]; dgcaRequires: string[]; note: string };
  // Round 5 live rule trace: parsed facts -> cause -> clauses applied.
  ruleTrace: { step: string; label: string; detail: string }[];
  rulesVersion: string;
  verifiedOn: string;
  // Review round 3: deterministic cross-field consistency. Contradictory
  // facts must be flagged, never turned into a clean entitled verdict or
  // a demand letter.
  consistency: { status: "ok" | "needs_information"; issues: string[] };
  // Hindi (Devanagari) plain-language result, generated deterministically
  // from the same verdict — never machine-translated entitlement text.
  hindi: { headline: string; summary: string; lines: string[]; asks: string[]; disclaimer: string };
};

// Versioned rules: bump RULES_VERSION whenever the table below changes, and
// re-verify against the official CAR text. Shown on every verdict so a user
// (or an airline officer) can see exactly which rules produced the answer.
export const RULES_VERSION = "FogRescue rules v1.5 · DGCA CAR Part IV Rev. 4 (25 Jan 2023) · CAR Part II Rev. 3 (2026) · MoCA fog memo 19 Dec 2025";
export const RULES_VERIFIED_ON = "1 Jan 2027";

// Printed on every result, claim letter, AirSewa pack, and shareable
// report. FogRescue's credibility rule: the reader must always be able to
// see that this is an independent summary, not the DGCA or a law firm.
export const DISCLAIMER =
  "Disclaimer: FogRescue is an independent information tool — not a law firm, not the DGCA, and not affiliated with any airline or AirSewa. This is a plain-language summary of the DGCA Civil Aviation Requirements; the official CAR text prevails, rules can change, and no outcome is guaranteed.";

const EXTRAORDINARY = new Set(["fog_weather", "atc", "security"]);

export function isExtraordinary(reason: Facts["reasonCategory"]): boolean {
  return EXTRAORDINARY.has(reason);
}

function inr(n: number): string {
  return "₹" + n.toLocaleString("en-IN");
}

function cancellationCompensationCap(blockTimeHours: number | null): { cap: number | null; label: string } {
  if (blockTimeHours == null) return { cap: null, label: "₹5,000 / ₹7,500 / ₹10,000 depending on block time" };
  if (blockTimeHours <= 1) return { cap: 5000, label: "₹5,000" };
  if (blockTimeHours <= 2) return { cap: 7500, label: "₹7,500" };
  return { cap: 10000, label: "₹10,000" };
}

export function refundTimelineText(f: Facts): string {
  if (f.bookingChannel === "agent_portal")
    return "Booked through an agent/portal: the airline must ensure the refund is completed within 14 working days (CAR Part II, Rev. 3). The airline stays responsible — do not let them push you only to the agent.";
  if (f.paymentMethod === "credit_card")
    return "Paid by credit card: refund within 7 days of cancellation, back to the card account (CAR Part II, Rev. 3).";
  if (f.paymentMethod === "cash")
    return "Paid in cash: immediate refund at the airline office where you bought the ticket (CAR Part II, Rev. 3).";
  return "Refund speed depends on how you paid: credit card within 7 days, cash immediately at the selling office, agent/portal bookings within 14 working days (CAR Part II, Rev. 3). A credit shell/voucher is your choice, never the airline's default.";
}

const REASON_LABELS: Record<Facts["reasonCategory"], string> = {
  fog_weather: "Fog / weather",
  atc: "Air traffic control",
  technical: "Technical (aircraft/maintenance)",
  crew_operations: "Crew / airline operations",
  overbooking: "Overbooking",
  security: "Security",
  other: "Other (as stated by the airline)",
  unknown: "Not stated by the airline",
};

/** The cause exactly as stated — the airline's own words win over the category. */
export function statedReasonText(f: Facts): string {
  const words = f.reasonText.trim();
  if (words) return words;
  return REASON_LABELS[f.reasonCategory];
}

export function evidenceStrength(f: Facts): Verdict["evidenceStrength"] {
  const checks: Array<[boolean, string]> = [
    [Boolean(f.airline.trim()), "Airline name"],
    [Boolean(f.flightNumber.trim()), "Flight number"],
    [Boolean(f.flightDate.trim()), "Flight date"],
    [Boolean(f.origin.trim() && f.destination.trim()), "Route (from → to)"],
    [f.reasonCategory !== "unknown", "Airline's stated cause, in writing"],
    [f.disruptionType !== "cancelled" || f.noticeMinutesBeforeDeparture != null || f.noticeTiming !== "unknown", "When the airline informed you (SMS/email timestamp)"],
    [f.blockTimeHours != null, "Flight duration / block time"],
    [f.disruptionType !== "delayed" || f.delayHours != null, "Expected delay in hours"],
  ];
  const missing = checks.filter(([ok]) => !ok).map(([, label]) => label);
  const score = Math.round(((checks.length - missing.length) / checks.length) * 100);
  const level = score >= 85 ? "strong" : score >= 55 ? "medium" : "weak";
  const note =
    level === "strong"
      ? "Legal facts recorded: the key facts are recorded (documents attached are counted separately in the evidence locker). Keep the airline message, ticket and receipts with timestamps."
      : level === "medium"
        ? "Legal facts partly recorded: the verdict stands, but filling the gaps below makes the claim much harder to refuse."
        : "Legal facts incomplete: several deciding facts are missing. Collect them before relying on the compensation lines.";
  return { level, score, missing, note };
}

export function buildSkeptic(f: Facts, items: VerdictItem[]): Verdict["skeptic"] {
  const extraordinary = isExtraordinary(f.reasonCategory);
  const causeStatus = f.reasonCategory === "unknown" ? "not_stated" : extraordinary ? "claimed_unverified" : "stated";
  const airlineClaims = [
    `Disruption: ${f.disruptionType.replace("_", " ")}`,
    `Stated cause: ${statedReasonText(f)}${causeStatus === "claimed_unverified" ? " (airline-claimed, not independently verified)" : ""}`,
    ...(extraordinary ? ["Implied claim: extraordinary circumstance, so no cash compensation"] : []),
  ];
  const dgcaRequires = items.filter(i=>i.status==="entitled").map(i=>`${i.title} (${i.clause})`);
  if (extraordinary) dgcaRequires.push("Written proof the cause was clearly attributable to weather/ATC/security for THIS flight (para 1.5 / 3.3.4)");
  const note = extraordinary
    ? "Fog, if proven, removes cash compensation only. It does not cancel alternate-flight/refund rights or applicable duty of care. Treat the fog claim as unverified until the airline shows the recorded cause and visibility/ATC evidence."
    : f.reasonCategory === "unknown"
      ? "No cause is recorded yet, so compensation cannot be decided. Alternate/refund and applicable care duties still apply; get the recorded cause in writing."
      : "The stated cause is not an extraordinary circumstance on its face, so the normal compensation and care rules are assessed below.";
  return { causeStatus, airlineClaims, dgcaRequires, note };
}
export function buildRuleTrace(f: Facts, items: VerdictItem[]): Verdict["ruleTrace"] {
  const parsed = [f.airline, f.flightNumber, [f.origin,f.destination].filter(Boolean).join(" \u2192 "), f.flightDate].filter(Boolean).join(" \u00b7 ") || "Flight facts incomplete";
  const clauses = [...new Set(items.map(i=>i.clause))].join("; ");
  return [
    { step: "1", label: "Message / facts parsed", detail: `${parsed} \u00b7 ${f.disruptionType.replace("_"," ")}` },
    { step: "2", label: "Cause assessed", detail: `${statedReasonText(f)}${isExtraordinary(f.reasonCategory) ? " \u2014 claimed extraordinary circumstance, unverified" : f.reasonCategory==="unknown" ? " \u2014 not stated, never assumed to be fog" : ""}` },
    { step: "3", label: "DGCA rule applied", detail: clauses || "CAR Part IV" },
  ];
}
export type EvidenceReadiness = { score: number; level: "ready"|"nearly"|"not_ready"; checklist: {label:string; done:boolean; hint:string}[]; note: string };
export function evidenceReadiness(f: Facts & {evidenceText:string; pnr:string; passengerName?:string; contactEmail?:string; hasAirlineReply?:boolean; hasComplaintRef?:boolean}): EvidenceReadiness {
  const checklist = [
    {label:"PNR / booking reference", done:Boolean(f.pnr.trim()), hint:"On your ticket / Manage Booking"},
    {label:"Flight number and date", done:Boolean(f.flightNumber.trim() && f.flightDate.trim()), hint:"Exact flight as booked"},
    {label:"Route recorded", done:Boolean(f.origin.trim() && f.destination.trim()), hint:"From and to airports"},
    {label:"Airline disruption message saved", done:Boolean(f.evidenceText.trim()), hint:"SMS/email screenshot with timestamp"},
    {label:"Stated cause in writing", done:f.reasonCategory!=="unknown", hint:"Ask airline for recorded cause for this flight"},
    {label:"Notice timing known", done:f.disruptionType!=="cancelled" || f.noticeMinutesBeforeDeparture!=null || f.noticeTiming!=="unknown", hint:"When airline informed you decides compensation"},
    {label:"Passenger name / contact for filing", done:Boolean((f.passengerName||"").trim() || (f.contactEmail||"").trim()), hint:"AirSewa asks who is filing"},
    {label:"Airline reply or complaint reference", done:Boolean(f.hasAirlineReply || f.hasComplaintRef), hint:"Complain to airline first; keep reference number"},
  ];
  const score=Math.round(checklist.filter(c=>c.done).length/checklist.length*100);
  const level=score>=85?"ready":score>=55?"nearly":"not_ready";
  return {score,level,checklist,note: level==="ready"?"Ready to file: attach ticket, disruption message, airline reply and any expense receipts on AirSewa.":level==="nearly"?"Nearly ready: fill the unchecked items first so AirSewa does not bounce the grievance for missing basics.":"Not ready yet: collect the unchecked basics before filing; keep expense receipts separately."};
}
export const HINDI_DISCLAIMER =
  "अस्वीकरण: FogRescue एक स्वतंत्र जानकारी उपकरण है — यह कोई लॉ फर्म नहीं है, DGCA नहीं है, और किसी एयरलाइन या AirSewa से जुड़ा नहीं है। यह DGCA नियमों का सरल सारांश है; आधिकारिक CAR पाठ ही मान्य है और किसी परिणाम की गारंटी नहीं है।";

function hindiRefundLine(f: Facts): string {
  if (f.bookingChannel === "agent_portal") return "एजेंट/पोर्टल बुकिंग: एयरलाइन को 14 कार्य-दिवसों के भीतर रिफंड पूरा करना होगा (CAR Part II, Rev. 3)।";
  if (f.paymentMethod === "credit_card") return "क्रेडिट कार्ड से भुगतान: 7 दिनों के भीतर कार्ड खाते में रिफंड (CAR Part II, Rev. 3)।";
  if (f.paymentMethod === "cash") return "नकद भुगतान: टिकट खरीदने वाले एयरलाइन कार्यालय से तुरंत रिफंड (CAR Part II, Rev. 3)।";
  return "रिफंड की गति भुगतान के तरीके पर निर्भर है: क्रेडिट कार्ड 7 दिन, नकद तुरंत, एजेंट/पोर्टल 14 कार्य-दिवस (CAR Part II, Rev. 3)।";
}

/** Deterministic Hindi result from the same facts/verdict. No LLM, no
 *  invented entitlement: every line mirrors an English verdict item. */
export function hindiVerdict(f: Facts, v: Omit<Verdict, "hindi">): Verdict["hindi"] {
  const disruption = f.disruptionType === "cancelled" ? "उड़ान रद्द हुई" : f.disruptionType === "delayed" ? "उड़ान में देरी हुई" : "बोर्डिंग से इनकार (denied boarding) हुआ";
  const headline = v.extraordinary && f.disruptionType === "cancelled"
    ? "कोहरे से उड़ान रद्द: दूसरी उड़ान या पूरा रिफंड — नकद मुआवज़ा तभी, जब कोहरा असली कारण न हो"
    : v.extraordinary && f.disruptionType === "delayed"
    ? "कोहरे से देरी: 6 घंटे से अधिक पर दूसरी उड़ान या पूरा रिफंड (para 3.4.2) — देरी मात्र पर निश्चित नकद मुआवज़ा नहीं"
    : `${disruption}: DGCA के तहत आपके अधिकार`;
  const summary = v.extraordinary
    ? (f.disruptionType === "delayed"
      ? "कोहरा/कम दृश्यता असाधारण परिस्थिति हो सकती है — देरी मात्र पर निश्चित नकद मुआवज़ा नहीं मिलता। 6 घंटे से अधिक की अपेक्षित देरी पर दूसरी उड़ान या पूरे रिफंड का चुनाव आपका है (para 3.4.2)। भोजन/होटल की सुविधा कोहरे में अनिश्चित है (para 3.4.4) — माँगें और रसीदें रखें। एयरलाइन को दर्ज कारण लिखित में बताना होगा।"
      : "कोहरा/कम दृश्यता आमतौर पर असाधारण परिस्थिति मानी जाती है — यदि सच में कोहरे के कारण व्यवधान हुआ, तो नकद मुआवज़ा नहीं मिलता। लेकिन यह छूट अपने-आप लागू नहीं होती: एयरलाइन को आपकी उड़ान का दर्ज कारण लिखित में बताना होगा। दूसरी उड़ान या पूरे रिफंड का चुनाव आपका है।")
    : "नीचे हर अधिकार उसके DGCA अनुच्छेद के साथ दिया गया है। जो तय नहीं है, उसे 'पक्का नहीं' लिखा गया है — अनुमान नहीं लगाया गया है।";
  const lines: string[] = []; const asks: string[] = [];
  const add=(line:string,ask=false)=>{lines.push(line); if(ask)asks.push(line);};
  const item=(re:RegExp)=>v.items.find(i=>re.test(i.title));
  const uncertain=(i?:VerdictItem)=>i && (i.status==="uncertain"||i.status==="ask");
  if(f.disruptionType==="delayed"){
    const alt=item(/Alternate flight within 6 hours|Past 6 hours/i);
    if(alt) add(uncertain(alt)?"6 घंटे से अधिक देरी पर दूसरी उड़ान या पूरे रिफंड का चुनाव माँगें — एयरलाइन से पुष्टि लें (para 3.4.2)।":"6 घंटे से अधिक देरी पर दूसरी उड़ान या पूरे रिफंड में से एक चुनना आपका हक़ है (para 3.4.2)।",true);
    if(item(/No fixed cash/i)) add("देरी मात्र पर निश्चित नकद मुआवज़ा नहीं मिलता (para 3.4)।");
    if(item(/must prove when/i)) add("एयरलाइन को साबित करना होगा कि उसने आपको कब सूचित किया (para 3.4.5)।",true);
  } else if(f.disruptionType==="cancelled"){
    if(item(/Alternate flight, if/i)) add("आप दूसरी (alternate) उड़ान ले सकते हैं, यदि आप यात्रा करना चाहते हैं (para 3.3.1)।",true);
    if(item(/Full refund, if/i)) add("दूसरी उड़ान न लें तो पूरे टिकट का रिफंड आपका चुनाव है; क्रेडिट शेल/वाउचर आपकी सहमति के बिना नहीं (para 3.3.1)।",true);
    if(item(/Cash compensation on top/i)) add("समय पर सूचना न मिलने पर पूरे रिफंड के ऊपर नकद मुआवज़ा भी देय है (para 3.3.2)।",true);
  } else {
    const comp=item(/Compensation:/i);
    if(comp && comp.status!=="not_entitled") add("बिना आपकी इच्छा के, सीटों से अधिक पुष्ट यात्रियों के कारण बोर्डिंग से इनकार पर एक-तरफ़ा मूल किराया + ईंधन शुल्क का 200% या 400% मुआवज़ा (सीमा सहित) देय हो सकता है (para 3.2.2)।",true);
    const vol=item(/Volunteers/i);
    if(vol && vol.status!=="not_entitled") add("सीटों से अधिक पुष्ट यात्री हों और हवाई अड्डे की सुविधा से संभव हो, तो एयरलाइन को पहले स्वयंसेवक माँगने चाहिए (para 3.2.1)।");
  }
  if(v.extraordinary && f.disruptionType!=="delayed") add("सिद्ध कोहरे/मौसम के कारण नकद मुआवज़ा नहीं मिलता (para 1.5 और 3.3.4)। एयरलाइन से लिखित में दर्ज कारण माँगें।",true);
  const meals=item(/Free meals|Meals\/refreshments|Meals \/ hotel/i);
  if(meals) add(uncertain(meals)?"भोजन/जलपान माँगें, पर कोहरे जैसी असाधारण परिस्थिति में यह पक्का अधिकार नहीं है (para 3.4.4)। रसीदें रखें।":"प्रतीक्षा के अनुसार मुफ़्त भोजन/जलपान देय है (para 3.4.1)। रसीदें संभालकर रखें।",true);
  if(item(/Meals not yet due|Meals after 2/i)) add("भोजन का समय उड़ान की लंबाई के अनुसार 2/3/4 घंटे की प्रतीक्षा पर आता है (para 3.4.1)।");
  const hotel=item(/Hotel accommodation|Hotel on overnight/i);
  if(hotel) add(uncertain(hotel)?"रात भर की देरी पर होटल और स्थानांतरण माँगें — कोहरे में पक्का नहीं है (para 3.4.3, 3.4.4)। रसीदें रखें।":"रात भर की देरी पर होटल और स्थानांतरण देय है (para 3.4.3)।",true);
  if(item(/Involuntary downgrade/i) && f.disruptionType!=="denied_boarding") add(`बिना आपकी पसंद के निचली श्रेणी में बैठाया गया तो टिकट लागत (कर सहित) का हिस्सा वापस मिलेगा — घरेलू 75%, अंतरराष्ट्रीय दूरी के अनुसार 30%/50%/75%${f.sectorType==="domestic"&&f.ticketCostInr?` — लगभग ${inr(Math.round(f.ticketCostInr*0.75))}`:""} (para 3.5.1)।`,true);
  if(item(/MoCA memo/i)) add("कोहरे के मौसम में MoCA के 19 Dec 2025 आदेश के तहत सुविधा माँगें — भोजन, दूसरी उड़ान, ज़रूरत पर होटल; यह पक्का अधिकार नहीं, अनिश्चित है। इससे नकद मुआवज़ा नहीं बनता।",true);
  lines.push(hindiRefundLine(f));
  lines.push("अगला कदम: एयरलाइन को लिखित शिकायत भेजें, शिकायत संदर्भ संख्या लें, फिर Nodal Officer और ज़रूरत पड़े तो AirSewa (airsewa.gov.in) पर शिकायत करें।");
  if (v.humanReview) lines.push("कुछ बातें इंसान को देखनी होंगी — ऊपर अंग्रेज़ी विवरण में 'needs a human look' पढ़ें या किसी की मदद लें।");
  return { headline, summary, lines, asks, disclaimer: HINDI_DISCLAIMER };
}

const KNOWN_AIRLINES = ["indigo","air india express","air india","akasa","spicejet","alliance air","star air","fly91","vistara","emirates","qatar airways","etihad","lufthansa","british airways","singapore airlines","thai airways","cathay pacific","air arabia","flydubai","srilankan","nepal airlines","biman","turkish airlines","klm","air france","virgin atlantic","united airlines","american airlines","delta","qantas","malaysia airlines","vietnam airlines","oman air","kuwait airways","saudia","gulf air","jazeera","salamair","drukair","maldivian","airasia","batik air","uzbekistan airways","azerbaijan airlines","aeroflot","swiss","austrian","finnair","ita airways","iberia","air canada","ana","jal","korean air","asiana","china southern","china eastern","air china","ethiopian"];
const KNOWN_FLIGHT_PREFIXES = new Set(["6E","AI","IX","QP","SG","9I","S5","IC","UK","EK","QR","EY","LH","BA","SQ","TG","CX","G9","FZ","UL","RA","BG","TK","KL","AF","VS","UA","AA","DL","QF","MH","VN","WY","KU","SV","GF","J9","OV","KB","Q2","AK","OD","HY","J2","SU","LX","OS","AY","AZ","IB","AC","NH","JL","KE","OZ","CZ","MU","CA","ET"]);
export function consistencyIssues(f: Facts, todayIst: string = istToday()): string[] {
  const issues: string[] = [];
  // Gemini review P1: a fake/unrecognised airline or a missing route must
  // never produce a firm entitled verdict. These facts identify the flight
  // and the jurisdiction, so the verdict stays preview/needs-information
  // (letter demands blocked) until they are supplied and recognisable.
  if (!f.airline.trim()) issues.push("Airline is missing — enter the airline exactly as on your ticket before relying on this verdict.");
  else {
    const airlineKey = f.airline.trim().toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ");
    const prefix = /^([A-Za-z0-9]{2})[- ]?\d/.exec(f.flightNumber.trim())?.[1]?.toUpperCase() ?? "";
    if (!KNOWN_AIRLINES.some((a) => airlineKey === a || airlineKey.startsWith(a + " ")) && !KNOWN_FLIGHT_PREFIXES.has(prefix))
      issues.push(`Airline “${f.airline.trim()}” is not recognised — check the spelling against your ticket. FogRescue will not give a firm verdict for an unverified airline.`);
  }
  if (!f.flightNumber.trim()) issues.push("Flight number is missing — enter it exactly as on your ticket before relying on this verdict.");
  else if (!/^[A-Za-z0-9]{2,3}[- ]?\d{1,4}[A-Za-z]?$/.test(f.flightNumber.trim()) && !/^XX[- ]?0+$/i.test(f.flightNumber.trim()))
    issues.push("Flight number does not look like an airline flight number (for example 6E-2341) — correct it before relying on this verdict.");
  if (!f.origin.trim() || !f.destination.trim())
    issues.push("Route is missing — enter both From and To airports. Rights, jurisdiction and meal tiers depend on the route, so no firm verdict is given without it.");
  if (!f.flightDate.trim()) issues.push("Flight date is missing — enter the date on your ticket before relying on this verdict.");
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(f.flightDate);
  const validDate = !!dm && (() => { const y=+dm[1]!,mo=+dm[2]!,d=+dm[3]!; const dt=new Date(Date.UTC(y,mo-1,d)); return dt.getUTCFullYear()===y&&dt.getUTCMonth()===mo-1&&dt.getUTCDate()===d; })();
  if (f.flightDate && !validDate) issues.push("Flight date is not a real calendar date — correct it before relying on this verdict.");
  const dayMs=86400000; const dateDiff=validDate?(Date.parse(f.flightDate)-Date.parse(todayIst))/dayMs:0;
  if(validDate && dateDiff>370) issues.push("This flight date is more than a year in the future — check the year before relying on this verdict.");
  if(validDate && dateDiff<-730) issues.push("This flight date is more than two years in the past — check the year before relying on this verdict.");
  if (validDate && f.flightDate > todayIst && f.disruptionType !== "cancelled")
    issues.push("This flight date is in the future (IST), so this disruption cannot have happened yet — preview only.");
  if (f.disruptionType === "denied_boarding" && f.reasonCategory !== "overbooking" && f.reasonCategory !== "unknown")
    issues.push("Denied boarding with a non-overbooking cause recorded — confirm which event actually happened.");
  if (f.disruptionType === "denied_boarding" && f.downgraded === true)
    issues.push("Denied boarding and involuntary downgrade cannot both happen on the same flight — confirm which one happened.");
  if (f.origin.trim() && f.destination.trim() && f.origin.trim().toLowerCase() === f.destination.trim().toLowerCase())
    issues.push("Origin and destination are the same — correct the route before relying on this verdict.");
  if ((f.delayHours != null && (f.delayHours < 0 || f.delayHours > 168)) || (f.blockTimeHours != null && (f.blockTimeHours <= 0 || f.blockTimeHours > 24)))
    issues.push("Delay or flight-duration hours look impossible — correct them before relying on this verdict.");
  if (f.disruptionType === "delayed" && f.noticeTiming === "over_2_weeks")
    issues.push("A delay informed 2+ weeks ahead is unusual — check whether this was really a cancellation or schedule change.");
  return issues;
}

export function istToday(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit",day:"2-digit"}).format(now);
}
export function decide(f: Facts, todayIst: string = istToday()): Verdict {
  const extraordinary = isExtraordinary(f.reasonCategory);
  const reasonUnknown = f.reasonCategory === "unknown";
  const items: VerdictItem[] = [];
  const nextSteps: string[] = [];
  let headline = "";
  let summary = "";

  if (f.disruptionType === "cancelled") {
    headline = extraordinary
      ? "Fog cancellation: alternate flight or full refund — compensation only if fog wasn't the real cause"
      : "Cancelled flight: your DGCA rights";
    summary = extraordinary
      ? "Fog and low visibility usually count as meteorological / extraordinary circumstances — and when they genuinely caused your cancellation, cash compensation is not payable. But the exception is not automatic: the disruption must be clearly attributable to the weather. Either way, your choice of an alternate flight or a full refund is unaffected — that choice is yours, not the airline's."
      : "When an airline cancels, you choose: an alternate flight acceptable to you, or a refund. Extra cash compensation depends on how late they told you and why.";

    items.push({
      title: "Alternate flight, if you still want to travel",
      detail:
        (f.noticeMinutesBeforeDeparture != null ? f.noticeMinutesBeforeDeparture >= 14 * 24 * 60 : f.noticeTiming === "over_2_weeks")
          ? "You were told at least two weeks before departure. The airline must arrange an alternate flight acceptable to you, or refund you instead — your pick."
          : "The airline must offer an alternate flight acceptable to you. You do not have to accept a routing or timing that does not work for you.",
      clause: "CAR Part IV, para 3.3.1",
      status: "entitled",
    });
    items.push({
      title: "Full refund, if you don't take the alternate",
      detail:
        "Instead of an alternate flight you may choose a full refund of the ticket. You do not have to accept a credit shell or voucher instead of money — a credit shell is only with your consent.",
      clause: "CAR Part IV, para 3.3.1 and Part II",
      status: "entitled",
    });

    // Para 3.3.1: >=14 days and [24h,14d) are informed-in-time bands;
    // <24h (or at airport) is not. Exact minutes win over the bucket.
    // Para 3.3.2 also applies to a missed connection on the same ticket.
    const exactNotice = f.noticeMinutesBeforeDeparture;
    const lateNotice = f.missedConnectionSameTicket === true
      || (exactNotice != null ? exactNotice < 24 * 60 : f.noticeTiming === "under_24h" || f.noticeTiming === "at_airport");
    if (extraordinary) {
      items.push({
        title: "Cash compensation: not payable IF fog/weather is the proven cause — still unverified",
        detail:
          "Airlines are not liable to pay compensation for cancellations clearly attributable to meteorological conditions, ATC, or security risks. Fog is only the claimed cause here — it is not yet verified for THIS flight, so compensation stays uncertain, not decided: if fog genuinely caused your cancellation no compensation is owed; if the recorded cause was crew, rotation or operations, the normal late-notice compensation (para 3.3.2) applies. Your alternate flight or full refund applies either way.",
        clause: "CAR Part IV, para 1.5 and 3.3.4",
        status: "uncertain",
      });
      items.push({
        title: "Make the airline state the cause in writing",
        detail:
          "The weather exception only holds where the cancellation is 'clearly attributable' to the conditions — it is not enough for the airline to say 'fog' if the real cause was crew, aircraft rotation, or their own operations. Ask for the recorded cause of YOUR flight's cancellation in writing. If the stated cause does not hold up, the normal late-notice compensation rules (para 3.3.2) come back into play, and on delays the airline bears the burden of proof about notice (para 3.4.5).",
        clause: "CAR Part IV, para 1.5 and 3.4.5",
        status: "ask",
      });
    } else if (reasonUnknown) {
      // Never assume fog — and never assume the opposite either. With no
      // stated cause, compensation cannot be decided: it flips entirely on
      // what the recorded cause turns out to be.
      items.push({
        title: "Cause not confirmed — compensation depends on it",
        detail:
          "The airline has not stated (or you have not recorded) why this flight was cancelled, so compensation cannot be decided yet. If the recorded cause was weather, ATC, or security, no cash compensation is payable (para 1.5 / 3.3.4). If the cause was the airline's own — technical, crew, operations — and you were informed less than 24 hours before departure, compensation of ₹5,000–₹10,000 by block time is payable on top of a full refund (para 3.3.2). Your alternate-flight-or-refund choice above applies either way.",
        clause: "CAR Part IV, para 1.5, 3.3.2 and 3.3.4",
        status: "uncertain",
      });
      items.push({
        title: "Make the airline state the cause in writing",
        detail:
          "Ask the airline for the recorded cause of YOUR flight's cancellation in writing — not the generic reason for the day's disruption. That one line decides which compensation rule applies, and on delays the airline bears the burden of proof about notice (para 3.4.5).",
        clause: "CAR Part IV, para 1.5 and 3.4.5",
        status: "ask",
      });
      if (lateNotice) {
        items.push({
          title: "Meals/refreshments while you wait at the airport",
          detail:
            "If you had already reported for the original flight and are waiting for the alternate, airport facilities (meals and refreshments in relation to waiting time) should be provided — unless the cause turns out to be an extraordinary circumstance, where para 3.4.4 softens that duty. Ask, and keep receipts.",
          clause: "CAR Part IV, para 3.3.2, 3.4.4 and 3.8.1(a)",
          status: "uncertain",
        });
      }
    } else if (lateNotice) {
      const { cap, label } = cancellationCompensationCap(f.blockTimeHours);
      const amount =
        cap != null && f.fareInr != null
          ? `${inr(Math.min(cap, f.fareInr))} (the lower of ${label} and your one-way basic fare + fuel charge)`
          : `${label}, or your one-way basic fare + airline fuel charge, whichever is less`;
      if (f.contactProvided === false) {
        items.push({
          title: "Compensation blocked: no contact details on booking",
          detail:
            "No financial compensation is payable if you did not provide an email or phone number at booking. You still get a refund or alternate flight, plus reasonable airport facilities while waiting.",
          clause: "CAR Part IV, para 3.3.3",
          status: "not_entitled",
        });
      } else {
        items.push({
          title: "Cash compensation on top of full refund",
          detail: `You were not informed in time, so if you take the refund instead of an alternate flight, compensation of ${amount} is payable in addition to the full ticket refund. Paid in cash, bank transfer, or vouchers only with your signed agreement.`,
          clause: "CAR Part IV, para 3.3.2 and 3.7.1",
          status: f.contactProvided == null ? "uncertain" : "entitled",
        });
        if (f.contactProvided == null)
          items.push({
            title: "Check: did your booking have your email/phone?",
            detail: "Compensation under para 3.3.2 is not payable if no contact information was provided at booking (para 3.3.3). Confirm this before claiming.",
            clause: "CAR Part IV, para 3.3.3",
            status: "ask",
          });
      }
      items.push({
        title: "Meals/refreshments while you wait at the airport",
        detail: "If you had already reported for the original flight and are waiting for the alternate, the airline must provide airport facilities (meals and refreshments in relation to waiting time).",
        clause: "CAR Part IV, para 3.3.2 and 3.8.1(a)",
        status: "entitled",
      });
    } else if (exactNotice == null && f.noticeTiming === "unknown") {
      items.push({
        title: "Cash compensation depends on when they told you",
        detail:
          "If the airline informed you less than 24 hours before departure (or not at all) and the cause was within their control, compensation of ₹5,000–₹10,000 by block time is payable on top of a full refund. Find the timestamp of the cancellation SMS/email — it decides this.",
        clause: "CAR Part IV, para 3.3.1–3.3.2",
        status: "uncertain",
      });
    } else {
      items.push({
        title: "No extra cash compensation at this notice timing",
        detail:
          "Compensation on top of refund applies when passengers are not informed as required (effectively under 24 hours). With earlier notice, your right is the alternate flight or refund choice.",
        clause: "CAR Part IV, para 3.3.1–3.3.2",
        status: "not_entitled",
      });
    }

    if (extraordinary) {
      items.push({
        title: "Meals / hotel: ask, but not guaranteed in fog",
        detail:
          "For delays caused by extraordinary circumstances, the airline is not obliged to provide the para 3.8 facilities (meals, hotel). Many airlines still help during fog — ask at the counter and keep receipts — but do not treat it as a guaranteed right.",
        clause: "CAR Part IV, para 3.4.4 and 3.8.1",
        status: "uncertain",
      });
    }
  }

  if (f.disruptionType === "delayed") {
    const delay = f.delayHours;
    headline = extraordinary
      ? "Fog delay: what the airline should still do for you"
      : "Delayed flight: your DGCA rights";
    summary =
      "Delay rights grow with the wait: meals first, then the choice of an alternate flight or full refund on long domestic delays, and a hotel on overnight-scale waits. There is no fixed cash compensation for delay alone.";

    const mealThreshold = f.blockTimeHours == null ? null : f.blockTimeHours <= 2.5 ? 2 : f.blockTimeHours <= 5 ? 3 : 4;
    if (delay != null && mealThreshold != null) {
      if (delay >= mealThreshold) {
        items.push({
          title: "Free meals and refreshments",
          detail: `Your expected delay (${delay}h) crosses the ${mealThreshold}h threshold for your flight's block time.${f.checkedIn === false ? " Para 3.4.1 requires that you checked in on time, so this facility is not owed on these facts." : f.checkedIn == null ? " Para 3.4.1 requires that you checked in on time — confirm check-in before treating meals/refreshments as owed." : " You checked in on time, so meals/refreshments appropriate to the waiting time are free of charge."}${extraordinary ? " Note: in extraordinary circumstances (fog/ATC) the airline is not strictly obliged under para 3.4.4 — ask anyway, and keep receipts." : reasonUnknown ? " Note: the cause is not confirmed — if it turns out to be an extraordinary circumstance (weather/ATC/security), para 3.4.4 softens this duty, so ask and keep receipts." : ""}`,
          clause: "CAR Part IV, para 3.4.1 and 3.8.1(a)",
          status: f.checkedIn === false ? "not_entitled" : f.checkedIn == null || extraordinary || reasonUnknown ? "uncertain" : "entitled",
        });
      } else {
        items.push({
          title: "Meals not yet due",
          detail: `For your block time, free meals start at an expected delay of ${mealThreshold} hours. You are at ${delay} hours. If the delay grows past ${mealThreshold} hours, this right switches on.`,
          clause: "CAR Part IV, para 3.4.1",
          status: "not_entitled",
        });
      }
    } else {
      items.push({
        title: "Meals after 2 / 3 / 4 hours, depending on flight length",
        detail:
          "Free meals and refreshments if you checked in on time and the expected delay is 2h+ (block time up to 2.5h), 3h+ (block time 2.5–5h), or 4h+ (block time over 5h). Add your delay and flight duration for an exact answer.",
        clause: "CAR Part IV, para 3.4.1 and 3.8.1(a)",
        status: "uncertain",
      });
    }

    if (delay != null && delay > 6 && f.sectorType === "international") {
      items.push({
        title: "No para 3.4.2 alternate/refund choice on an international sector",
        detail:
          "Para 3.4.2 (alternate flight within 6 hours or full refund past 6 hours) is written for domestic flights only. Meals/hotel facilities above still apply on their own thresholds; other laws may apply to an international sector and are not decided here.",
        clause: "CAR Part IV, para 3.4.2",
        status: "not_entitled",
      });
    } else if (delay != null && delay > 6) {
      items.push({
        title: "Alternate flight within 6 hours OR full refund",
        detail:
          `A domestic flight expected to be delayed more than 6 hours from the published departure time: the airline must offer either an alternate flight within 6 hours or a full refund of the ticket. The choice is yours.${f.sectorType == null ? " Confirm this is a domestic sector — para 3.4.2 does not apply to international sectors." : ""}`,
        clause: "CAR Part IV, para 3.4.2",
        status: f.sectorType === "domestic" ? "entitled" : "uncertain",
      });
    } else {
      items.push({
        title: "Past 6 hours (domestic): alternate flight or full refund",
        detail:
          "If a domestic delay crosses 6 hours from the published departure time, you can choose an alternate flight within 6 hours or a full refund instead of waiting.",
        clause: "CAR Part IV, para 3.4.2",
        status: delay == null ? "uncertain" : "ask",
      });
    }

    const nightDeparture = (() => {
      const m = /^(\d{1,2}):(\d{2})/.exec(f.departureTime.trim());
      if (!m) return null;
      const mins = Number(m[1]) * 60 + Number(m[2]);
      return mins >= 20 * 60 || mins < 3 * 60;
    })();
    if (delay != null && (delay > 24 || (delay > 6 && nightDeparture === true))) {
      items.push({
        title: "Hotel accommodation including transfers",
        detail: `Total delay over 24 hours${nightDeparture ? ", or over 6 hours for a flight scheduled between 8pm and 3am," : ""} means hotel accommodation when necessary, including transfers, free of charge.${extraordinary ? " In fog/extraordinary circumstances the airline is not strictly obliged (para 3.4.4) — ask firmly, keep receipts, and claim in writing." : reasonUnknown ? " If the cause turns out to be an extraordinary circumstance, the airline is not strictly obliged (para 3.4.4) — ask firmly and keep receipts." : ""}`,
        clause: "CAR Part IV, para 3.4.3 and 3.8.1(b)",
        status: extraordinary || reasonUnknown ? "uncertain" : "entitled",
      });
    } else {
      items.push({
        title: "Hotel on overnight-scale delays",
        detail:
          "Hotel + transfers when necessary if total delay exceeds 24 hours, or exceeds 6 hours for flights scheduled to depart between 8:00pm and 3:00am.",
        clause: "CAR Part IV, para 3.4.3 and 3.8.1(b)",
        status: "ask",
      });
    }

    items.push({
      title: "No fixed cash compensation for delay alone",
      detail: extraordinary
        ? "Delay caused by meteorological conditions carries no compensation liability. Your leverage is meals, the 6-hour alternate/refund choice, and hotel rules above."
        : "The DGCA delay rules provide facilities and the alternate/refund choice, not a fixed cash payment for delay itself.",
      clause: extraordinary ? "CAR Part IV, para 1.5" : "CAR Part IV, para 3.4",
      status: "not_entitled",
    });
    items.push({
      title: "The airline must prove when it informed you",
      detail: "The burden of proof on whether and when you were informed of the delay rests with the operating airline. Keep your SMS/email timestamps.",
      clause: "CAR Part IV, para 3.4.5",
      status: "ask",
    });
  }

  const futureDenied = f.disruptionType === "denied_boarding" && /^\d{4}-\d{2}-\d{2}$/.test(f.flightDate) && f.flightDate > todayIst;
  const incompatibleDeniedCause = f.disruptionType === "denied_boarding" && f.reasonCategory !== "overbooking" && f.reasonCategory !== "unknown";
  if (f.disruptionType === "denied_boarding") {
    // Para 3.2.1 over-capacity condition: confirmed, timely-reported
    // passengers exceed available seats. Established only by the
    // explicit fact, or by an overbooking stated cause when the
    // explicit fact is absent. An unknown cause never establishes
    // it; an explicit false overrides an overbooking label.
    const overcapacityEstablished = f.deniedDueOvercapacity === true
      || (f.deniedDueOvercapacity == null && f.reasonCategory === "overbooking");
    const overcapacityMissing = !overcapacityEstablished && f.deniedDueOvercapacity !== false;
    // Para 2.6/3.2.2 prerequisites: confirmed ticket, reported on
    // time, involuntary (not a volunteer), and denial due to the
    // para 3.2.1 over-capacity condition. Missing any = uncertain,
    // never a firm band. Explicit false eligibility below stays
    // not_entitled under para 3.2.2.
    const deniedPrereqsEstablished = f.confirmedTicket === true && f.reportedOnTime === true
      && f.volunteer === false && overcapacityEstablished;
    const deniedMissing = [
      ...(f.confirmedTicket == null ? ["a confirmed ticket"] : []),
      ...(f.reportedOnTime == null ? ["timely reporting/presenting for boarding"] : []),
      ...(f.volunteer == null ? ["involuntary denial (you did not volunteer to give up your seat)"] : []),
      ...(overcapacityMissing ? ["denial due to the para 3.2.1 over-capacity condition (confirmed, timely-reported passengers exceeding available seats)"] : []),
    ];
    const deniedExplicitFalse = f.volunteer === true || f.confirmedTicket === false
      || f.reportedOnTime === false || f.deniedDueOvercapacity === false;
    headline = futureDenied ? "Preview only: denied boarding has not happened yet"
      : deniedPrereqsEstablished && !incompatibleDeniedCause ? "Denied boarding: compensation is real here"
      : "Denied boarding: compensation depends on the eligibility facts";
    summary =
      "If you held a confirmed ticket, reported on time, and were still refused a seat because confirmed passengers exceeded the available seats, the airline should first seek volunteers where airport facilities make that practical — and involuntary denied boarding then carries fixed compensation.";

    items.push({
      title: "Volunteers should be asked first where airport facilities make it practical",
      detail: f.deniedDueOvercapacity === false
        ? "Para 3.2.1 asks for volunteers only when confirmed, timely-reported passengers exceed the available seats, and only provided the airports concerned have dedicated check-in facilities/gate areas which make it practical to do so. On these facts the over-capacity condition is recorded as not met, so that volunteers-first step is not established."
        : overcapacityEstablished
          ? "When confirmed passengers who reported on time exceed available seats, the airline must first ask for volunteers to give up seats in exchange for benefits/facilities it may offer at its discretion — provided the airports concerned have dedicated check-in facilities/gate areas which make it practical to do so. Ask the airline whether volunteers were sought and, if not, why that proviso applied."
          : "Para 3.2.1 asks for volunteers only when confirmed, timely-reported passengers exceed the available seats, and only provided the airports concerned have dedicated check-in facilities/gate areas which make it practical to do so. Neither the over-capacity condition nor that facilities/practicality proviso is established on these facts, so this is not an unconditional entitlement.",
      clause: "CAR Part IV, para 3.2.1",
      status: f.deniedDueOvercapacity === false ? "not_entitled"
        : futureDenied || incompatibleDeniedCause || !overcapacityEstablished ? "uncertain" : "ask",
    });
    // Para 3.2.2 decision from the deciding facts. Absent facts are
    // NOT an entitlement: with zero or partial exact facts the
    // compensation item stays uncertain (bands explained only) until
    // every prerequisite above is established.
    const altMins = f.alternateDepartureAfterOriginalMinutes;
    const deniedAmount = (pct: number, cap: number) =>
      f.fareInr != null ? `${inr(Math.min(cap, Math.round(f.fareInr * pct / 100)))} (${pct}% of one-way basic fare + fuel charge, capped at ${inr(cap)})`
        : `${pct}% of booked one-way basic fare plus airline fuel charge, subject to maximum of ${inr(cap)}`;
    if (f.volunteer === true) {
      items.push({
        title: "Volunteer: agreed benefits, no fixed para 3.2.2 compensation",
        detail: "A volunteer who surrenders their reservation gets the benefits/facilities the airline offered in exchange (para 3.2.1). The fixed 200%/400% compensation in para 3.2.2 is for passengers denied boarding against their will.",
        clause: "CAR Part IV, para 2.7, 3.2.1 and 3.2.2",
        status: "not_entitled",
      });
    } else if (f.confirmedTicket === false || f.reportedOnTime === false) {
      items.push({
        title: "Not denied boarding under para 2.6 on these facts",
        detail: "Denied boarding means refusal to carry a passenger holding a confirmed ticket who presented for boarding within the time specified by the airline (reasonable health/safety/security/documentation grounds excepted). Without a confirmed ticket or timely reporting, para 3.2.2 compensation is not owed.",
        clause: "CAR Part IV, para 2.6 and 3.2.2",
        status: "not_entitled",
      });
    } else if (f.deniedDueOvercapacity === false) {
      items.push({
        title: "No para 3.2.2 compensation: not denied due to over-capacity",
        detail: "Para 3.2.2 compensation applies only if boarding was denied due to the para 3.2.1 condition — confirmed, timely-reported passengers exceeding the available seats. That condition is recorded as not met on these facts, so the fixed 200%/400% bands are not owed under para 3.2.2. This does not decide rights under the cancellation or delay rules if the real disruption was one of those; get the airline's recorded cause in writing.",
        clause: "CAR Part IV, para 3.2.1 and 3.2.2",
        status: "not_entitled",
      });
    } else if (!deniedPrereqsEstablished) {
      items.push({
        title: "Denied-boarding compensation: confirm eligibility facts first",
        detail: `Para 3.2.2 compensation requires a confirmed ticket, timely reporting/presenting for boarding, involuntary denial — being denied boarding against your will (para 2.6) — and denial due to the para 3.2.1 over-capacity condition. Still to confirm: ${deniedMissing.join("; ")}. Until those are established, compensation is not decided${f.reasonCategory === "unknown" ? " — an unknown stated cause does not establish over-capacity" : ""}. For explanation only, the para 3.2.2 bands are: no compensation if an alternate flight departs within 1 hour of the original; otherwise 200% of one-way basic fare + fuel charge (max ₹10,000) if the alternate departs within 24 hours, 400% (max ₹20,000) if it departs after 24 hours, or full ticket refund + 400% (max ₹20,000) if you do not take the alternate. Record the eligibility facts, plus the alternate flight timing, before claiming.`,
        clause: "CAR Part IV, para 2.6, 3.2.1 and 3.2.2",
        status: "uncertain",
      });
    } else if (f.passengerAcceptsAlternate === false || f.alternateOffered === false) {
      items.push({
        title: "Compensation: full refund plus 400% (max ₹20,000)",
        detail: `You do not opt for the alternate flight, so the airline must refund the full value of the ticket and pay compensation of ${deniedAmount(400, 20000)}. Paid in cash, bank transfer, or vouchers only with your signed agreement (para 3.7.1).`,
        clause: "CAR Part IV, para 3.2.2(c) and 3.7.1",
        status: futureDenied || incompatibleDeniedCause ? "uncertain" : "entitled",
      });
    } else if (altMins != null && altMins <= 60) {
      items.push({
        title: "No denied-boarding compensation: alternate within 1 hour",
        detail: "The airline is not liable for compensation where the alternate flight arranged is scheduled to depart within one hour of the original scheduled departure time.",
        clause: "CAR Part IV, para 3.2.2",
        status: futureDenied || incompatibleDeniedCause ? "uncertain" : "not_entitled",
      });
    } else if (altMins != null && altMins <= 24 * 60) {
      items.push({
        title: "Compensation: 200% (max ₹10,000)",
        detail: `The alternate flight is scheduled to depart within 24 hours of the booked departure, so compensation of ${deniedAmount(200, 10000)} is payable. Paid in cash, bank transfer, or vouchers only with your signed agreement (para 3.7.1).`,
        clause: "CAR Part IV, para 3.2.2(a) and 3.7.1",
        status: futureDenied || incompatibleDeniedCause ? "uncertain" : "entitled",
      });
    } else if (altMins != null) {
      items.push({
        title: "Compensation: 400% (max ₹20,000)",
        detail: `The alternate flight is scheduled to depart more than 24 hours after the booked departure, so compensation of ${deniedAmount(400, 20000)} is payable. Paid in cash, bank transfer, or vouchers only with your signed agreement (para 3.7.1).`,
        clause: "CAR Part IV, para 3.2.2(b) and 3.7.1",
        status: futureDenied || incompatibleDeniedCause ? "uncertain" : "entitled",
      });
    } else {
      items.push({
        title: "Compensation: 200% or 400% of one-way basic fare + fuel charge",
        detail:
          "No compensation if an alternate flight departs within 1 hour of the original. Otherwise: 200% (max ₹10,000) if the alternate departs within 24 hours; 400% (max ₹20,000) if it departs after 24 hours; or full ticket refund + 400% (max ₹20,000) if you do not take the alternate. Record the alternate departure time to decide the band.",
        clause: "CAR Part IV, para 3.2.2",
        status: "uncertain",
      });
    }
    // Para 3.2.3: booked on connecting flights AND denied boarding
    // on the first leg AND final arrival at least 3 hours late, on
    // top of the para 2.6/3.2.1 eligibility facts. Arrival timing
    // alone, or eligibility alone, never makes it entitled.
    const connectionEstablished = f.bookedConnectingFlights === true && f.deniedFirstLeg === true;
    const connectionExplicitFalse = f.bookedConnectingFlights === false || f.deniedFirstLeg === false;
    const connectionMissing = [
      ...(f.bookedConnectingFlights == null ? ["booked on connecting flights"] : []),
      ...(f.deniedFirstLeg == null ? ["denied boarding on the first leg"] : []),
      ...deniedMissing,
    ];
    if (f.finalArrivalDelayMinutes != null) {
      items.push(f.finalArrivalDelayMinutes >= 180 ? {
        title: "Missed connection: first airline compensates (3+ hours late)",
        detail: deniedPrereqsEstablished && connectionEstablished && !futureDenied && !incompatibleDeniedCause
          ? "A passenger booked on connecting flights who was denied boarding on the first leg and arrives at the final destination at least three hours later than the scheduled arrival time is compensated by the airline of the first flight under para 3.2.2."
          : deniedExplicitFalse || connectionExplicitFalse
            ? "Arrival 3+ hours late meets the para 3.2.3 timing test, but para 3.2.3 compensation requires a passenger booked on connecting flights who was denied boarding on the first leg, with involuntary denied boarding due to the para 3.2.1 over-capacity condition (confirmed ticket, reported on time, not a volunteer). These facts record at least one of those requirements as not met, so para 3.2.3 compensation is not owed on these facts."
            : connectionMissing.length
              ? `Arrival 3+ hours late meets the para 3.2.3 timing test, but compensation also requires: booked on connecting flights, denied boarding on the first leg, and involuntary denied boarding due to the para 3.2.1 over-capacity condition (confirmed ticket, reported on time, not a volunteer). Still to confirm: ${connectionMissing.join("; ")}. Confirm those facts before treating para 3.2.3 compensation as owed.`
              : "Arrival 3+ hours late meets the para 3.2.3 timing test and the connecting-flight facts are recorded, but the recorded cause or flight date contradicts a completed over-capacity denied boarding, so para 3.2.3 compensation is not decided until that contradiction is resolved in writing.",
        clause: "CAR Part IV, para 3.2.3",
        status: deniedPrereqsEstablished && connectionEstablished && !futureDenied && !incompatibleDeniedCause ? "entitled" as const
          : deniedExplicitFalse || connectionExplicitFalse ? "not_entitled" as const : "uncertain" as const,
      } : {
        title: "Missed connection under 3 hours late: no para 3.2.3 compensation",
        detail: "Para 3.2.3 compensation for a denied-boarding missed connection requires arrival at the final destination at least three hours later than the scheduled arrival time.",
        clause: "CAR Part IV, para 3.2.3",
        status: "not_entitled" as const,
      });
    } else {
      items.push({
        title: "Missed connection on connecting flights",
        detail:
          "If you were booked on connecting flights, denied boarding on the first leg, and arrive at your final destination 3+ hours late, the first airline compensates you under para 3.2.2 — provided the denied-boarding eligibility facts are established. Record the connecting booking, first-leg denial and final arrival time to decide.",
        clause: "CAR Part IV, para 3.2.3",
        status: "ask",
      });
    }
  }

  if (f.downgraded === true) {
    // Para 3.5.1: domestic 75%; international 30% (<=1500km),
    // 50% (1500-3500km), 75% (>3500km) of ticket cost incl. taxes.
    const dgPct = f.sectorType === "domestic" ? 75
      : f.sectorType === "international" && f.downgradeDistanceKm != null
        ? f.downgradeDistanceKm <= 1500 ? 30 : f.downgradeDistanceKm <= 3500 ? 50 : 75
        : null;
    const dgAmount = dgPct != null && f.ticketCostInr != null
      ? ` That is ${dgPct}% of your ticket cost including taxes — ${inr(Math.round(f.ticketCostInr * dgPct / 100))} on a ${inr(f.ticketCostInr)} ticket.`
      : dgPct != null ? ` That is ${dgPct}% of the ticket cost including taxes — add your full ticket cost for the rupee figure.`
      : " On a domestic sector that is 75% of the ticket cost including taxes. International sectors pay 30% (1,500 km or less), 50% (1,500–3,500 km) or 75% (over 3,500 km) — record sector and distance for the exact band.";
    items.push({
      title: "Involuntary downgrade reimbursement",
      detail: `${f.disruptionType === "denied_boarding" ? "Mutually exclusive check: you cannot both be denied boarding and be carried downgraded on the same flight — confirm which actually happened before claiming either. " : ""}If the airline carried you in a lower class than the ticket you bought, without you choosing it, it must reimburse part of the ticket cost including taxes.${dgAmount} Keep the original ticket and the boarding pass showing the class you actually flew, and ask the airline to record the downgrade in writing.`,
      clause: "CAR Part IV, para 3.5.1",
      status: f.disruptionType === "denied_boarding" ? "uncertain" : "entitled",
    });
  }
  if (f.reasonCategory === "fog_weather" && f.disruptionType !== "denied_boarding") {
    items.push({
      title: "Fog-season duty of care (MoCA memo) — ask firmly, uncertainty remains",
      detail:
        "The Ministry of Civil Aviation office memorandum dated 19 Dec 2025 directs mandatory passenger facilitation in fog/low visibility: continuous accurate updates, refreshments/meals for domestic delays of 2 hours or more, alternate travel without extra charge where applicable, hotel where delay extends overnight beyond prescribed limits, and full refund or re-routing at passenger choice for short-notice cancellations. This sits alongside CAR para 3.4.4, which softens delay facilities in extraordinary circumstances — so FogRescue shows this as uncertain, not guaranteed. It never creates cash compensation for proven fog.",
      clause: "MoCA OM 19 Dec 2025; CAR Part IV para 3.4.4",
      status: "uncertain",
    });
  }
  items.push({
    title: "Refund timeline",
    detail: refundTimelineText(f),
    clause: "CAR Part II, Rev. 3 (2026)",
    status: "ask",
  });

  nextSteps.push(
    "Save evidence now: cancellation/delay SMS or email screenshot, ticket/PNR, boarding pass, and any receipts (meals, hotel, cab). Timestamps decide compensation.",
    "Write to the airline first — customer care, then the Nodal Officer, then the Appellate Authority. Every airline must publish these contacts and give your complaint a unique reference number (para 3.10.4–3.10.5).",
    "State your choice clearly (alternate flight or refund) and the clause. FogRescue's draft letter below does this for you — review it, then send it yourself.",
    "If the airline does not resolve it, file a grievance on the AirSewa portal/app (para 3.9.2). FogRescue can prepare an AirSewa-ready pack from your case.",
    "Still unsatisfied after AirSewa? You may approach a statutory body/court under applicable law (para 3.9.3).",
  );

  // Needs-a-human outcome: situations this fixed table cannot honestly
  // decide on its own. Better to say so than to print a false-clean answer.
  const humanNotes: string[] = [];
  if (futureDenied) humanNotes.push("This flight date is in the future (IST), so denied boarding cannot have happened yet. This is a preview only — do not send a claim until the event actually happens and the alternate-flight timing is known.");
  if (incompatibleDeniedCause) humanNotes.push("The recorded cause is not overbooking. Denied-boarding compensation under para 3.2.2 is for involuntary denied boarding; confirm in writing that you held a confirmed ticket, reported on time, and were refused a seat — a fog/operational cancellation is assessed under the cancellation rules instead.");
  if (f.disruptionType === "denied_boarding")
    humanNotes.push(
      "Denied boarding compensation turns on eligibility facts — confirmed ticket, timely reporting, involuntary denial due to over-capacity, the exact departure time of the alternate flight you were offered, and for connections the connecting booking and first-leg denial. If the airline disputes your claim, get a human to review it (the airline's Nodal Officer, then AirSewa) before accepting any offer.",
    );
  if (f.bookingChannel === "agent_portal")
    humanNotes.push(
      "You booked through an agent or portal. The airline stays responsible for the refund under CAR Part II, but agent fees and portal processes can complicate the chase — if the airline and the agent pass you back and forth, escalate to the airline's Nodal Officer in writing and keep both sides' replies.",
    );
  if ((f.blockTimeHours != null && f.blockTimeHours > 5) || (f.delayHours != null && f.delayHours > 24))
    humanNotes.push(
      "This looks like a long-haul, international-length, or multi-day disruption. This table applies the DGCA CAR for Indian carriers; connecting flights, diversions, and foreign sectors can also involve other rules (for example EU261) that FogRescue does not model — a human should check before you settle.",
    );
  if (f.downgraded === true)
    humanNotes.push(
      "Downgrade reimbursement depends on the sector (domestic vs international distance band), that the downgrade was involuntary, and the full ticket cost including taxes. Confirm those three before accepting any amount.",
    );
  if (reasonUnknown)
    humanNotes.push(
      "The cause of this disruption is not confirmed, and several answers above flip completely depending on the real cause. Get the airline to state the recorded cause in writing before relying on the compensation lines.",
    );
  const issues = consistencyIssues(f, todayIst);
  for (const issue of issues) if (!humanNotes.includes(issue)) humanNotes.unshift(issue);
  const humanReview = humanNotes.length ? humanNotes.slice(0, 3).join(" ") : null;

  // Needs-information verdicts must not present firm entitlements: every
  // entitled item becomes uncertain until the flagged facts are fixed.
  // Hard contradictions block firm entitlements. Preview-only future
  // disruption and item-specific contradictions (denied-boarding cause /
  // downgrade) keep their existing targeted handling instead.
  const blocking = issues.filter((i) => !/in the future \(IST\)|non-overbooking cause|involuntary downgrade cannot both|informed 2\+ weeks ahead is unusual/.test(i));
  const safeItems = blocking.length ? items.map((i) => i.status === "entitled" ? { ...i, status: "uncertain" as const, detail: `Needs information first — ${blocking[0]} ${i.detail}` } : i) : items;
  const verdict: Omit<Verdict, "hindi"> = {
    headline: blocking.length ? "Needs information before a firm verdict" : headline,
    summary: blocking.length ? `FogRescue cannot give a firm DGCA verdict yet: ${blocking.join(" ")} The items below are a preview only.` : summary,
    items: safeItems,
    nextSteps,
    refundTimeline: refundTimelineText(f),
    extraordinary,
    statedReason: statedReasonText(f),
    humanReview,
    evidenceStrength: evidenceStrength(f),
    skeptic: buildSkeptic(f, safeItems),
    ruleTrace: buildRuleTrace(f, safeItems),
    disclaimer: DISCLAIMER,
    rulesVersion: RULES_VERSION,
    verifiedOn: RULES_VERIFIED_ON,
    consistency: { status: issues.length ? "needs_information" : "ok", issues },
  };
  return { ...verdict, hindi: hindiVerdict(f, verdict) };
}

export function missingEvidence(f: Facts & { evidenceText: string; pnr: string }): string[] {
  const missing: string[] = [];
  if (!f.airline.trim()) missing.push("Airline name");
  if (!f.flightNumber.trim()) missing.push("Flight number");
  if (!f.flightDate.trim()) missing.push("Flight date");
  if (!f.origin.trim() || !f.destination.trim()) missing.push("Route (from → to)");
  if (!f.pnr.trim()) missing.push("PNR / booking reference");
  if (f.noticeTiming === "unknown" && f.noticeMinutesBeforeDeparture == null && f.disruptionType === "cancelled")
    missing.push("When the airline informed you (SMS/email timestamp) — decides compensation");
  if (f.blockTimeHours == null) missing.push("Flight duration / block time — decides meal & compensation tiers");
  if (f.disruptionType === "delayed" && f.delayHours == null) missing.push("Expected delay in hours");
  if (!f.evidenceText.trim()) missing.push("The cancellation/delay message itself (paste it as evidence)");
  if (f.downgraded === true && f.ticketCostInr == null) missing.push("Full ticket cost including taxes — decides the downgrade reimbursement (para 3.5.1)");
  return missing;
}

function routeLine(f: Facts): string {
  const route = [f.origin, f.destination].filter(Boolean).join(" → ");
  return [f.airline, f.flightNumber, route, f.flightDate, f.departureTime ? `departing ${f.departureTime}` : ""]
    .filter(Boolean)
    .join(", ");
}

export function claimLetter(
  f: Facts,
  verdict: Verdict,
  opts: { passengerName: string; pnr: string; contactEmail: string; evidenceText: string; language?: "en" | "hi"; preferredOption?: "alternate"|"refund"|"undecided" },
): string {
  if (opts.language === "hi") return claimLetterHindi(f, verdict, opts);
  const blocked = verdict.consistency?.status === "needs_information";
  const entitled = blocked ? [] : verdict.items.filter((i) => i.status === "entitled");
  const choice = opts.preferredOption ?? f.preferredOption ?? "undecided";
  const filtered = entitled.filter(i=> choice==="refund" ? !/^Alternate flight, if/i.test(i.title) : choice==="alternate" ? !/^Full refund, if/i.test(i.title) : true);
  const uniqueEntitled = [...new Map(filtered.map(i=>[i.title,i])).values()];
  const choiceLine = choice==="refund" ? "My chosen option is a FULL REFUND to my original payment method (not a credit shell or voucher).\n\n" : choice==="alternate" ? "My chosen option is an ALTERNATE FLIGHT at no extra charge.\n\n" : "I have not yet chosen between the alternate flight and a full refund — please confirm both options in writing so I can choose; do not treat silence as consent to a voucher or credit shell.\n\n";
  const asks = uniqueEntitled.map((i, idx) => `${idx + 1}. ${i.title} — ${i.detail} (${i.clause})`).join("\n");
  const disruptionWord =
    f.disruptionType === "cancelled" ? "cancelled" : f.disruptionType === "delayed" ? "delayed" : "denied boarding on";
  const reason = f.reasonText.trim() ? ` The reason communicated was: ${f.reasonText.trim()}.` : "";
  return `Subject: ${f.disruptionType === "denied_boarding" ? "Denied boarding" : f.disruptionType === "cancelled" ? "Flight cancellation" : "Flight delay"} — request under DGCA CAR Section 3, Series M, Part IV${f.flightNumber ? ` (${f.flightNumber}${f.flightDate ? ", " + f.flightDate : ""})` : ""}

Dear ${f.airline || "Airline"} Customer Care / Nodal Officer,

I was booked on ${routeLine(f) || "the flight mentioned below"}${opts.pnr ? `, PNR ${opts.pnr}` : ""}. The flight was ${disruptionWord}.${reason}

Under the DGCA Civil Aviation Requirements (Section 3, Series M, Part IV, Rev. 4), I request the following:

${choiceLine}${blocked ? "PREVIEW ONLY — facts need correction before sending: " + verdict.consistency.issues.join(" ") + "\n\n1. A clear written statement of the recorded cause and the facilities/refund applicable to my booking under CAR Part IV." : asks || "1. A clear written statement of the facilities/refund applicable to my booking under CAR Part IV."}

Refund timeline: ${verdict.refundTimeline}
${verdict.extraordinary ? "\nI understand that compensation is not payable where a disruption is clearly attributable to meteorological conditions (para 1.5 / 3.3.4) — and I am not claiming it on that basis. But that exception is not automatic, so please confirm in writing: (1) the specific cause recorded for THIS flight (not the day's general disruption), (2) the weather/visibility evidence relied on (for example the METAR/RVR readings and any ATC restriction in force at the scheduled departure time), and (3) whether other flights were operating at the airport at that time. If the recorded cause was crew duty limits, aircraft rotation, or another operational reason rather than the weather itself, please say so, as the normal compensation rules would then apply. My requests above are only for the alternate-flight/refund choice and the facilities that actually apply on these facts — where fog makes meals/hotel uncertain under para 3.4.4, I ask for them and will keep receipts, without claiming they are guaranteed.\n" : ""}
Please confirm in writing: (a) my chosen option, (b) the refund amount and date if refunding, and (c) a unique complaint reference number for this request (para 3.10.5).

${opts.evidenceText.trim() ? `Evidence attached/quoted: the airline's own message — "${opts.evidenceText.trim().slice(0, 600)}"\n` : ""}I have retained my ticket, the disruption message, and receipts, and can share them on request.

Thank you,
${opts.passengerName || "[Your full name]"}
${opts.contactEmail || "[Your email / phone]"}

—
Prepared with FogRescue from the DGCA Civil Aviation Requirements (${verdict.rulesVersion}; rules checked ${verdict.verifiedOn}). FogRescue is an independent tool — not a law firm, not the DGCA, and not affiliated with any airline; the official CAR text prevails.`;
}

export function claimLetterHindi(
  f: Facts,
  verdict: Verdict,
  opts: { passengerName: string; pnr: string; contactEmail: string; evidenceText: string; preferredOption?: "alternate"|"refund"|"undecided" },
): string {
  const disruption = f.disruptionType === "cancelled" ? "रद्द कर दी गई" : f.disruptionType === "delayed" ? "में देरी हुई" : "पर बोर्डिंग से इनकार किया गया";
  const blockedHi = verdict.consistency?.status === "needs_information";
  const choiceHi = opts.preferredOption ?? f.preferredOption ?? "undecided";
  const choiceLineHi = choiceHi==="refund" ? "मेरा चुना विकल्प पूरा रिफंड है (क्रेडिट शेल/वाउचर नहीं)।\n\n" : choiceHi==="alternate" ? "मेरा चुना विकल्प बिना अतिरिक्त शुल्क दूसरी उड़ान है।\n\n" : "मैंने अभी दूसरी उड़ान और पूरे रिफंड में से चुनाव नहीं किया है — कृपया दोनों विकल्प लिखित में बताएँ; चुप्पी को वाउचर की सहमति न मानें।\n\n";
  const asks = blockedHi ? "केवल पूर्वावलोकन — भेजने से पहले तथ्य ठीक करें। कृपया दर्ज कारण और लागू सुविधा/रिफंड लिखित में बताएँ।" : (verdict.hindi.asks?.length?verdict.hindi.asks:verdict.hindi.lines).map((l, i) => `${i + 1}. ${l}`).join("\n");
  return `विषय: उड़ान ${f.disruptionType === "cancelled" ? "रद्द" : f.disruptionType === "delayed" ? "देरी" : "बोर्डिंग से इनकार"} — DGCA CAR Section 3, Series M, Part IV के तहत अनुरोध${f.flightNumber ? ` (${f.flightNumber}${f.flightDate ? ", " + f.flightDate : ""})` : ""}

प्रिय ${f.airline || "एयरलाइन"} ग्राहक सेवा / Nodal Officer,

मेरी बुकिंग ${routeLine(f) || "नीचे दी गई उड़ान"} पर थी${opts.pnr ? `, PNR ${opts.pnr}` : ""}। उड़ान ${disruption}।${f.reasonText.trim() ? ` बताया गया कारण: ${f.reasonText.trim()}।` : ""}

DGCA Civil Aviation Requirements (Section 3, Series M, Part IV, Rev. 4) के तहत मेरा अनुरोध है:

${choiceLineHi}${asks}
${verdict.extraordinary ? "\nमैं समझता/समझती हूँ कि सिद्ध मौसम कारण पर मुआवज़ा देय नहीं है (para 1.5 / 3.3.4) और मैं उस आधार पर दावा नहीं कर रहा/रही हूँ। कृपया लिखित में पुष्टि करें: (1) मेरी उड़ान का विशिष्ट दर्ज कारण, (2) मौसम/दृश्यता का प्रमाण (जैसे METAR/RVR), और (3) उस समय अन्य उड़ानें चल रही थीं या नहीं।\n" : ""}
कृपया लिखित में पुष्टि करें: (क) मेरा चुना विकल्प, (ख) रिफंड की राशि और तिथि, और (ग) इस शिकायत की विशिष्ट संदर्भ संख्या (para 3.10.5)।

${opts.evidenceText.trim() ? `प्रमाण: एयरलाइन का अपना संदेश — "${opts.evidenceText.trim().slice(0, 600)}"\n` : ""}मेरे पास टिकट, व्यवधान संदेश और रसीदें सुरक्षित हैं और माँगने पर भेज सकता/सकती हूँ।

धन्यवाद,
${opts.passengerName || "[आपका पूरा नाम]"}
${opts.contactEmail || "[आपका ईमेल / फ़ोन]"}

—
FogRescue द्वारा DGCA नियमों से तैयार (${verdict.rulesVersion}; जाँच ${verdict.verifiedOn})। FogRescue स्वतंत्र उपकरण है — लॉ फर्म या DGCA नहीं; आधिकारिक CAR पाठ ही मान्य है।`;
}

export function airSewaPack(
  f: Facts,
  verdict: Verdict,
  opts: { passengerName: string; pnr: string; contactEmail: string; evidenceText: string; status: string; events: { title: string; detail: string; eventDate: string | null }[]; sentAt?: string | null; generatedAt?: string },
): string {
  const entitled = verdict.items.filter((i) => i.status === "entitled");
  const uncertain = verdict.items.filter((i) => i.status === "uncertain" || i.status === "ask");
  const hasReply = opts.events.some((e) => /reply/i.test(e.title + " " + e.detail));
  const readiness = evidenceReadiness({...f, evidenceText: opts.evidenceText, pnr: opts.pnr, passengerName: opts.passengerName, contactEmail: opts.contactEmail, hasAirlineReply: hasReply});
  return `AIRSEWA GRIEVANCE PACK — prepared with FogRescue
File at: https://airsewa.gov.in (AirSewa portal/app, Ministry of Civil Aviation)
Legal basis: DGCA CAR Section 3, Series M, Part IV, Rev. 4 — para 3.9.2 (grievance on AirSewa)

== Fields AirSewa asks for ==
Airline: ${f.airline || "[fill in]"}
Flight number: ${f.flightNumber || "[fill in]"}
Flight date: ${f.flightDate || "[fill in]"}
Route: ${[f.origin, f.destination].filter(Boolean).join(" -> ") || "[fill in]"}
PNR / booking reference: ${opts.pnr || "[fill in]"}
Passenger name: ${opts.passengerName || "[fill in]"}
Contact: ${opts.contactEmail || "[fill in]"}
Problem type: ${f.disruptionType === "cancelled" ? "Cancellation" : f.disruptionType === "delayed" ? "Delay" : "Denied boarding"}${f.reasonText ? ` — reason as recorded by passenger: ${f.reasonText}` : ""}
Passenger choice recorded: ${f.preferredOption === "refund" ? "full refund" : f.preferredOption === "alternate" ? "alternate flight" : "not decided"}
Claim sent to airline: ${opts.sentAt ? opts.sentAt.slice(0, 10) : "not recorded in FogRescue — complain to the airline first and keep the reference number"}

== Where each part came from (provenance) ==
- Flight facts above: entered/confirmed by the passenger in FogRescue; not independently verified by FogRescue.
- Airline message quoted below (if any): pasted by the passenger, with name/PNR/email/phone removed; attach the original screenshot on AirSewa.
- Relief list: deterministic DGCA rules calculation (${verdict.rulesVersion}, checked ${verdict.verifiedOn}), not an airline admission and not legal advice.
- Case history: stages/notes logged by the passenger in FogRescue with the dates shown.
- Pack generated: ${opts.generatedAt ?? "date not recorded"}.

== Grievance summary (paste into AirSewa) ==
My flight ${routeLine(f)} was ${f.disruptionType === "denied_boarding" ? "subject to denied boarding" : f.disruptionType}.${f.reasonText ? ` Reason given by airline: ${f.reasonText}.` : ""} ${verdict.summary}

Relief sought under DGCA CAR Part IV (entitled on the recorded facts):
${entitled.map((i) => `- ${i.title} (${i.clause})`).join("\n") || "- Resolution as per CAR Part IV"}
${uncertain.length ? `Also asked for, not guaranteed on these facts:\n${uncertain.map((i) => `- ${i.title} (${i.clause})`).join("\n")}\n` : ""}
Refund timeline applicable: ${verdict.refundTimeline}

== Case history so far ==
Current status in FogRescue: ${opts.status}
${opts.events.length ? opts.events.map((e) => `- ${e.eventDate ?? ""} ${e.title}${e.detail ? ": " + e.detail : ""}`).join("\n") : "- (No steps logged yet — complain to the airline first and keep the reference number.)"}

== Evidence readiness ==
Score: ${readiness.score}% — ${readiness.note}
${readiness.checklist.map(c=>`- [${c.done?"x":" "}] ${c.label}`).join("\n")}

== Evidence to attach on AirSewa ==
- E-ticket / booking confirmation (with PNR)
- Cancellation/delay SMS or email screenshot (with timestamp)
- Boarding pass, if issued
- Airline replies and complaint reference number
- Receipts for meals/hotel/transport you paid for
${opts.evidenceText.trim() ? `\n== Airline message on record ==\n${opts.evidenceText.trim()}\n` : ""}
Note: Fog/weather is an extraordinary circumstance — compensation is not payable where the disruption is clearly attributable to it (CAR Part IV para 1.5, 3.3.4). This grievance claims the alternate-flight/refund choice and the facilities that actually apply on these facts (fog care under para 3.4.4 is uncertain, not guaranteed), and asks the airline to confirm the recorded cause in writing.

${DISCLAIMER}
Rules: ${verdict.rulesVersion} · Checked ${verdict.verifiedOn}.`;
}

/**
 * Shareable plain-text rights report (WhatsApp/messages). Built from Facts
 * only — the Facts type has no PNR, passenger-name, or contact field, so a
 * report structurally cannot contain them. Safe to forward to family or a
 * travel group chat.
 */
export function rightsReport(f: Facts, verdict: Verdict): string {
  const disruptionWord =
    f.disruptionType === "cancelled" ? "Cancelled" : f.disruptionType === "delayed" ? "Delayed" : "Denied boarding";
  const flightLine =
    [f.airline, f.flightNumber, [f.origin, f.destination].filter(Boolean).join(" → "), f.flightDate].filter(Boolean).join(" · ") ||
    "Flight details not recorded";
  const entitled = verdict.items.filter((i) => i.status === "entitled");
  const open = verdict.items.filter((i) => i.status === "uncertain" || i.status === "ask");
  const lines: string[] = [
    "My DGCA passenger rights — checked with FogRescue",
    "",
    `Flight: ${flightLine}`,
    `What happened: ${disruptionWord}`,
    `Airline's stated reason: ${verdict.statedReason}`,
    "",
    verdict.headline,
    "",
  ];
  if (entitled.length) {
    lines.push("What the airline owes me:");
    for (const i of entitled) lines.push(`• ${i.title} (${i.clause})`);
    lines.push("");
  }
  if (open.length) {
    lines.push("Still to confirm / ask:");
    for (const i of open) lines.push(`• ${i.title} (${i.clause})`);
    lines.push("");
  }
  if (verdict.humanReview) lines.push(`Needs a human look: ${verdict.humanReview}`, "");
  lines.push(
    `Refund timeline: ${verdict.refundTimeline}`,
    "",
    `Rules: ${verdict.rulesVersion} · Checked ${verdict.verifiedOn}`,
    verdict.disclaimer,
    "",
    "Flight cancelled or delayed in the fog? Check your own rights free on FogRescue — paste the airline's message, get the DGCA answer clause by clause.",
  );
  return lines.join("\n");
}
