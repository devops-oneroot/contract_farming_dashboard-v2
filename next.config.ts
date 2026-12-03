import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    /*
     * Off: Turbopack's on-disk dev cache (on by default since Next 16.1) kept
     * serving old copies of edited modules - e.g. app/lib/api.ts without a
     * function it plainly has ("api.trackingLiveMap is not a function") - and,
     * being on disk, the stale copy came back after every restart. Without it
     * each `next dev` compiles from the source as it is; startup is a little
     * slower, edits always land.
     */
    turbopackFileSystemCacheForDev: false,
  },
};

export default nextConfig;
