"use client";

import { CheckSquare, Square } from "lucide-react";
import type { EnquiryAnswers } from "../lib/api";

/**
 * The farmer's enquiry, the same six questions the app asks when an
 * agronomist onboards a farmer (app: src/components/enquiry-fields.tsx), so a
 * farmer added from the dashboard carries the same answers as one added in
 * the field. The keys match the server's constants/enquiry.js.
 */

/** Tractor implements, in the order the field team asked for them. */
export const ENQUIRY_IMPLEMENTS = [
  { key: "rotavator", label: "Rotavators" },
  { key: "mb_plough", label: "MB Ploughs" },
  { key: "five_axle_plough", label: "5 axle ploughs" },
  { key: "cultivator", label: "Cultivators" },
  { key: "bed_farm", label: "Bed farms" },
  { key: "power_tool", label: "Power tools" },
  { key: "mulcher", label: "Mulcher" },
];

/** What a drip irrigation farmer may want - shown only when drip is "yes". */
export const ENQUIRY_DRIP_PARTS = [
  { key: "laterals", label: "Laterals" },
  { key: "attachments", label: "Attachments" },
];

/** Nothing answered yet. `null` on a yes/no means "not asked", which is not "no". */
export const blankEnquiry = (): EnquiryAnswers => ({
  tractorImplements: null,
  implements: [],
  dripIrrigation: null,
  dripParts: [],
  insurance: null,
  kccLowCost: null,
  chemicals: null,
  bananaTissueCulture: null,
});

/** Fills any missing keys, so a farmer saved before enquiries existed reads as blank. */
export function enquiryOf(e?: Partial<EnquiryAnswers> | null): EnquiryAnswers {
  const merged = { ...blankEnquiry(), ...(e ?? {}) };
  merged.implements = merged.implements ?? [];
  merged.dripParts = merged.dripParts ?? [];
  // Saved before the Yes/No question existed: ticked implements already mean yes.
  if (merged.tractorImplements == null && merged.implements.length > 0) merged.tractorImplements = true;
  return merged;
}

/** Whether two enquiries differ, ignoring the order of ticked boxes. */
export function enquiryChanged(a: EnquiryAnswers, b: EnquiryAnswers): boolean {
  const canon = (e: EnquiryAnswers) =>
    JSON.stringify({
      tractorImplements: e.tractorImplements ?? null,
      implements: [...e.implements].sort(),
      dripIrrigation: e.dripIrrigation ?? null,
      dripParts: [...e.dripParts].sort(),
      insurance: e.insurance ?? null,
      kccLowCost: e.kccLowCost ?? null,
      chemicals: e.chemicals ?? null,
      bananaTissueCulture: e.bananaTissueCulture ?? null,
    });
  return canon(a) !== canon(b);
}

/**
 * What is still unanswered, or null when the enquiry is complete: every yes/no
 * answered, and a "yes" to implements or drip needs at least one item ticked.
 * The same rule the app applies at onboarding.
 */
export function enquiryMissing(e: EnquiryAnswers): string | null {
  if (e.tractorImplements === null) return "Enquiry: answer Tractor implements (Yes / No).";
  if (e.tractorImplements && e.implements.length === 0) return "Enquiry: tick at least one tractor implement.";
  if (e.dripIrrigation === null) return "Enquiry: answer Drip irrigation (Yes / No).";
  if (e.dripIrrigation && e.dripParts.length === 0) return "Enquiry: tick what they need for drip irrigation.";
  if (e.insurance === null) return "Enquiry: answer Insurance (Yes / No).";
  if (e.kccLowCost === null) return "Enquiry: answer KCC low cost (Yes / No).";
  if (e.chemicals === null) return "Enquiry: answer Chemicals (Yes / No).";
  if (e.bananaTissueCulture === null) return "Enquiry: answer Banana tissue culture (Yes / No).";
  return null;
}

/** The red asterisk every required field in the farmer forms carries. */
export function Req() {
  return <span className="text-red-600 dark:text-red-500">*</span>;
}

const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

