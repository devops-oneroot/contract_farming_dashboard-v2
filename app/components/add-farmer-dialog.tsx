"use client";

import { useEffect, useState } from "react";
import { Mic, Plus, Trash2, X } from "lucide-react";

import { api, type CatalogCrop, type Person } from "../lib/api";
import { EMPTY_LOCATION, type FarmLocation, FarmLocationPicker } from "./farm-location-picker";
import { EMPTY_LATLNG, type LatLng, LatLngFields, latLngError, latLngValue } from "./lat-lng-fields";
import { Select } from "./ui";
import { FieldError } from "./field-error";
import { useFieldErrors } from "../lib/use-field-errors";
import { blankEnquiry, EnquiryFields, enquiryMissing, Req } from "./enquiry-fields";
import {
  asDecimal,
  asMobile,
  asName,
  asShortText,
  LIMITS,
  MOBILE_DIGITS,
  mobileError,
  mobileHint,
  nameError,
  numberError,
} from "../lib/validation";

/** Red border on a field that has an error message under it. */
const red = (on: unknown) => (on ? " border-red-500!" : "");

/** Every control in the dialog, so none can drift from the others. */
const FIELD = "w-full rounded-lg border border-zinc-300 bg-transparent px-3 py-2 text-sm dark:border-zinc-700";

/** The server's limit too. */
const MAX_CROPS = 20;

/** One crop being added; `key` only tells the rows apart. */
type CropRow = { key: number; name: string; variety: string; farmingType: string; dop: string; area: string };
let cropSeq = 1;
/** Contract by default, as in the crop schema, which treats anything else as contract. */
const newCrop = (): CropRow => ({ key: cropSeq++, name: "", variety: "", farmingType: "contract", dop: "", area: "" });

/** A labelled cell of the form grid, with an optional note under the control. */
function Field({
  label,
  required,
  hint,
  children,
}: {
  label: string;
  required?: boolean;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label className="mb-1 block text-sm text-zinc-500">
        {label} {required ? <Req /> : null}
      </label>
      {children}
      {hint ? <p className="mt-1 text-xs text-zinc-500">{hint}</p> : null}
    </div>
  );
}

/**
 * The Add farmer popup: People > Farmers, and the dialer's "Onboard farmer"
 * during a call. Mounted only while open, so it always starts blank.
 *
 * From the dialer it gets the number being called (`mobile`) and the call
 * (`callId`): the farmer is saved against that call, and its Exotel recording
 * becomes their onboarding audio as soon as Exotel has it.
 */
