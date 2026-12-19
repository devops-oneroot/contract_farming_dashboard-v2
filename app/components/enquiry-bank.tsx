"use client";

import { useEffect, useState } from "react";
import { Check, Landmark, Pencil, Plus, X } from "lucide-react";

import { api, type EnquiryBank } from "../lib/api";
import { Loader } from "./loading";

/** Longest bank name, Bank Ref. ID and remarks the server accepts. */
export const BANK_NAME_MAX = 60;
export const BANK_REF_MAX = 100;
export const NOTES_MAX = 300;

export const errorText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

/**
 * The Enquiries page's bank list as a popup: every bank with an Edit (rename)
 * button, and a box to add one. Banks are never deleted, so a farmer's bank
 * cannot disappear; a rename shows on every farmer at once.
 */
export function BankDialog({
  banks,
  onClose,
  onChanged,
}: {
  banks: EnquiryBank[];
  onClose: () => void;
  /** The whole list after an add or rename. */
  onChanged: (items: EnquiryBank[]) => void;
}) {
  const [name, setName] = useState("");
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Esc first leaves a rename, then closes.
      if (editing) setEditing(null);
      else onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, editing]);

  const add = async () => {
    if (!name.trim()) return;
    setAdding(true);
    setError(null);
    try {
      const r = await api.createEnquiryBank(name.trim());
      onChanged(r.items);
      setName("");
    } catch (e) {
      setError(errorText(e, "Could not add the bank"));
    } finally {
      setAdding(false);
    }
  };

  const rename = async () => {
    if (!editing) return;
    const was = banks.find((b) => b._id === editing.id)?.name;
    if (!editing.name.trim() || editing.name.trim() === was) {
      setEditing(null);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const r = await api.renameEnquiryBank(editing.id, editing.name.trim());
      onChanged(r.items);
      setEditing(null);
    } catch (e) {
      setError(errorText(e, "Could not rename the bank"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="banks-title"
        onClick={(e) => e.stopPropagation()}
        className="modal-panel flex flex-col sm:max-w-lg"
      >
        <div className="flex items-start gap-3 border-b border-zinc-100 px-5 py-4 dark:border-zinc-900">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600 dark:bg-brand-500/15">
            <Landmark size={20} />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="banks-title" className="text-lg font-semibold">
              Banks
            </h2>
            <p className="text-sm text-zinc-500">The banks you can pick for a farmer&apos;s enquiry.</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="shrink-0 rounded-lg p-1 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-900"
          >
            <X size={18} />
          </button>
        </div>

        <div className="space-y-4 px-5 py-4">
          {/* Add a bank */}
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              add();
            }}
          >
            <input
              aria-label="New bank name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={BANK_NAME_MAX}
              placeholder="Bank name, e.g. HDFC Bank"
              className="filter-control min-w-0 flex-1"
            />
            <button
              type="submit"
              disabled={adding || !name.trim()}
              className="flex shrink-0 items-center gap-1.5 rounded-lg bg-brand-500 px-4 py-2 text-sm font-medium text-white hover:bg-brand-600 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {adding ? <Loader label="" size={14} /> : <Plus size={15} />} Add
            </button>
          </form>

          {error && <p className="text-sm text-red-600">{error}</p>}

          {/* Every bank, each with Edit */}
          <ul className="divide-y divide-zinc-100 rounded-xl border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
            {banks.length === 0 && <li className="px-4 py-6 text-center text-sm text-zinc-500">No banks yet. Add one above.</li>}
            {banks.map((b) =>
              editing?.id === b._id ? (
                <li key={b._id} className="flex items-center gap-2 px-3 py-2">
                  <input
                    aria-label={`New name for ${b.name}`}
                    autoFocus
                    value={editing.name}
                    onChange={(e) => setEditing({ id: b._id, name: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        rename();
                      }
                    }}
                    maxLength={BANK_NAME_MAX}
                    className="filter-control min-w-0 flex-1"
                  />
                  <button
                    type="button"
                    onClick={rename}
                    disabled={saving || !editing.name.trim()}
                    aria-label="Save name"
                    title="Save"
                    className="rounded-lg p-2 text-emerald-600 hover:bg-emerald-50 disabled:opacity-40 dark:hover:bg-emerald-950/40"
                  >
                    {saving ? <Loader label="" size={14} /> : <Check size={16} />}
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditing(null)}
                    disabled={saving}
                    aria-label="Cancel"
                    title="Cancel"
                    className="rounded-lg p-2 text-zinc-500 hover:bg-zinc-100 disabled:opacity-40 dark:hover:bg-zinc-900"
                  >
                    <X size={16} />
                  </button>
                </li>
              ) : (
                <li key={b._id} className="flex items-center gap-3 px-4 py-2.5">
                  <Landmark size={15} className="shrink-0 text-zinc-400" />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">{b.name}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setEditing({ id: b._id, name: b.name });
                    }}
                    className="flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-900"
                  >
                    <Pencil size={12} /> Edit
                  </button>
                </li>
              )
            )}
          </ul>
        </div>
      </div>
    </div>
  );
}

