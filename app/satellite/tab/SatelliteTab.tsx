"use client";

import "leaflet/dist/leaflet.css";
import "./satellite-tab.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, type Person } from "../../lib/api";
import { LoadingBlock } from "../../components/loading";
import { ImageryCard, NdviMapCard } from "./SatelliteCards";
import { GrowthChartCard, NO_GROWTH, PassesCard, type Growth } from "./GrowthViews";

/**
 * The satellite view of one farm, from the standalone satellite tab
 * (D:\OneRoot\oneroot-satellite-tab): everything is read in the browser from
 * Element 84 Earth Search by tab/dashboard.js; the backend only supplies the
 * farmer's boundary. Crop growth only:
 *
 *   row 1  Crop growth graph (left)  ·  NDVI crop-health map (right)
 *   row 2  Satellite imagery (Sentinel-2), with the Esri blend slider
 *   row 3  Satellite pictures: every clear pass, each with its own loader,
 *          appearing as soon as that pass is read
 *
 * Mount it with key={farmerId}: the logic runs once per mount and is torn
 * down (destroy) when the farmer changes.
 */

type Corner = { latitude: number; longitude: number };
type TabApi = {
  destroy: () => void;
  drawPass: (scene: unknown, id: string) => Promise<void>;
} & Record<string, (...a: unknown[]) => unknown>;
type TabModule = {
  init: (opts: { farm: { name: string; crop?: string; geofence: Corner[] }; onGrowth: (g: Growth) => void }) => TabApi;
};

/** The farm boundary; a farm with only a GPS point gets a ~30 m square round it, as the backend does. */
function boundaryOf(p: Person): Corner[] | null {
  const g = (p.geofence ?? []).filter((c) => Number.isFinite(c?.latitude) && Number.isFinite(c?.longitude));
  if (g.length >= 3) return g.map((c) => ({ latitude: Number(c.latitude), longitude: Number(c.longitude) }));
  const { latitude: lat, longitude: lon } = p.location ?? {};
  if (lat == null || lon == null) return null;
  const dLat = 15 / 111_320;
  const dLon = 15 / (111_320 * Math.cos((lat * Math.PI) / 180));
  return [
    { latitude: lat + dLat, longitude: lon - dLon },
    { latitude: lat + dLat, longitude: lon + dLon },
    { latitude: lat - dLat, longitude: lon + dLon },
    { latitude: lat - dLat, longitude: lon - dLon },
  ];
}

export function SatelliteTab({ farmerId }: { farmerId: string }) {
  const tab = useRef<TabApi | null>(null);
  const [farmer, setFarmer] = useState<Person | null>(null);
  const [err, setErr] = useState("");
  const [growth, setGrowth] = useState<Growth>(NO_GROWTH);
  const call = useCallback((fn: string, ...a: unknown[]) => {
    tab.current?.[fn]?.(...a);
  }, []);
  const draw = useCallback(async (scene: unknown, id: string) => {
    if (!tab.current) throw new Error("Satellite view closed");
    await tab.current.drawPass(scene, id);
  }, []);

  useEffect(() => {
    let alive = true;
    api.getUser(farmerId).then(
      (p) => {
        if (!alive) return;
        if (!boundaryOf(p)) setErr("This farmer has no farm boundary or GPS location yet. Draw the boundary in the app to see this.");
        setFarmer(p);
      },
      (e) => alive && setErr(e instanceof Error ? e.message : "Could not load the farmer")
    );
    return () => {
      alive = false;
    };
  }, [farmerId]);

  useEffect(() => {
    const geofence = farmer && boundaryOf(farmer);
    if (!farmer || !geofence) return undefined;
    let alive = true;
    import("./dashboard").then((m) => {
      if (!alive) return;
      tab.current = (m as unknown as TabModule).init({
        farm: { name: farmer.name || "Farm", geofence },
        onGrowth: (g) => alive && setGrowth(g),
      });
    });
    return () => {
      alive = false;
      tab.current?.destroy();
      tab.current = null;
    };
  }, [farmer]);

  if (err) {
    return (
      <div className="sat-tab">
        <section className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-950">
          <div className="err">{err}</div>
        </section>
      </div>
    );
  }
  if (!farmer) return <LoadingBlock label="Loading the farm…" fill={false} />;
  return (
    <div className="sat-tab">
      {/* farm controls the shared logic expects; never shown */}
      <div hidden>
        <select id="farmSel"></select>
        <span id="lockBtn"></span>
        <div id="home"></div>
        <input id="fName" />
        <input id="fArea" />
        <select id="fCrop"></select>
        <textarea id="fGeo" />
        <span id="drawMsg"></span>
        <div id="map" style={{ height: 10 }}></div>
        <table id="farmTbl"></table>
      </div>
      <main className="sat-main">
        <div className="grid min-w-0 gap-4 xl:grid-cols-2">
          <GrowthChartCard growth={growth} />
          <NdviMapCard />
        </div>
        <ImageryCard call={call} />
        <PassesCard growth={growth} draw={draw} />
      </main>
    </div>
  );
}
