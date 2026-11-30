import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";

import { useRoomCountsChannel } from "@/lib/use-room-counts-channel";

type BroadcastHandler = (event: { payload: unknown }) => void;

const fake = vi.hoisted(() => {
  const record = {
    topic: "",
    options: undefined as unknown,
    broadcasts: {} as Record<string, BroadcastHandler>,
  };
  const client = {
    realtime: { setAuth: vi.fn() },
    channel: vi.fn(),
    removeChannel: vi.fn(),
  };
  return { record, client, ensureSession: vi.fn() };
});

vi.mock("@/lib/supabase", () => ({
  getSupabaseBrowserClient: () => fake.client,
}));

vi.mock("@/lib/session", () => ({
  ensureSession: fake.ensureSession,
}));

beforeEach(() => {
  vi.resetAllMocks();
  fake.record.topic = "";
  fake.record.options = undefined;
  fake.record.broadcasts = {};
  fake.ensureSession.mockResolvedValue({});
  fake.client.realtime.setAuth.mockResolvedValue(undefined);
  fake.client.removeChannel.mockResolvedValue("ok");
  fake.client.channel.mockImplementation((topic: string, options: unknown) => {
    fake.record.topic = topic;
    fake.record.options = options;
    const channel = {
      on: (
        _type: string,
        filter: { event: string },
        handler: BroadcastHandler,
      ) => {
        fake.record.broadcasts[filter.event] = handler;
        return channel;
      },
      subscribe: () => channel,
    };
    return channel;
  });
});

test("subscribes to private room-count broadcasts and validates payloads", async () => {
  const onCount = vi.fn();
  const hook = renderHook(() => useRoomCountsChannel(true, onCount));

  await waitFor(() => expect(fake.client.channel).toHaveBeenCalledOnce());
  expect(fake.record.topic).toBe("rooms");
  expect(fake.record.options).toEqual({ config: { private: true } });

  act(() =>
    fake.record.broadcasts["room.count"]?.({
      payload: { room_id: "room-1", count: 4 },
    }),
  );
  act(() =>
    fake.record.broadcasts["room.count"]?.({
      payload: { room_id: "room-1", count: -2 },
    }),
  );
  act(() => fake.record.broadcasts["room.count"]?.({ payload: { count: 2 } }));

  expect(onCount).toHaveBeenCalledExactlyOnceWith({
    room_id: "room-1",
    count: 4,
  });

  hook.unmount();
  expect(fake.client.removeChannel).toHaveBeenCalledOnce();
});

test("does not create a session in mock mode", async () => {
  renderHook(() => useRoomCountsChannel(false, vi.fn()));

  await Promise.resolve();
  expect(fake.ensureSession).not.toHaveBeenCalled();
  expect(fake.client.channel).not.toHaveBeenCalled();
});

test("reports room changes until the list closes", async () => {
  const onRoomsChanged = vi.fn();
  const hook = renderHook(() =>
    useRoomCountsChannel(true, vi.fn(), onRoomsChanged),
  );
  await waitFor(() => expect(fake.client.channel).toHaveBeenCalledOnce());
  const changed = fake.record.broadcasts["room.changed"];

  act(() => changed?.({ payload: { room_id: "room-1" } }));
  expect(onRoomsChanged).toHaveBeenCalledOnce();

  hook.unmount();
  act(() => changed?.({ payload: { room_id: "room-1" } }));
  expect(onRoomsChanged).toHaveBeenCalledOnce();
});
