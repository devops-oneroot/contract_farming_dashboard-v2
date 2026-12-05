"use client";

import { Check, MapPin, Pencil, Plus, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";

import { api, type Region } from "../lib/api";
import { usePerm } from "../lib/use-perm";
import { asShortText, LIMITS, textError } from "../lib/validation";
import { useFieldErrors } from "../lib/use-field-errors";
import { FieldError } from "./field-error";

/** What is wrong with each of a region's fields, keyed by field (with `prefix`, e.g. "e-" for the row being edited). */
const regionErrors = (r: { district: string; taluk: string; code: string }, prefix = "") => ({
  [`${prefix}district`]: textError(r.district, { label: "the district", min: 3 }),
  [`${prefix}taluk`]: textError(r.taluk, { label: "the taluk", min: 3 }),
  [`${prefix}code`]: r.code.trim().length < 2 || r.code.trim().length > 6 ? "The code must be 2 to 6 letters or digits." : null,
});

/** Red border on a field that has an error message under it. */
const red = (on: unknown) => (on ? " border-red-500!" : "");

/**
 * The taluks the company sells in, and the code each one's bills carry.
 *
 * The code is typed, not derived from the name: Chamarajanagar is CHM, not CHA,
 * and no rule short of asking gets that right. It is also what a farmer reads
 * off the paper they were handed, so it has to be the office's choice.
 *
 * District and taluk suggestions come from the places our own farmers already
 * sit in, rather than an outside list — no key to manage, nothing to go down,
 * and the spellings match the records these bills will be reconciled against.
 */
export function RegionsDialog({ onClose }: { onClose: () => void }) {
  const perm = usePerm("agronomists");
  const [regions, setRegions] = useState<Region[]>([]);
  const [districts, setDistricts] = useState<string[]>([]);
  const [taluks, setTaluks] = useState<string[]>([]);
  const [district, setDistrict] = useState("");
  const [taluk, setTaluk] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // "district" / "taluk" / "code" for the add row, "e-…" for the row being edited.
  const { errors, check, clear, set, setErrors } = useFieldErrors<string>();
  /** The region being corrected, held as text while it is being typed. */
  const [editing, setEditing] = useState<{
    id: string;
    district: string;
    taluk: string;
    code: string;
  } | null>(null);

  const load = () => api.listRegions().then(setRegions).catch(() => setRegions([]));

  useEffect(() => {
    load();
    api.farmerPlaces().then((p) => setDistricts(p.districts ?? [])).catch(() => setDistricts([]));
  }, []);

  /**
   * Taluks narrow to the district being typed, the way the farmer filters do —
   * and before one is chosen, every taluk we know of is offered.
   *
   * Always asked for, rather than cleared on the spot when the district is
   * emptied: setting state straight from an effect body makes React render
   * twice for one change, and the answer is a moment away in any case.
   */
  useEffect(() => {
    api
      .farmerPlaces(district ? { district } : {})
      .then((p) => setTaluks(p.taluks ?? []))
      .catch(() => setTaluks([]));
  }, [district]);

  const add = async () => {
    setError(null);
    if (!check(regionErrors({ district, taluk, code }))) return;
    setBusy(true);
    try {
      await api.createRegion({ district: district.trim(), taluk: taluk.trim(), code: code.trim() });
      setTaluk("");
      setCode("");
      await load();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Could not add that region.";
      // A duplicate code or taluk is about that field.
      if (/code/i.test(msg)) set("code", msg);
      else if (/taluk/i.test(msg)) set("taluk", msg);
      else setError(msg);
    } finally {
      setBusy(false);
    }
  };

  const saveEdit = async () => {
    if (!editing) return;
    setError(null);
    if (!check(regionErrors(editing, "e-"))) return;
    setBusy(true);
    try {
      await api.updateRegion(editing.id, {
        district: editing.district.trim(),
        taluk: editing.taluk.trim(),
        code: editing.code.trim(),
      });
      setEditing(null);
      await load();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Could not save that region.";
      if (/code/i.test(msg)) set("e-code", msg);
      else if (/taluk/i.test(msg)) set("e-taluk", msg);
      else setError(msg);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (r: Region) => {
    setError(null);
    try {
      await api.deleteRegion(r._id);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not remove that region.");
    }
  };

  return (
    <div className="modal-backdrop">
      <div className="modal-panel border border-zinc-200 sm:max-w-2xl dark:border-zinc-800">
        <div className="flex items-start justify-between gap-3 border-b border-zinc-100 px-4 py-4 sm:px-5 dark:border-zinc-900">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-lg font-semibold">
              <MapPin size={18} className="text-brand-600" /> Regions
            </h2>
            <p className="mt-0.5 text-xs text-zinc-500">
              Bills are numbered per taluk — ENP-CHM01 out of Chamarajanagar, ENP-GOK01 out of
              Gokak.
            </p>
          </div>
          <button onClick={onClose} className="shrink-0 rounded-lg p-1 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-900">
            <X size={18} />
          </button>
        </div>

        <div className="space-y-4 px-4 py-4 sm:px-5">
          {perm.add && (
            <div className="grid items-start gap-2 sm:grid-cols-[1fr_1fr_auto_auto]">
              <div>
                <input
                  list="region-districts"
                  value={district}
                  onChange={(e) => {
                    setDistrict(asShortText(e.target.value));
                    clear("district");
                  }}
                  maxLength={LIMITS.shortText}
                  placeholder="District"
                  aria-invalid={!!errors.district}
                  className={"w-full rounded-lg border border-zinc-300 bg-transparent px-3 py-2 text-sm dark:border-zinc-700" + red(errors.district)}
                />
                <FieldError message={errors.district} />
              </div>
              <datalist id="region-districts">
                {districts.map((d) => (
                  <option key={d} value={d} />
                ))}
              </datalist>
              <div>
                <input
                  list="region-taluks"
                  value={taluk}
                  onChange={(e) => {
                    setTaluk(asShortText(e.target.value));
                    clear("taluk");
                  }}
                  maxLength={LIMITS.shortText}
                  placeholder="Taluk"
                  aria-invalid={!!errors.taluk}
                  className={"w-full rounded-lg border border-zinc-300 bg-transparent px-3 py-2 text-sm dark:border-zinc-700" + red(errors.taluk)}
                />
                <FieldError message={errors.taluk} />
              </div>
              <datalist id="region-taluks">
                {taluks.map((t) => (
                  <option key={t} value={t} />
                ))}
              </datalist>
              <div className="sm:w-24">
                <input
                  value={code}
                  onChange={(e) => {
                    setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""));
                    clear("code");
                  }}
                  placeholder="CHM"
                  maxLength={6}
                  aria-invalid={!!errors.code}
                  className={"w-full rounded-lg border border-zinc-300 bg-transparent px-3 py-2 text-sm uppercase dark:border-zinc-700" + red(errors.code)}
                />
                <FieldError message={errors.code} />
              </div>
              <button
                onClick={add}
                disabled={busy}
                className="inline-flex items-center justify-center gap-1 rounded-lg bg-brand-500 px-3 py-2 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-50"
              >
                <Plus size={15} /> Add
              </button>
            </div>
          )}

          {editing && (regions.find((r) => r._id === editing.id)?.seq ?? 0) > 0 && (
            <p className="text-xs text-amber-600 dark:text-amber-400">
              Bills already issued keep the number printed on them — a new code only changes the ones
              issued from now on.
            </p>
          )}

          {error && <p className="text-sm text-red-600">{error}</p>}

          <div className="scroll-thin overflow-x-auto rounded-lg border border-zinc-200 dark:border-zinc-800">
            <table className="data-table compact">
              <thead>
                <tr>
                  <th>Taluk</th>
                  <th>District</th>
                  <th>Code</th>
                  <th className="num">Bills issued</th>
                  <th className="num">Agronomists</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {regions.map((r) => {
                  const open = editing?.id === r._id;
                  const cell =
                    "w-full rounded-lg border border-zinc-300 bg-transparent px-2 py-1 text-sm dark:border-zinc-700";
                  return (
                    <tr key={r._id}>
                      <td className="font-medium">
                        {open && editing ? (
                          <>
                          <input
                            value={editing.taluk}
                            onChange={(e) => {
                              setEditing({ ...editing, taluk: asShortText(e.target.value) });
                              clear("e-taluk");
                            }}
                            maxLength={LIMITS.shortText}
                            aria-invalid={!!errors["e-taluk"]}
                            className={cell + red(errors["e-taluk"])}
                          />
                          <FieldError message={errors["e-taluk"]} />
                          </>
                        ) : (
                          r.taluk
                        )}
                      </td>
                      <td className="text-zinc-500">
                        {open && editing ? (
                          <>
                          <input
                            value={editing.district}
                            onChange={(e) => {
                              setEditing({ ...editing, district: asShortText(e.target.value) });
                              clear("e-district");
                            }}
                            maxLength={LIMITS.shortText}
                            aria-invalid={!!errors["e-district"]}
                            className={cell + red(errors["e-district"])}
                          />
                          <FieldError message={errors["e-district"]} />
                          </>
                        ) : (
                          r.district
                        )}
                      </td>
                      <td>
                        {open && editing ? (
                          <>
                          <input
                            value={editing.code}
                            onChange={(e) => {
                              setEditing({
                                ...editing,
                                code: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""),
                              });
                              clear("e-code");
                            }}
                            maxLength={6}
                            aria-invalid={!!errors["e-code"]}
                            className={`${cell} w-20 font-mono uppercase${red(errors["e-code"])}`}
                          />
                          <FieldError message={errors["e-code"]} />
                          </>
                        ) : (
                          <span className="rounded-md bg-zinc-100 px-1.5 py-0.5 font-mono text-xs dark:bg-zinc-800">
                            ENP-{r.code}
                          </span>
                        )}
                      </td>
                      <td className="num">{r.seq}</td>
                      <td className="num">{r.agronomists ?? 0}</td>
                      <td className="text-right">
                        {open && editing ? (
                          <>
                            <button
                              onClick={saveEdit}
                              disabled={busy}
                              className="rounded-lg p-1 text-brand-600 hover:bg-brand-50 disabled:opacity-40 dark:hover:bg-brand-950/40"
                              aria-label="Save"
                            >
                              <Check size={16} />
                            </button>
                            <button
                              onClick={() => {
                                setEditing(null);
                                setErrors({});
                              }}
                              className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                              aria-label="Cancel"
                            >
                              <X size={16} />
                            </button>
                          </>
                        ) : (
                          <>
                            {perm.edit && (
                              <button
                                onClick={() =>
                                  (setErrors({}), setEditing({ id: r._id, district: r.district, taluk: r.taluk, code: r.code }))
                                }
                                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800"
                                aria-label={`Edit ${r.taluk}`}
                              >
                                <Pencil size={15} />
                              </button>
                            )}
                            {/* A region with bills against it is never offered
                                for deletion: those numbers are on paper. */}
                            {perm.delete && r.seq === 0 && (r.agronomists ?? 0) === 0 ? (
                              <button
                                onClick={() => remove(r)}
                                className="rounded-lg p-1 text-zinc-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
                                aria-label={`Remove ${r.taluk}`}
                              >
                                <Trash2 size={15} />
                              </button>
                            ) : null}
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {regions.length === 0 && (
                  <tr>
                    <td colSpan={6} className="whitespace-normal py-6 text-center text-sm text-zinc-400">
                      No regions yet. Until a taluk is added and an agronomist mapped to it, bills
                      keep the year-based numbering.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
