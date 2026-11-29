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
      if (!active.current) return;
      setLocation({
        status:
          (error as GeolocationPositionError)?.code === PERMISSION_DENIED
            ? "denied"
            : "unavailable",
      });
    } finally {
      busy.current = false;
    }
  }, []);

  // If the visitor already allowed location, locate on each visit without asking.
  useEffect(() => {
    active.current = true;
    let cancelled = false;
    const permissions =
      typeof navigator === "undefined" ? undefined : navigator.permissions;
    permissions
      ?.query({ name: "geolocation" })
      .then((status) => {
        if (!cancelled && status.state === "granted") void locate();
      })
      .catch(() => {
        // Some browsers can't query geolocation; the button still works.
      });
    return () => {
      cancelled = true;
      active.current = false;
    };
  }, [locate]);

  return { location, locate };
}
