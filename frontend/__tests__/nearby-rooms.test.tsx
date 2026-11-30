import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { RoomDirectory } from "@/components/room-directory";
import { MOCK_ROOMS } from "@/lib/mock-data";
import {
  GPS_MAXIMUM_AGE_MS,
  GPS_TIMEOUT_MS,
  NEARBY_OPT_IN_KEY,
} from "@/lib/use-nearby-location";

type Success = (position: GeolocationPosition) => void;
type Failure = (error: GeolocationPositionError) => void;

const WEBKIT = "Apple Computer, Inc.";
const libraryWest = { latitude: 29.6516, longitude: -82.3426 };
const alphabetical = [...MOCK_ROOMS]
  .map((room) => room.name)
  .sort((a, b) => a.localeCompare(b));

function fix(accuracy = 15, coords = libraryWest) {
  return {
    coords: { ...coords, accuracy },
    timestamp: 0,
  } as GeolocationPosition;
}

function failure(code: number) {
  return { code, message: "test" } as GeolocationPositionError;
}

function stubGeolocation(
  respond: (
    success: Success,
    failure: Failure,
    options?: PositionOptions,
  ) => void,
  permission?: PermissionState,
  vendor = "Google Inc.",
) {
  const getCurrentPosition = vi.fn(respond);
  const watchPosition = vi.fn();
  vi.stubGlobal("navigator", {
    ...navigator,
    vendor,
    geolocation: { getCurrentPosition, watchPosition, clearWatch: vi.fn() },
    permissions: permission
      ? { query: vi.fn().mockResolvedValue({ state: permission }) }
      : undefined,
  });
  return { getCurrentPosition, watchPosition };
}

