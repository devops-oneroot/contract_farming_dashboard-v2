"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowUpRight, UserRound } from "lucide-react";
import { api, type Person } from "../lib/api";
import { useAuth } from "../lib/auth";
import { can } from "../lib/rbac";
// PAUSED: the dashboard's own view - growth curve and image strip (components/crop-pulse.tsx).
// import { CropPulse } from "../components/crop-pulse";
import { SatelliteTab } from "./tab/SatelliteTab";
import { ScreenFilters } from "../components/date-range-filter";
import { DOWNLOAD_BTN } from "../components/excel-export";
import { LoadingBlock } from "../components/loading";
import { Select } from "../components/ui";
// import { usePerm } from "../lib/use-perm"; // PAUSED with CropPulse

/**
 * Field Operations > Satellite: one farm at a time, seen from space - the
 * standalone satellite tab's three cards, rendered as they are there
 * (tab/SatelliteTab.tsx): Sentinel-2 imagery with the Esri blend slider, the
 * NDVI crop-health map, and crop growth over the last 7 and 14 days, all read
 * in the browser from Element 84 Earth Search. The dashboard's own view
 * (components/crop-pulse.tsx) is paused.
 *
 * The farmer is picked in the filter bar under the top bar, beside the dates,
 * from the dashboard's own searchable dropdown (every farmer, loaded once when
 * the page opens). Who the farmer is lives on their own page - one click away
 * from the bar - so nothing here repeats it.
 *
 * The farmer is kept in the address (?farmer=<id>), so the farmer page's
 * "Crop growth" button opens straight onto theirs and a link can be shared.
 * With none given, the newest farmer whose farm has a location opens.
 */

/** Can the satellite see this farm: a drawn boundary, only a GPS point, or nothing. */
function farmLocation(p: Person) {
  const corners = p.geofenceCount ?? p.geofence?.length ?? 0;
  if (corners >= 3) return "boundary" as const;
  if (p.location?.latitude != null && p.location?.longitude != null) return "gps" as const;
  return "none" as const;
}

function SatellitePage() {
  const params = useSearchParams();
  const router = useRouter();
  // const perm = usePerm("farmers"); // PAUSED with CropPulse
  const { admin } = useAuth();
  const farmerId = params.get("farmer");
  const [farmers, setFarmers] = useState<Person[] | null>(null);
  /** The farmer from the address when the list does not hold them (e.g. trashed). */
  const [extra, setExtra] = useState<Person | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Every farmer, once. With none in the address, open the first the satellite can see.
  useEffect(() => {
    let alive = true;
    api
      .listFarmers()
      .then((list) => {
        if (!alive) return;
        setFarmers(list);
        if (!new URLSearchParams(window.location.search).get("farmer")) {
          const first = list.find((p) => farmLocation(p) !== "none") ?? list[0];
          if (first) router.replace(`/satellite?farmer=${first._id}`, { scroll: false });
          else setError("No farmers have been added yet.");
        }
      })
      .catch((e) => alive && setError(e instanceof Error ? e.message : "Could not load farmers"));
    return () => {
      alive = false;
    };
  }, [router]);

  const inList = farmers?.find((p) => p._id === farmerId) ?? null;
  // A farmer the list does not have (trashed, or opened by an old link): fetch them alone.
  useEffect(() => {
    if (!farmerId || !farmers || inList || extra?._id === farmerId) return undefined;
    let alive = true;
    api
      .getUser(farmerId)
      .then((p) => alive && setExtra(p))
      .catch(() => alive && setError("That farmer could not be found."));
    return () => {
      alive = false;
    };
  }, [farmerId, farmers, inList, extra?._id]);

  // The dropdown: "Name · Village" with the mobile at the end - all three searchable.
  // The mobile is the short part on the right, so the name always gets the room;
  // a farm the satellite cannot see is marked in the label.
  const options = useMemo(() => {
    const list = [...(farmers ?? [])];
    if (extra && !list.some((p) => p._id === extra._id)) list.unshift(extra);
    return list.map((p) => {
      const place = p.farmAddress?.village || p.farmAddress?.taluk;
      return {
        value: p._id,
        label: `${p.name}${place ? ` · ${place}` : ""}${farmLocation(p) === "none" ? " (no location)" : ""}`,
        hint: p.mobile,
      };
    });
  }, [farmers, extra]);

  return (
    <div className="space-y-4">
      {/* The farmer, in the bar under the top bar beside the dates. */}
      <ScreenFilters>
        {/* Wider than the bar's other filters (they shrink to fit): a farmer is
            a name and a village, and the list is as wide as this box. */}
        <div className="filter-field wide" style={{ width: "min(26rem, 100%)", maxWidth: "100%" }}>
          <label htmlFor="sat-farmer" className="filter-label">
            Farmer{farmers ? ` · ${farmers.length.toLocaleString("en-IN")}` : ""}
          </label>
          <Select
            id="sat-farmer"
            aria-label="Farmer"
            value={farmerId ?? ""}
            onValueChange={(v) => {
              if (!v) return;
              setError(null);
              router.replace(`/satellite?farmer=${v}`, { scroll: false });
            }}
            options={options}
            isSearch
            searchPlaceholder="Search name, village or mobile…"
            placeholder={farmers ? "Choose a farmer…" : "Loading farmers…"}
            disabled={!farmers}
            emptyText="No farmer matches"
            className="w-full"
          />
        </div>
        <div className="filter-field w-fit">
          <span className="filter-label invisible" aria-hidden>
            Profile
          </span>
          {/* Crop Growth has its own access: the profile link only for roles that may open Farmers. */}
          {farmerId && can(admin, "farmers") ? (
            <Link href={`/farmers/${farmerId}`} className={`${DOWNLOAD_BTN} group`} title="Open this farmer's page">
              <UserRound size={14} className="text-brand-600" /> Farmer profile
              <ArrowUpRight size={14} className="transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
            </Link>
          ) : (
            <span className={`${DOWNLOAD_BTN} pointer-events-none opacity-50`}>
              <UserRound size={14} /> Farmer profile <ArrowUpRight size={14} />
            </span>
          )}
        </div>
      </ScreenFilters>

      {error ? <p className="text-sm text-red-600">{error}</p> : null}
      {farmerId ? (
        // Keyed by farmer: a new farm starts clean, with nothing of the last one showing.
        // PAUSED: <CropPulse key={farmerId} farmerId={farmerId} canAdd={perm.add} canDelete={perm.delete} />
        <SatelliteTab key={farmerId} farmerId={farmerId} />
      ) : error ? null : (
        <LoadingBlock label="Loading farmers…" fill={false} />
      )}
    </div>
  );
}

// Suspense: the farmer is read from the address (?farmer=<id>).
export default function Satellite() {
  return (
    <Suspense fallback={<LoadingBlock fill={false} />}>
      <SatellitePage />
    </Suspense>
  );
}
