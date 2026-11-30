// Nearby rooms (A3, PBI-41). Everything here runs in the browser:
// the visitor's location is never sent to the server (design §2.2, §6.6).

/** Rooms within this distance go in the "Near you" section (design §11). */
export const NEAR_YOU_RADIUS_METERS = 500;
/** A fix less precise than this hides "Near you" (design §7.5, §11). */
export const PRECISE_ACCURACY_METERS = 1000;

const EARTH_RADIUS_METERS = 6_371_000;

export type VisitorPosition = {
  latitude: number;
  longitude: number;
  /** Radius of the 95% confidence circle, in meters (Geolocation API). */
  accuracy: number;
};

type Located = { latitude: number; longitude: number };

/** Great-circle distance in meters (haversine formula). */
export function distanceMeters(from: Located, to: Located): number {
  const toRadians = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = toRadians(to.latitude - from.latitude);
  const dLon = toRadians(to.longitude - from.longitude);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(from.latitude)) *
      Math.cos(toRadians(to.latitude)) *
      Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** "about 300 m" below 1 km (nearest 50 m), "1.2 km" above (design §7.5). */
export function formatDistance(meters: number): string {
  const rounded = Math.round(meters / 50) * 50;
  if (rounded < 1000) {
    return rounded === 0 ? "under 50 m" : `about ${rounded} m`;
  }
  return `${(meters / 1000).toFixed(1)} km`;
}

export type RoomWithDistance<T> = { room: T; distance: number };

export type NearbyGroups<T> = {
  /** Rooms within 500 m, nearest first. Empty when the fix is imprecise. */
  nearYou: RoomWithDistance<T>[];
  /** Every other room, nearest first. */
  others: RoomWithDistance<T>[];
  /** True when accuracy is worse than 1 km, so "Near you" is hidden. */
  imprecise: boolean;
};

/** Sorts rooms nearest first and splits off the "Near you" section. */
export function groupRoomsByDistance<T extends Located & { name: string }>(
  rooms: readonly T[],
  position: VisitorPosition,
): NearbyGroups<T> {
  const sorted = rooms
    .map((room) => ({ room, distance: distanceMeters(position, room) }))
    .sort(
      (a, b) =>
        a.distance - b.distance || a.room.name.localeCompare(b.room.name),
    );
  const imprecise = position.accuracy > PRECISE_ACCURACY_METERS;
  if (imprecise) {
    return { nearYou: [], others: sorted, imprecise };
  }
  return {
    nearYou: sorted.filter((item) => item.distance <= NEAR_YOU_RADIUS_METERS),
    others: sorted.filter((item) => item.distance > NEAR_YOU_RADIUS_METERS),
    imprecise,
  };
}
