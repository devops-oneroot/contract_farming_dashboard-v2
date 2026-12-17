"use client";

import { FieldError } from "./field-error";

/** The farm's GPS point as the two inputs hold it (strings, "" when empty). */
export type LatLng = { latitude: string; longitude: string };

export const EMPTY_LATLNG: LatLng = { latitude: "", longitude: "" };

/** A saved point as the inputs hold it. */
export function latLngOf(loc?: { latitude: number | null; longitude: number | null } | null): LatLng {
  return {
    latitude: loc?.latitude != null ? String(loc.latitude) : "",
    longitude: loc?.longitude != null ? String(loc.longitude) : "",
  };
}

/** What the server is sent: numbers, or both null to clear. */
export function latLngValue(v: LatLng): { latitude: number | null; longitude: number | null } {
  const lat = v.latitude.trim();
  const lng = v.longitude.trim();
  return { latitude: lat ? Number(lat) : null, longitude: lng ? Number(lng) : null };
}

/** Both or neither, each a number in range. Same rules as the server. */
export function latLngError(v: LatLng): string | null {
  const lat = v.latitude.trim();
  const lng = v.longitude.trim();
  if (!lat && !lng) return null;
  if (!lat || !lng) return "Enter both latitude and longitude, or neither.";
  const a = Number(lat);
  const b = Number(lng);
  if (!Number.isFinite(a) || a < -90 || a > 90) return "Latitude must be a number between -90 and 90.";
  if (!Number.isFinite(b) || b < -180 || b > 180) return "Longitude must be a number between -180 and 180.";
  return null;
}

const FIELD =
  "w-full rounded-lg border border-zinc-300 bg-transparent px-3 py-2 text-sm dark:border-zinc-700";

/**
 * Latitude and longitude of the farm, typed as decimal degrees - e.g. from
 * Google Maps, where a long-press on the farm shows "11.92612, 76.94375".
 */
export function LatLngFields({
  value,
  onChange,
  error,
}: {
  value: LatLng;
  onChange: (next: LatLng) => void;
  error?: string | null;
}) {
  const red = error ? " border-red-500!" : "";
  return (
    <div>
      <div className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-sm text-zinc-500">Latitude</label>
          <input
            type="number"
            step="any"
            min={-90}
            max={90}
            inputMode="decimal"
            placeholder="e.g. 11.92612"
            value={value.latitude}
            onChange={(e) => onChange({ ...value, latitude: e.target.value })}
            onWheel={(e) => e.currentTarget.blur()}
            aria-invalid={!!error}
            className={FIELD + red}
          />
        </div>
        <div>
          <label className="mb-1 block text-sm text-zinc-500">Longitude</label>
          <input
            type="number"
            step="any"
            min={-180}
            max={180}
            inputMode="decimal"
            placeholder="e.g. 76.94375"
            value={value.longitude}
            onChange={(e) => onChange({ ...value, longitude: e.target.value })}
            onWheel={(e) => e.currentTarget.blur()}
            aria-invalid={!!error}
            className={FIELD + red}
          />
        </div>
      </div>
      <FieldError message={error} />
      <p className="mt-1 text-xs text-zinc-500">
        Decimal degrees. In Google Maps, long-press the farm to copy them.
      </p>
    </div>
  );
}
