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
  rulesVersion: string;
  verifiedOn: string;
};

// Versioned rules: bump RULES_VERSION whenever the table below changes, and
// re-verify against the official CAR text. Shown on every verdict so a user
// (or an airline officer) can see exactly which rules produced the answer.
export const RULES_VERSION = "FogRescue rules v1.1 · DGCA CAR Part IV Rev. 4 (25 Jan 2023) · CAR Part II Rev. 3 (2026)";
export const RULES_VERIFIED_ON = "12 Dec 2026";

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

export function decide(f: Facts): Verdict {
  const extraordinary = isExtraordinary(f.reasonCategory);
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
        f.noticeTiming === "over_2_weeks"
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

    const lateNotice = f.noticeTiming === "under_24h" || f.noticeTiming === "at_airport";
    if (extraordinary) {
      items.push({
        title: "Cash compensation: not payable when fog/weather is the proven cause",
        detail:
          "Airlines are not liable to pay compensation for cancellations clearly attributable to meteorological conditions, ATC, or security risks — so if fog genuinely caused your cancellation, no compensation money is owed, whatever anyone promises you. Your money rights here are the alternate flight or the full refund above.",
        clause: "CAR Part IV, para 1.5 and 3.3.4",
        status: "not_entitled",
      });
      items.push({
        title: "Make the airline state the cause in writing",
        detail:
          "The weather exception only holds where the cancellation is 'clearly attributable' to the conditions — it is not enough for the airline to say 'fog' if the real cause was crew, aircraft rotation, or their own operations. Ask for the recorded cause of YOUR flight's cancellation in writing. If the stated cause does not hold up, the normal late-notice compensation rules (para 3.3.2) come back into play, and on delays the airline bears the burden of proof about notice (para 3.4.5).",
        clause: "CAR Part IV, para 1.5 and 3.4.5",
        status: "ask",
      });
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
    } else if (f.noticeTiming === "unknown") {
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
          detail: `Your expected delay (${delay}h) crosses the ${mealThreshold}h threshold for your flight's block time. If you checked in on time, meals/refreshments appropriate to the waiting time are free of charge.${extraordinary ? " Note: in extraordinary circumstances (fog/ATC) the airline is not strictly obliged under para 3.4.4 — ask anyway, and keep receipts." : ""}`,
          clause: "CAR Part IV, para 3.4.1 and 3.8.1(a)",
          status: extraordinary ? "uncertain" : f.checkedIn === false ? "uncertain" : "entitled",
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

    if (delay != null && delay > 6) {
      items.push({
        title: "Alternate flight within 6 hours OR full refund",
        detail:
          "A domestic flight expected to be delayed more than 6 hours from the published departure time: the airline must offer either an alternate flight within 6 hours or a full refund of the ticket. The choice is yours.",
        clause: "CAR Part IV, para 3.4.2",
        status: "entitled",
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
      const h = Number(m[1]);
      return h >= 20 || h < 3;
    })();
    if (delay != null && (delay > 24 || (delay > 6 && nightDeparture === true))) {
      items.push({
        title: "Hotel accommodation including transfers",
        detail: `Total delay over 24 hours${nightDeparture ? ", or over 6 hours for a flight scheduled between 8pm and 3am," : ""} means hotel accommodation when necessary, including transfers, free of charge.${extraordinary ? " In fog/extraordinary circumstances the airline is not strictly obliged (para 3.4.4) — ask firmly, keep receipts, and claim in writing." : ""}`,
        clause: "CAR Part IV, para 3.4.3 and 3.8.1(b)",
        status: extraordinary ? "uncertain" : "entitled",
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

  if (f.disruptionType === "denied_boarding") {
    headline = "Denied boarding: compensation is real here";
    summary =
      "If you held a confirmed ticket, reported on time, and were still refused a seat because the flight was overbooked, the airline must first seek volunteers — and involuntary denied boarding carries fixed compensation.";

    items.push({
      title: "Volunteers must be asked first",
      detail: "When confirmed passengers who reported on time exceed available seats, the airline must first ask for volunteers to give up seats in exchange for benefits.",
      clause: "CAR Part IV, para 3.2.1",
      status: "entitled",
    });
    items.push({
      title: "Compensation: 200% or 400% of one-way basic fare + fuel charge",
      detail:
        "No compensation if an alternate flight departs within 1 hour of the original. Otherwise: 200% (max ₹10,000) if the alternate departs within 24 hours; 400% (max ₹20,000) if it departs after 24 hours; or full ticket refund + 400% (max ₹20,000) if you do not take the alternate.",
      clause: "CAR Part IV, para 3.2.2",
      status: "entitled",
    });
    items.push({
      title: "Missed connection on the same ticket",
      detail:
        "If denied boarding on the first leg makes you arrive at your final destination 3+ hours late, the first airline compensates you under the same provisions.",
      clause: "CAR Part IV, para 3.2.3",
      status: "ask",
    });
  }

  items.push({
    title: "Refund timeline",
    detail: refundTimelineText(f),
    clause: "CAR Part II, Rev. 3 (2026)",
    status: "entitled",
  });

  nextSteps.push(
    "Save evidence now: cancellation/delay SMS or email screenshot, ticket/PNR, boarding pass, and any receipts (meals, hotel, cab). Timestamps decide compensation.",
    "Write to the airline first — customer care, then the Nodal Officer, then the Appellate Authority. Every airline must publish these contacts and give your complaint a unique reference number (para 3.10.4–3.10.5).",
    "State your choice clearly (alternate flight or refund) and the clause. FogRescue's draft letter below does this for you — review it, then send it yourself.",
    "If the airline does not resolve it, file a grievance on the AirSewa portal/app (para 3.9.2). FogRescue can prepare an AirSewa-ready pack from your case.",
    "Still unsatisfied after AirSewa? You may approach a statutory body/court under applicable law (para 3.9.3).",
  );

  return {
    headline,
    summary,
    items,
    nextSteps,
    refundTimeline: refundTimelineText(f),
    extraordinary,
    rulesVersion: RULES_VERSION,
    verifiedOn: RULES_VERIFIED_ON,
  };
}

export function missingEvidence(f: Facts & { evidenceText: string; pnr: string }): string[] {
  const missing: string[] = [];
  if (!f.airline.trim()) missing.push("Airline name");
  if (!f.flightNumber.trim()) missing.push("Flight number");
  if (!f.flightDate.trim()) missing.push("Flight date");
  if (!f.origin.trim() || !f.destination.trim()) missing.push("Route (from → to)");
  if (!f.pnr.trim()) missing.push("PNR / booking reference");
  if (f.noticeTiming === "unknown" && f.disruptionType === "cancelled")
    missing.push("When the airline informed you (SMS/email timestamp) — decides compensation");
  if (f.blockTimeHours == null) missing.push("Flight duration / block time — decides meal & compensation tiers");
  if (f.disruptionType === "delayed" && f.delayHours == null) missing.push("Expected delay in hours");
  if (!f.evidenceText.trim()) missing.push("The cancellation/delay message itself (paste it as evidence)");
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
  opts: { passengerName: string; pnr: string; contactEmail: string; evidenceText: string },
): string {
  const entitled = verdict.items.filter((i) => i.status === "entitled");
  const asks = entitled.map((i, idx) => `${idx + 1}. ${i.title} — ${i.detail} (${i.clause})`).join("\n");
  const disruptionWord =
    f.disruptionType === "cancelled" ? "cancelled" : f.disruptionType === "delayed" ? "delayed" : "denied boarding on";
  const reason = f.reasonText.trim() ? ` The reason communicated was: ${f.reasonText.trim()}.` : "";
  return `Subject: ${f.disruptionType === "denied_boarding" ? "Denied boarding" : f.disruptionType === "cancelled" ? "Flight cancellation" : "Flight delay"} — request under DGCA CAR Section 3, Series M, Part IV${f.flightNumber ? ` (${f.flightNumber}${f.flightDate ? ", " + f.flightDate : ""})` : ""}

Dear ${f.airline || "Airline"} Customer Care / Nodal Officer,

I was booked on ${routeLine(f) || "the flight mentioned below"}${opts.pnr ? `, PNR ${opts.pnr}` : ""}. The flight was ${disruptionWord}.${reason}

Under the DGCA Civil Aviation Requirements (Section 3, Series M, Part IV, Rev. 4), I request the following:

${asks || "1. A clear written statement of the facilities/refund applicable to my booking under CAR Part IV."}

Refund timeline: ${verdict.refundTimeline}
${verdict.extraordinary ? "\nI understand that compensation is not payable where a disruption is clearly attributable to meteorological conditions (para 1.5 / 3.3.4). Please confirm in writing the specific cause recorded for this flight's disruption. My requests above are for the alternate flight / refund and facilities the CAR provides in all cases.\n" : ""}
Please confirm in writing: (a) my chosen option, (b) the refund amount and date if refunding, and (c) a unique complaint reference number for this request (para 3.10.5).

${opts.evidenceText.trim() ? `Evidence attached/quoted: the airline's own message — "${opts.evidenceText.trim().slice(0, 600)}"\n` : ""}I have retained my ticket, the disruption message, and receipts, and can share them on request.

Thank you,
${opts.passengerName || "[Your full name]"}
${opts.contactEmail || "[Your email / phone]"}`;
}

export function airSewaPack(
  f: Facts,
  verdict: Verdict,
  opts: { passengerName: string; pnr: string; contactEmail: string; evidenceText: string; status: string; events: { title: string; detail: string; eventDate: string | null }[] },
): string {
  const entitled = verdict.items.filter((i) => i.status === "entitled");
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
Problem type: ${f.disruptionType === "cancelled" ? "Cancellation" : f.disruptionType === "delayed" ? "Delay" : "Denied boarding"}${f.reasonText ? ` — ${f.reasonText}` : ""}

== Grievance summary (paste into AirSewa) ==
My flight ${routeLine(f)} was ${f.disruptionType === "denied_boarding" ? "subject to denied boarding" : f.disruptionType}.${f.reasonText ? ` Reason given by airline: ${f.reasonText}.` : ""} ${verdict.summary}

Relief sought under DGCA CAR Part IV:
${entitled.map((i) => `- ${i.title} (${i.clause})`).join("\n") || "- Resolution as per CAR Part IV"}
Refund timeline applicable: ${verdict.refundTimeline}

== Case history so far ==
Current status in FogRescue: ${opts.status}
${opts.events.length ? opts.events.map((e) => `- ${e.eventDate ?? ""} ${e.title}${e.detail ? ": " + e.detail : ""}`).join("\n") : "- (No steps logged yet — complain to the airline first and keep the reference number.)"}

== Evidence to attach on AirSewa ==
- E-ticket / booking confirmation (with PNR)
- Cancellation/delay SMS or email screenshot (with timestamp)
- Boarding pass, if issued
- Airline replies and complaint reference number
- Receipts for meals/hotel/transport you paid for
${opts.evidenceText.trim() ? `\n== Airline message on record ==\n${opts.evidenceText.trim()}\n` : ""}
Note: Fog/weather is an extraordinary circumstance — compensation is not payable where the disruption is clearly attributable to it (CAR Part IV para 1.5, 3.3.4). This grievance claims the alternate flight / refund / facilities the CAR provides, and asks the airline to confirm the recorded cause in writing.`;
}
