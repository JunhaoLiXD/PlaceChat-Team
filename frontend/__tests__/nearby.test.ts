import { expect, test } from "vitest";

import {
  distanceMeters,
  formatDistance,
  groupRoomsByDistance,
} from "@/lib/nearby";

const libraryWest = { latitude: 29.6516, longitude: -82.3426 };

function room(name: string, latitude: number, longitude: number) {
  return { name, latitude, longitude };
}

test("distance uses the haversine formula", () => {
  expect(distanceMeters(libraryWest, libraryWest)).toBe(0);
  // 0.001 degrees of latitude is about 111 m everywhere.
  expect(
    distanceMeters(libraryWest, { ...libraryWest, latitude: 29.6526 }),
  ).toBeCloseTo(111.2, 0);
  // Library West to Southwest Recreation Center is about 2.9 km.
  const distance = distanceMeters(libraryWest, {
    latitude: 29.638,
    longitude: -82.3687,
  });
  expect(distance).toBeGreaterThan(2800);
  expect(distance).toBeLessThan(3000);
});

test("distances round to 50 m below 1 km and one decimal km above", () => {
  expect(formatDistance(10)).toBe("under 50 m");
  expect(formatDistance(30)).toBe("about 50 m");
  expect(formatDistance(312)).toBe("about 300 m");
  expect(formatDistance(326)).toBe("about 350 m");
  expect(formatDistance(970)).toBe("about 950 m");
  expect(formatDistance(980)).toBe("1.0 km");
  expect(formatDistance(1234)).toBe("1.2 km");
  expect(formatDistance(2960)).toBe("3.0 km");
});

test("rooms sort nearest first and those within 500 m go in Near you", () => {
  const rooms = [
    room("Far", 29.6616, -82.3426), // ~1.1 km
    room("Edge", 29.656, -82.3426), // ~490 m
    room("Here", 29.6516, -82.3426), // 0 m
    room("Just out", 29.6562, -82.3426), // ~510 m
  ];
  const groups = groupRoomsByDistance(rooms, { ...libraryWest, accuracy: 20 });

  expect(groups.imprecise).toBe(false);
  expect(groups.nearYou.map((item) => item.room.name)).toEqual([
    "Here",
    "Edge",
  ]);
  expect(groups.others.map((item) => item.room.name)).toEqual([
    "Just out",
    "Far",
  ]);
});

test("ties keep alphabetical order", () => {
  const groups = groupRoomsByDistance(
    [room("B", 29.6516, -82.3426), room("A", 29.6516, -82.3426)],
    { ...libraryWest, accuracy: 20 },
  );
  expect(groups.nearYou.map((item) => item.room.name)).toEqual(["A", "B"]);
});

test("accuracy worse than 1 km sorts by distance but hides Near you", () => {
  const rooms = [
    room("Far", 29.6616, -82.3426),
    room("Here", 29.6516, -82.3426),
  ];

  const imprecise = groupRoomsByDistance(rooms, {
    ...libraryWest,
    accuracy: 1500,
  });
  expect(imprecise.imprecise).toBe(true);
  expect(imprecise.nearYou).toEqual([]);
  expect(imprecise.others.map((item) => item.room.name)).toEqual([
    "Here",
    "Far",
  ]);

  // Exactly 1 km still counts as precise.
  expect(
    groupRoomsByDistance(rooms, { ...libraryWest, accuracy: 1000 }).imprecise,
  ).toBe(false);
});