export function AddFarmerDialog({
  mobile: initialMobile = "",
  callId,
  onClose,
  onAdded,
}: {
  mobile?: string;
  callId?: string;
  onClose: () => void;
  onAdded: (farmer: Person) => void;
}) {
  const [agronomists, setAgronomists] = useState<Person[]>([]);
  const [catalog, setCatalog] = useState<CatalogCrop[]>([]);
  useEffect(() => {
    api.listAgronomists().then(setAgronomists).catch(() => {});
    api.listCropCatalog().then(setCatalog).catch(() => {});
  }, []);

  const [mobileBlurred, setMobileBlurred] = useState(false);
  const [form, setForm] = useState({
    name: "",
    mobile: asMobile(initialMobile),
    agronomistId: "",
    // The day we want the assigned agronomist to visit — yyyy-mm-dd, straight
    // from <input type="date">. Not the same as `dop`, which is the crop's
    // planting date.
    visitDate: "",
  });
  /** What they grow, one row each. A row with no crop picked is left out. */
  const [crops, setCrops] = useState<CropRow[]>(() => [newCrop()]);
  const setCrop = (key: number, patch: Partial<CropRow>) =>
    setCrops((list) => list.map((c) => (c.key === key ? { ...c, ...patch } : c)));
  /** Where the farm is - State > District > Taluk > Village, picked not typed. */
  const [location, setLocation] = useState<FarmLocation>(EMPTY_LOCATION);
  /** The farm's GPS point, optional - both or neither. */
  const [coords, setCoords] = useState<LatLng>(EMPTY_LATLNG);
  /** The enquiry, mandatory here as it is when the app onboards a farmer. */
  const [enquiry, setEnquiry] = useState(blankEnquiry());
  const [enquiryError, setEnquiryError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const { errors, check, clear, set } = useFieldErrors<"name" | "mobile" | "coords" | `dop${number}` | `area${number}`>();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const picked = crops.filter((c) => c.name);
    const ok = check({
      name: nameError(form.name, { label: "farmer's name" }),
      mobile: mobileError(form.mobile),
      // A crop needs its planting date - the server refuses one without.
      ...Object.fromEntries(
        picked.flatMap((c) => [
          [`dop${c.key}`, !c.dop && `Please enter the date of planting (D.O.P) for ${c.name}.`],
          [`area${c.key}`, numberError(c.area, { required: false, label: "area (acres)", max: 10000 })],
        ])
      ),
      coords: latLngError(coords),
    });
    const enquiryGap = enquiryMissing(enquiry);
    setEnquiryError(enquiryGap);
    if (!ok || enquiryGap) {
      if (ok) document.getElementById("add-farmer-enquiry")?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const farmer = await api.createFarmer({
        enquiry,
        name: form.name.trim(),
        mobile: form.mobile,
        agronomistId: form.agronomistId || null,
        // Meaningless without someone to do the visiting, so it only goes up
        // when an agronomist was actually picked.
        visitDate: (form.agronomistId && form.visitDate) || null,
        crops: picked.map((c) => ({
          name: c.name,
          variety: c.variety.trim() || undefined,
          farmingType: c.farmingType,
          dop: c.dop,
          area: c.area ? Number(c.area) : null,
        })),
        // Only once something below state is chosen: a state on its own - and
        // it is filled in for you when there is only one - says nothing about
        // where the farm is.
        farmAddress: location.district || location.taluk || location.village ? location : undefined,
        // Only when typed: both or neither, checked above.
        location: coords.latitude.trim() ? latLngValue(coords) : undefined,
        // The dialer's call: its recording becomes the onboarding audio.
        callId,
      });
      onAdded(farmer);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not add farmer";
      // A reply about the number (already registered…) goes under the number.
      if (/mobile|number|registered/i.test(msg)) set("mobile", msg);
      else setFormError(msg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop">
      <form onSubmit={submit} className="modal-panel border border-zinc-200 p-4 sm:max-w-3xl sm:p-6 dark:border-zinc-800">
        <div className="mb-5 flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">{callId ? "Onboard farmer" : "Add farmer"}</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-900"
          >
            <X size={18} />
          </button>
        </div>

        {callId ? (
          <p className="mb-4 flex items-start gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
            <Mic size={14} className="mt-0.5 shrink-0" />
            This call&apos;s recording becomes the farmer&apos;s onboarding audio as soon as Exotel has it, usually a
            minute after the call ends.
          </p>
        ) : null}

        {/* Two columns. The form is short fields — a name, a number, a
            date — and one per row made a tall dialog out of very little,
            with the crop half of it pushed below the fold. */}
        <div className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
          <Field label="Name" required>
            <input
              value={form.name}
              onChange={(e) => {
                setForm((f) => ({ ...f, name: asName(e.target.value) }));
                clear("name");
              }}
              maxLength={LIMITS.name}
              autoFocus
              placeholder="Farmer's full name"
              aria-invalid={!!errors.name}
              className={FIELD + red(errors.name)}
            />
            <FieldError message={errors.name} />
          </Field>

          <Field label="Mobile number" required>
            <input
              value={form.mobile}
              onChange={(e) => {
                setForm((f) => ({ ...f, mobile: asMobile(e.target.value) }));
                clear("mobile");
              }}
              onBlur={() => setMobileBlurred(true)}
              maxLength={MOBILE_DIGITS}
              inputMode="numeric"
              placeholder="10-digit number"
              aria-invalid={!!errors.mobile}
              className={FIELD + red(errors.mobile || mobileHint(form.mobile, mobileBlurred))}
            />
            <FieldError message={errors.mobile ?? mobileHint(form.mobile, mobileBlurred)} />
          </Field>

          <Field label="Assign agronomist">
            <Select
              value={form.agronomistId}
              onChange={(e) => setForm((f) => ({ ...f, agronomistId: e.target.value }))}
              className={FIELD}
            >
              <option value="">— Unassigned —</option>
              {agronomists.map((a) => (
                <option key={a._id} value={a._id}>
                  {a.name} ({a.mobile})
                </option>
              ))}
            </Select>
          </Field>

          {/*
            Only offered once an agronomist is picked — a visit day with
            nobody to do the visiting is not a thing we can ask for, and the
            submit handler drops it in that case anyway.
          */}
          {form.agronomistId ? (
            <Field label="Visit by" hint="Shows against them in the app under Farm Visits.">
              <input
                type="date"
                value={form.visitDate}
                onChange={(e) => setForm((f) => ({ ...f, visitDate: e.target.value }))}
                className={FIELD}
              />
            </Field>
          ) : (
            <div className="hidden sm:block" />
          )}
        </div>

        <div className="mt-5 border-t border-zinc-100 pt-4 dark:border-zinc-800">
          <p className="text-sm font-medium">Farm location (optional)</p>
          <p className="mb-3 text-xs text-zinc-500">
            Every district, taluk and village in the state, spelled the way the app names a farm from its boundary.
            When the boundary is drawn, its village, taluk and district replace this.
          </p>
          <FarmLocationPicker value={location} onChange={setLocation} />
          <div className="mt-3">
            <LatLngFields
              value={coords}
              onChange={(next) => {
                setCoords(next);
                clear("coords");
              }}
              error={errors.coords}
            />
          </div>
        </div>

        <div className="mt-5 border-t border-zinc-100 pt-4 dark:border-zinc-800">
          <p className="text-sm font-medium">Crops (optional)</p>
          <p className="mb-3 text-xs text-zinc-500">Add every crop the farmer grows, each with its own acres and planting date.</p>

          <div className="space-y-3">
            {crops.map((c, i) => {
              // Varieties offered depend on which catalog crop is picked.
              const varieties = catalog.find((x) => x.name === c.name)?.varieties ?? [];
              const areaErr = errors[`area${c.key}`];
              const dopErr = errors[`dop${c.key}`];
              return (
                <div key={c.key} className="rounded-xl border border-zinc-200 p-3 dark:border-zinc-800">
                  <div className="mb-2 flex min-h-7 items-center justify-between gap-2">
                    <span className="text-xs font-semibold uppercase tracking-wide text-zinc-500">Crop {i + 1}</span>
                    {crops.length > 1 ? (
                      <button
                        type="button"
                        onClick={() => setCrops((list) => list.filter((x) => x.key !== c.key))}
                        className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-red-600 dark:hover:bg-zinc-900"
                        title="Remove this crop"
                        aria-label={`Remove crop ${i + 1}`}
                      >
                        <Trash2 size={15} />
                      </button>
                    ) : null}
                  </div>

                  <div className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
                    <Field label="Crop">
                      <Select
                        value={c.name}
                        // Varieties belong to a crop, so clear the old one on change.
                        onChange={(e) => setCrop(c.key, { name: e.target.value, variety: "" })}
                        className={FIELD}
                      >
                        <option value="">— No crop yet —</option>
                        {catalog.map((x) => (
                          <option key={x._id} value={x.name}>
                            {x.name}
                          </option>
                        ))}
                      </Select>
                    </Field>

                    {c.name ? (
                      <>
                        <Field label="Area (acres)">
                          <input
                            value={c.area}
                            onChange={(e) => {
                              setCrop(c.key, { area: asDecimal(e.target.value, { int: 5, dp: 2 }) });
                              clear(`area${c.key}`);
                            }}
                            inputMode="decimal"
                            placeholder="e.g. 2.5"
                            aria-label={`Area in acres for crop ${i + 1}`}
                            aria-invalid={!!areaErr}
                            className={FIELD + red(areaErr)}
                          />
                          <FieldError message={areaErr} />
                        </Field>

                        {/* Asked before variety and planting date, because it
                            decides what those mean: a contract crop is worked to a
                            Package of Practices counted from the D.O.P, a regular
                            one is not. */}
                        <Field label="Farming type">
                          <Select
                            value={c.farmingType}
                            onChange={(e) => setCrop(c.key, { farmingType: e.target.value })}
                            className={FIELD}
                          >
                            <option value="contract">Contract farming</option>
                            <option value="regular">Regular farming</option>
                          </Select>
                        </Field>

                        <Field label="Variety">
                          {varieties.length > 0 ? (
                            <Select
                              value={c.variety}
                              onChange={(e) => setCrop(c.key, { variety: e.target.value })}
                              className={FIELD}
                            >
                              <option value="">— Any —</option>
                              {varieties.map((v) => (
                                <option key={v} value={v}>
                                  {v}
                                </option>
                              ))}
                            </Select>
                          ) : (
                            <input
                              value={c.variety}
                              onChange={(e) => setCrop(c.key, { variety: asShortText(e.target.value) })}
                              maxLength={LIMITS.shortText}
                              placeholder="Variety name"
                              className={FIELD}
                            />
                          )}
                        </Field>

                        {/* Mandatory for both farming types, as in the app and on
                            the server: a contract crop's schedule counts from it,
                            and a regular crop's planting date is tracked too. */}
                        <Field
                          label="Date of planting (D.O.P)"
                          required
                          hint={
                            c.farmingType === "contract"
                              ? "Required. The Package of Practices schedule is counted from this date."
                              : "Required. When the crop was actually sown."
                          }
                        >
                          <input
                            type="date"
                            // No upper limit: a planned planting can be booked ahead.
                            value={c.dop}
                            onChange={(e) => {
                              setCrop(c.key, { dop: e.target.value });
                              clear(`dop${c.key}`);
                            }}
                            aria-label={`Date of planting for crop ${i + 1}`}
                            aria-invalid={!!dopErr}
                            className={FIELD + red(dopErr)}
                          />
                          <FieldError message={dopErr} />
                        </Field>
                      </>
                    ) : null}
                  </div>
                </div>
              );
            })}

            <button
              type="button"
              onClick={() => setCrops((list) => [...list, newCrop()])}
              // One blank crop at a time: fill it before adding the next.
              disabled={crops.some((c) => !c.name) || crops.length >= MAX_CROPS}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-zinc-300 py-2.5 text-sm font-medium text-zinc-600 hover:border-brand-400 hover:text-brand-700 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-700 dark:text-zinc-300"
            >
              <Plus size={15} /> Add another crop
            </button>
          </div>
        </div>

        {/* The same questions the app asks when an agronomist onboards a farmer. */}
        <div id="add-farmer-enquiry" className="mt-5 border-t border-zinc-100 pt-4 dark:border-zinc-800">
          <p className="text-sm font-medium">
            Enquiry <Req />
          </p>
          <p className="mb-3 text-xs text-zinc-500">
            What the farmer is interested in. Every &quot;Yes&quot; reaches the team handling it on the Enquiries page.
          </p>
          <EnquiryFields
            value={enquiry}
            onChange={(next) => {
              setEnquiry(next);
              setEnquiryError(null);
            }}
            required
            error={enquiryError}
          />
        </div>

        <p className="mt-3 text-xs text-zinc-500">
          The farmer stays <strong>Incomplete</strong> until they have an agronomist, a farm boundary and at least one
          crop. The farm boundary is drawn in the mobile app.
        </p>

        {formError && <p className="mt-3 text-sm text-red-600">{formError}</p>}

        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" onClick={onClose} className="rounded-lg border border-zinc-300 px-4 py-2 text-sm dark:border-zinc-700">
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="rounded-lg bg-brand-500 px-4 py-2 text-sm font-medium text-white hover:bg-brand-600 disabled:opacity-60"
          >
            {saving ? "Adding…" : callId ? "Onboard farmer" : "Add farmer"}
          </button>
        </div>
      </form>
    </div>
  );
}
