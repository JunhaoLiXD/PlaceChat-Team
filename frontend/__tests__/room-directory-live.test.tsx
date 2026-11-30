import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { RoomSummary } from "@/lib/placechat-types";

const live = vi.hoisted(() => ({ changed: (() => {}) as () => void }));
const api = vi.hoisted(() => ({ listRooms: vi.fn() }));

vi.mock("@/lib/use-room-counts-channel", () => ({
  useRoomCountsChannel: (
    _enabled: boolean,
    _onCount: unknown,
    onRoomsChanged?: () => void,
  ) => {
    live.changed = onRoomsChanged ?? (() => {});
  },
}));
vi.mock("@/lib/placechat-api", () => api);

const { RoomDirectory } = await import("@/components/room-directory");

function room(id: string, name: string): RoomSummary {
  return {
    id,
    name,
    description: "",
    category: "library",
    latitude: 29.65,
    longitude: -82.34,
    participant_count: 0,
  };
}
const hub = room("1", "The Hub");
const west = room("2", "Library West");

function names() {
  return screen
    .getAllByRole("link")
    .map((link) => link.getAttribute("aria-label")?.split(",")[0]);
}

beforeEach(() => {
  api.listRooms.mockReset();
  api.listRooms.mockResolvedValueOnce([hub, west]);
});
afterEach(cleanup);

test("an archived room leaves the open list without a reload", async () => {
  render(<RoomDirectory />);
  await screen.findByText("The Hub");

  api.listRooms.mockResolvedValueOnce([west]);
  act(() => live.changed());

  await waitFor(() => expect(names()).toEqual(["Join Library West"]));
});

test("a failed refresh keeps the current list without an error", async () => {
  render(<RoomDirectory />);
  await screen.findByText("The Hub");

  api.listRooms.mockRejectedValueOnce(new Error("offline"));
  await act(async () => live.changed());

  expect(names()).toEqual(["Join Library West", "Join The Hub"]);
  expect(screen.queryByRole("alert")).toBeNull();
});

test("an older refresh cannot overwrite a newer one", async () => {
  render(<RoomDirectory />);
  await screen.findByText("The Hub");

  let finishFirst: (rooms: RoomSummary[]) => void = () => {};
  api.listRooms.mockReturnValueOnce(
    new Promise<RoomSummary[]>((resolve) => {
      finishFirst = resolve;
    }),
  );
  api.listRooms.mockResolvedValueOnce([west]);
  act(() => live.changed());
  act(() => live.changed());
  await waitFor(() => expect(names()).toEqual(["Join Library West"]));

  await act(async () => finishFirst([hub, west]));
  expect(names()).toEqual(["Join Library West"]);
});