/** One tickable box: Yes / No, an implement, a drip part. */
function Check({ checked, label, onClick }: { checked: boolean; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      onClick={onClick}
      className={`flex min-w-0 items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm transition ${
        checked
          ? "border-brand-500 bg-brand-50 font-semibold text-brand-800 dark:bg-brand-500/15 dark:text-brand-200"
          : "border-zinc-300 hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-900"
      }`}
    >
      {checked ? <CheckSquare size={16} className="shrink-0 text-brand-600" /> : <Square size={16} className="shrink-0 text-zinc-400" />}
      <span className="truncate">{label}</span>
    </button>
  );
}

/**
 * The enquiry questions:
 *  1. tractor implements yes / no - "yes" opens the implements to tick;
 *  2. drip irrigation yes / no - "yes" opens laterals and attachments;
 *  3. insurance, 4. KCC low cost, 5. chemicals, 6. banana tissue culture - yes / no.
 * Ticking an answer that is already ticked clears it (back to "not asked").
 */
export function EnquiryFields({
  value,
  onChange,
  required = false,
  error,
}: {
  value: EnquiryAnswers;
  onChange: (e: EnquiryAnswers) => void;
  /** A red asterisk on each question. Validation is the caller's, via enquiryMissing. */
  required?: boolean;
  /** Shown under the questions, e.g. what is still unanswered. */
  error?: string | null;
}) {
  const yesNo = (v: boolean | null, onSet: (next: boolean | null) => void) => (
    <div className="grid grid-cols-2 gap-2">
      <Check checked={v === true} label="Yes" onClick={() => onSet(v === true ? null : true)} />
      <Check checked={v === false} label="No" onClick={() => onSet(v === false ? null : false)} />
    </div>
  );

  const question = (label: string, control: React.ReactNode, sub?: React.ReactNode) => (
    <div>
      <p className="mb-1 text-sm text-zinc-500">
        {label} {required ? <Req /> : null}
      </p>
      {control}
      {sub}
    </div>
  );

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
        {question(
          "Tractor implements",
          yesNo(value.tractorImplements, (next) =>
            onChange({ ...value, tractorImplements: next, implements: next === true ? value.implements : [] })
          ),
          value.tractorImplements === true ? (
            <div className="mt-2 grid grid-cols-2 gap-2 border-l-2 border-brand-200 pl-3 dark:border-brand-500/30">
              {ENQUIRY_IMPLEMENTS.map((o) => (
                <Check
                  key={o.key}
                  checked={value.implements.includes(o.key)}
                  label={o.label}
                  onClick={() => onChange({ ...value, implements: toggle(value.implements, o.key) })}
                />
              ))}
            </div>
          ) : null
        )}
        {question(
          "Drip irrigation",
          yesNo(value.dripIrrigation, (next) =>
            onChange({ ...value, dripIrrigation: next, dripParts: next === true ? value.dripParts : [] })
          ),
          value.dripIrrigation === true ? (
            <div className="mt-2 border-l-2 border-brand-200 pl-3 dark:border-brand-500/30">
              <p className="mb-1 text-xs text-zinc-500">
                What they need {required ? <Req /> : null}
              </p>
              <div className="grid grid-cols-2 gap-2">
                {ENQUIRY_DRIP_PARTS.map((o) => (
                  <Check
                    key={o.key}
                    checked={value.dripParts.includes(o.key)}
                    label={o.label}
                    onClick={() => onChange({ ...value, dripParts: toggle(value.dripParts, o.key) })}
                  />
                ))}
              </div>
            </div>
          ) : null
        )}
        {question("Insurance", yesNo(value.insurance, (next) => onChange({ ...value, insurance: next })))}
        {question("KCC low cost", yesNo(value.kccLowCost, (next) => onChange({ ...value, kccLowCost: next })))}
        {question("Chemicals", yesNo(value.chemicals, (next) => onChange({ ...value, chemicals: next })))}
        {question(
          "Banana tissue culture",
          yesNo(value.bananaTissueCulture, (next) => onChange({ ...value, bananaTissueCulture: next }))
        )}
      </div>
      {error ? <p className="text-sm text-red-600">{error}</p> : null}
    </div>
  );
}