function roomNames() {
  return screen
    .getAllByRole("heading", { level: 2 })
    .map((heading) => heading.textContent)
    .filter((name) => name !== "Campus rooms");
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_USE_MOCKS", "true");
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

test("rooms stay A-Z until the visitor asks, and nothing locates on its own", async () => {
  const geo = stubGeolocation(() => {}, "prompt");
  render(<RoomDirectory />);

  await screen.findByRole("button", { name: "Show rooms near me" });
  expect(roomNames()).toEqual(alphabetical);
  expect(geo.getCurrentPosition).not.toHaveBeenCalled();
});

test("granting location sorts nearest first with a Near you section", async () => {
  const fetchSpy = vi.fn();
  vi.stubGlobal("fetch", fetchSpy);
  const geo = stubGeolocation((success) => success(fix()), "prompt");
  render(<RoomDirectory />);

  fireEvent.click(
    await screen.findByRole("button", { name: "Show rooms near me" }),
  );

  const nearYou = await screen.findByRole("region", { name: "Near you" });
  expect(
    within(nearYou).getByRole("heading", { level: 2, name: "Library West" }),
  ).toBeDefined();
  expect(roomNames()[0]).toBe("Library West");
  expect(roomNames().at(-1)).toBe("Southwest Recreation Center");
  expect(screen.getByText("under 50 m away")).toBeDefined();
  expect(screen.getByRole("region", { name: "Farther away" })).toBeDefined();
  expect(screen.getByText(/sorted by distance from you/i)).toBeDefined();

  // One fix per visit with the design's options; never watchPosition.
  expect(geo.getCurrentPosition).toHaveBeenCalledTimes(1);
  expect(geo.getCurrentPosition.mock.calls[0][2]).toEqual({
    enableHighAccuracy: true,
    timeout: GPS_TIMEOUT_MS,
    maximumAge: GPS_MAXIMUM_AGE_MS,
  });
  expect(geo.watchPosition).not.toHaveBeenCalled();
  // The location is never sent anywhere.
  expect(fetchSpy).not.toHaveBeenCalled();
});

test("shows Finding rooms near you while waiting", async () => {
  stubGeolocation(() => {}, "prompt");
  render(<RoomDirectory />);

  fireEvent.click(
    await screen.findByRole("button", { name: "Show rooms near me" }),
  );

  expect(await screen.findByText("Finding rooms near you…")).toBeDefined();
  expect(
    (
      screen.getByRole("button", {
        name: "Show rooms near me",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
});

test("a denial keeps the full list in A-Z order with a short note", async () => {
  stubGeolocation((_, fail) => fail(failure(1)), "prompt");
  render(<RoomDirectory />);

  fireEvent.click(
    await screen.findByRole("button", { name: "Show rooms near me" }),
  );

  expect(await screen.findByText(/location is off/i)).toBeDefined();
  expect(roomNames()).toEqual(alphabetical);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByRole("region", { name: "Near you" })).toBeNull();
});

test("a GPS timeout retries once without high accuracy", async () => {
  const geo = stubGeolocation((success, fail, options) => {
    if (options?.enableHighAccuracy) fail(failure(3));
    else success(fix(40));
  }, "prompt");
  render(<RoomDirectory />);

  fireEvent.click(
    await screen.findByRole("button", { name: "Show rooms near me" }),
  );

  await screen.findByRole("region", { name: "Near you" });
  expect(geo.getCurrentPosition).toHaveBeenCalledTimes(2);
  expect(geo.getCurrentPosition.mock.calls[1][2]?.enableHighAccuracy).toBe(
    false,
  );
});

test("a failed location keeps A-Z order and offers Try again", async () => {
  let calls = 0;
  stubGeolocation((success, fail) => {
    calls += 1;
    if (calls <= 2) fail(failure(3));
    else success(fix());
  }, "prompt");
  render(<RoomDirectory />);

  fireEvent.click(
    await screen.findByRole("button", { name: "Show rooms near me" }),
  );

  expect(await screen.findByText(/couldn’t find your location/i)).toBeDefined();
  expect(roomNames()).toEqual(alphabetical);

  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await screen.findByRole("region", { name: "Near you" });
});

test("an approximate fix sorts by distance but hides Near you", async () => {
  stubGeolocation((success) => success(fix(2500)), "prompt");
  render(<RoomDirectory />);

  fireEvent.click(
    await screen.findByRole("button", { name: "Show rooms near me" }),
  );

  expect(await screen.findByText(/turn on precise location/i)).toBeDefined();
  expect(screen.queryByRole("region", { name: "Near you" })).toBeNull();
  expect(roomNames()[0]).toBe("Library West");
});

test("permission already granted locates on load without a click", async () => {
  const geo = stubGeolocation((success) => success(fix()), "granted");
  render(<RoomDirectory />);

  await screen.findByRole("region", { name: "Near you" });
  expect(geo.getCurrentPosition).toHaveBeenCalledTimes(1);
});

test("a browser without geolocation keeps A-Z order", async () => {
  vi.stubGlobal("navigator", { ...navigator, geolocation: undefined });
  render(<RoomDirectory />);

  fireEvent.click(
    await screen.findByRole("button", { name: "Show rooms near me" }),
  );

  await waitFor(() =>
    expect(screen.getByText(/couldn’t find your location/i)).toBeDefined(),
  );
  expect(roomNames()).toEqual(alphabetical);
});

test("a successful fix remembers only the opt-in, never the position", async () => {
  stubGeolocation((success) => success(fix()), "prompt", WEBKIT);
  render(<RoomDirectory />);

  fireEvent.click(
    await screen.findByRole("button", { name: "Show rooms near me" }),
  );
  await screen.findByRole("region", { name: "Near you" });

  expect(window.localStorage.getItem(NEARBY_OPT_IN_KEY)).toBe("1");
  const stored = JSON.stringify({ ...window.localStorage });
  expect(stored).not.toMatch(/29\.65|82\.34/);
});

test("WebKit: a remembered opt-in locates on load though the query says prompt", async () => {
  window.localStorage.setItem(NEARBY_OPT_IN_KEY, "1");
  const geo = stubGeolocation((success) => success(fix()), "prompt", WEBKIT);
  render(<RoomDirectory />);

  await screen.findByRole("region", { name: "Near you" });
  expect(geo.getCurrentPosition).toHaveBeenCalledTimes(1);
});

test("a remembered opt-in also works when the browser can't query permissions", async () => {
  window.localStorage.setItem(NEARBY_OPT_IN_KEY, "1");
  stubGeolocation((success) => success(fix()), undefined, WEBKIT);
  render(<RoomDirectory />);

  await screen.findByRole("region", { name: "Near you" });
});

test("a denial clears the opt-in so later visits don't ask on load", async () => {
  window.localStorage.setItem(NEARBY_OPT_IN_KEY, "1");
  stubGeolocation((_, fail) => fail(failure(1)), "prompt", WEBKIT);
  render(<RoomDirectory />);

  expect(await screen.findByText(/location is off/i)).toBeDefined();
  expect(window.localStorage.getItem(NEARBY_OPT_IN_KEY)).toBeNull();
});

test("permission denied in the browser clears the opt-in without locating", async () => {
  window.localStorage.setItem(NEARBY_OPT_IN_KEY, "1");
  const geo = stubGeolocation((success) => success(fix()), "denied", WEBKIT);
  render(<RoomDirectory />);

  await screen.findByRole("button", { name: "Show rooms near me" });
  await waitFor(() =>
    expect(window.localStorage.getItem(NEARBY_OPT_IN_KEY)).toBeNull(),
  );
  expect(geo.getCurrentPosition).not.toHaveBeenCalled();
  expect(roomNames()).toEqual(alphabetical);
});

test("other browsers ignore a stored opt-in, so nothing prompts on load", async () => {
  window.localStorage.setItem(NEARBY_OPT_IN_KEY, "1");
  const geo = stubGeolocation((success) => success(fix()), "prompt");
  render(<RoomDirectory />);

  await screen.findByRole("button", { name: "Show rooms near me" });
  // Let the permission query settle before checking that nothing was requested.
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(geo.getCurrentPosition).not.toHaveBeenCalled();
  expect(roomNames()).toEqual(alphabetical);
});

test("other browsers never store the opt-in", async () => {
  stubGeolocation((success) => success(fix()), "prompt");
  render(<RoomDirectory />);

  fireEvent.click(
    await screen.findByRole("button", { name: "Show rooms near me" }),
  );
  await screen.findByRole("region", { name: "Near you" });
  expect(window.localStorage.getItem(NEARBY_OPT_IN_KEY)).toBeNull();
});
