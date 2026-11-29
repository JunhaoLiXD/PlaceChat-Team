"use client";

// Location permission and one GPS fix per visit (A3, PBI-40, design §7.5).
// The position stays in component memory: it is never stored or sent to the server.

import { useCallback, useEffect, useRef, useState } from "react";

import type { VisitorPosition } from "@/lib/nearby";

/** First try waits this long for a GPS fix before falling back (design §11). */
export const GPS_TIMEOUT_MS = 10_000;
/** A cached fix up to this old is good enough. */
export const GPS_MAXIMUM_AGE_MS = 60_000;

export type NearbyLocation =
  | { status: "idle" }
  | { status: "locating" }
  | { status: "located"; position: VisitorPosition }
  | { status: "denied" }
  | { status: "unavailable" };

/**
 * Set after a successful fix, cleared on a denial. Holds only "1": never a position.
 * Needed because WebKit (Safari, and every iPhone browser) remembers an allowed site
 * but its Permissions API doesn't report "granted", so the query alone can't tell.
 */
export const NEARBY_OPT_IN_KEY = "placechat.nearbyOptIn";

function readOptIn() {
  try {
    return window.localStorage.getItem(NEARBY_OPT_IN_KEY) === "1";
  } catch {
    return false;
  }
}

function writeOptIn(on: boolean) {
  try {
    if (on) window.localStorage.setItem(NEARBY_OPT_IN_KEY, "1");
    else window.localStorage.removeItem(NEARBY_OPT_IN_KEY);
  } catch {
    // Storage blocked (private mode): the button still works.
  }
}

async function queryPermission(): Promise<PermissionState | undefined> {
  try {
    const status = await navigator.permissions?.query({ name: "geolocation" });
    return status?.state;
  } catch {
    // Some browsers can't query geolocation.
    return undefined;
  }
}

// GeolocationPositionError codes (not defined as globals in every test environment).
const PERMISSION_DENIED = 1;
const TIMEOUT = 3;

function requestPosition(enableHighAccuracy: boolean) {
  return new Promise<GeolocationPosition>((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy,
      timeout: GPS_TIMEOUT_MS,
      maximumAge: GPS_MAXIMUM_AGE_MS,
    });
  });
}

/** Precise GPS first; on a timeout (common indoors) retry once with network location. */
async function locateOnce(): Promise<GeolocationPosition> {
  try {
    return await requestPosition(true);
  } catch (error) {
    if ((error as GeolocationPositionError)?.code === TIMEOUT) {
      return requestPosition(false);
    }
    throw error;
  }
}

export function useNearbyLocation() {
  const [location, setLocation] = useState<NearbyLocation>({ status: "idle" });
  const active = useRef(true);
  const busy = useRef(false);

  const locate = useCallback(async () => {
    if (busy.current) return;
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setLocation({ status: "unavailable" });
      return;
    }
    busy.current = true;
    setLocation({ status: "locating" });
    try {
      const { coords } = await locateOnce();
      writeOptIn(true);
      if (!active.current) return;
      setLocation({
        status: "located",
        position: {
          latitude: coords.latitude,
          longitude: coords.longitude,
          accuracy: coords.accuracy,
        },
      });
    } catch (error) {
      const denied =
        (error as GeolocationPositionError)?.code === PERMISSION_DENIED;
      if (denied) writeOptIn(false);
      if (!active.current) return;
      setLocation({ status: denied ? "denied" : "unavailable" });
    } finally {
      busy.current = false;
    }
  }, []);

  // Locate on each visit without a click when the browser reports "granted",
  // or when this visitor turned it on before (WebKit never reports "granted").
  useEffect(() => {
    active.current = true;
    let cancelled = false;
    void queryPermission().then((state) => {
      if (cancelled) return;
      if (state === "denied") {
        writeOptIn(false);
        return;
      }
      if (state === "granted" || readOptIn()) void locate();
    });
    return () => {
      cancelled = true;
      active.current = false;
    };
  }, [locate]);

  return { location, locate };
}
