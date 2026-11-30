import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Activity, StrictMode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { ChatMessage, RoomSummary } from "@/lib/placechat-types";
import type { RoomChannelStatus } from "@/lib/use-room-channel";

// Configure a real backend before any module reads the public config.
vi.hoisted(() => {
  process.env.NEXT_PUBLIC_API_BASE_URL = "https://api.example.test";
  process.env.NEXT_PUBLIC_USE_MOCKS = "false";
});

const channel = vi.hoisted(() => ({
  status: "connecting" as RoomChannelStatus,
  roomId: undefined as string | null | undefined,
  onMessage: (() => {}) as (message: ChatMessage) => void,
  onMessageRemoved: (() => {}) as (messageId: string) => void,
  onStatus: (() => {}) as (status: RoomChannelStatus) => void,
  onParticipantCount: (() => {}) as (count: number) => void,
  onArchived: (() => {}) as () => void,
}));

const router = vi.hoisted(() => ({ push: vi.fn() }));
const auth = vi.hoisted(() => ({
  getSession: vi.fn(),
  signInAnonymously: vi.fn(),
  signOut: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => router }));

vi.mock("@/lib/supabase", () => ({
  getSupabaseBrowserClient: () => ({ auth }),
}));

vi.mock("@/lib/use-room-channel", () => ({
  useRoomChannel: (
    roomId: string | null,
    onMessage: (message: ChatMessage) => void,
    onMessageRemoved?: (messageId: string) => void,
    onStatus?: (status: RoomChannelStatus) => void,
    onParticipantCount?: (count: number) => void,
    onArchived?: () => void,
  ) => {
    channel.roomId = roomId;
    channel.onMessage = onMessage;
    channel.onMessageRemoved = onMessageRemoved ?? (() => {});
    channel.onStatus = onStatus ?? (() => {});
    channel.onParticipantCount = onParticipantCount ?? (() => {});
    channel.onArchived = onArchived ?? (() => {});
    return channel.status;
  },
}));

const { ChatRoom } = await import("@/components/chat-room");
const { RoomScreen } = await import("@/components/room-screen");

const room: RoomSummary = {
  id: "8f0c2b1e-0000-4000-8000-000000000001",
  name: "Library West",
  description: "Quiet floors.",
  category: "library",
  latitude: 29.65,
  longitude: -82.34,
  participant_count: 0,
};

function message(id: string, body: string, nickname = "Calm Fox") {
  return {
    id,
    room_id: room.id,
    nickname,
    body,
    created_at: "2026-10-21T16:00:00Z",
  } satisfies ChatMessage;
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const fetchMock = vi.fn<typeof fetch>();
const pendingResponses = new Set<(response: Response) => void>();

beforeEach(() => {
  channel.status = "connecting";
  router.push.mockReset();
  auth.getSession.mockResolvedValue({
    data: {
      session: {
        access_token: "test-access-token",
        user: { id: "persisted-session-id" },
      },
    },
    error: null,
  });
  auth.signInAnonymously.mockReset();
  auth.signOut.mockReset();
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.endsWith("/api/v1/rooms")) return json([room]);
    if (url.endsWith("/join")) {
      return json({
        room: { id: room.id, name: room.name, description: "" },
        nickname: "Quiet Otter",
      });
    }
    if (url.endsWith("/messages") && (!init?.method || init.method === "GET")) {
      return json([]);
    }
    if (url.endsWith("/messages") && init?.method === "POST") {
      const { body } = JSON.parse(String(init.body)) as { body: string };
      return json(message("sent-1", body, "Quiet Otter"), 201);
    }
    return json({ status: "ok" });
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(async () => {
  cleanup();
  // Release deferred requests even after a failed assertion, so queued room
  // operations cannot leak into the next test.
  await act(async () => {
    for (const resolve of pendingResponses) resolve(json({}, 503));
  });
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function requestTo(path: string) {
  const call = fetchMock.mock.calls.find(([input]) =>
    String(input).endsWith(path),
  );
  expect(call).toBeDefined();
  return call![1]!;
}

function requestsTo(path: string) {
  return fetchMock.mock.calls.filter(([input]) => String(input).endsWith(path));
}

function deferResponse() {
  let finish!: (value: Response) => void;
  const promise = new Promise<Response>((done) => {
    finish = done;
  });
  const resolve = (value: Response) => {
    pendingResponses.delete(resolve);
    finish(value);
  };
  pendingResponses.add(resolve);
  return { promise, resolve };
}

const BLOCK_START = Date.parse("2026-11-27T12:00:00Z");
const BLOCK_END = new Date(BLOCK_START + 60_000).toISOString();
const BLOCK_MESSAGE = "Your session is temporarily blocked.";
const BLOCK_DRAFT = "  Keep this draft  ";

async function blockedComposer(
  until: unknown = BLOCK_END,
  response?: Promise<Response>,
  status = 403,
  code = "BLOCKED",
) {
  vi.useFakeTimers();
  vi.setSystemTime(BLOCK_START);
  const page = (mode: "visible" | "hidden", currentRoom = room) => (
    <Activity mode={mode}>
      <ChatRoom room={currentRoom} />
    </Activity>
  );
  const view = render(page("visible"));
  await act(async () => {});
  const normalFetch = fetchMock.getMockImplementation()!;
  fetchMock.mockImplementation((input, init) =>
    String(input).endsWith("/messages") && init?.method === "POST"
      ? (response ??
        Promise.resolve(
          json({ error: { code, message: BLOCK_MESSAGE, until } }, status),
        ))
      : normalFetch(input, init),
  );
  const input = screen.getByLabelText("Message Library West");
  fireEvent.change(input, { target: { value: BLOCK_DRAFT } });
  await act(async () => {
    fireEvent.keyDown(input, { key: "Enter" });
  });
  return {
    view,
    page,
    input,
    allowSending: () => fetchMock.mockImplementation(normalFetch),
  };
}

function messagePosts() {
  return requestsTo("/messages").filter(([, init]) => init?.method === "POST");
}

test("a block keeps the draft and prevents sending until the exact expiry", async () => {
  const { input, allowSending } = await blockedComposer();
  const notice = screen.getByRole("alert");
  expect(notice.textContent).toContain(BLOCK_MESSAGE);
  expect(notice.textContent).toContain("You can send again at");
  expect(notice.querySelector("time")).toHaveProperty("dateTime", BLOCK_END);
  expect(notice.querySelector("time")?.textContent).toBeTruthy();
  expect(input).toHaveProperty("value", BLOCK_DRAFT);
  expect(input).toHaveProperty("disabled", false);
  const send = screen.getByRole("button", { name: "Send" });
  expect(send).toHaveProperty("disabled", true);

  fireEvent.click(send);
  fireEvent.keyDown(input, { key: "Enter" });
  fireEvent.submit(input.closest("form")!);
  fireEvent.change(input, { target: { value: "An edited draft" } });
  expect(screen.getByRole("alert").textContent).toContain(BLOCK_MESSAGE);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(59_999);
  });
  expect(send).toHaveProperty("disabled", true);
  expect(messagePosts()).toHaveLength(1);

  allowSending();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1);
  });
  expect(screen.queryByRole("alert")).toBeNull();
  expect(send).toHaveProperty("disabled", false);
  expect(input).toHaveProperty("value", "An edited draft");
  expect(messagePosts()).toHaveLength(1);
  await act(async () => {
    fireEvent.keyDown(input, { key: "Enter" });
  });
  expect(messagePosts()).toHaveLength(2);
  expect(screen.getByText("An edited draft", { selector: "p" })).toBeDefined();
  expect(input).toHaveProperty("value", "");
});

test.each([
  undefined,
  null,
  "",
  "not-a-date",
  "2026-11-26T12:00:00Z",
  "2026-11-27T12:00:00Z",
  42,
])(
  "a BLOCKED response without a future expiry keeps sending available (%s)",
  async (until) => {
    // An explicit missing field must not use the fixture's default expiry.
    const response = Promise.resolve(
      json({ error: { code: "BLOCKED", message: BLOCK_MESSAGE, until } }, 403),
    );
    const { input, allowSending } = await blockedComposer(until, response);
    expect(screen.getByRole("alert").textContent).toBe(BLOCK_MESSAGE);
    expect(screen.getByRole("alert").querySelector("time")).toBeNull();
    expect(screen.getByRole("button", { name: "Send" })).toHaveProperty(
      "disabled",
      false,
    );
    expect(input).toHaveProperty("value", BLOCK_DRAFT);
    allowSending();
    await act(async () => {
      fireEvent.keyDown(input, { key: "Enter" });
    });
    expect(input).toHaveProperty("value", "");
  },
);

test.each([
  [422, "BLOCKED"],
  [403, "FORBIDDEN"],
] as const)(
  "other errors with an expiry do not disable sending (%i %s)",
  async (status, code) => {
    await blockedComposer(BLOCK_END, undefined, status, code);
    expect(screen.getByRole("alert").textContent).toBe(BLOCK_MESSAGE);
    expect(screen.getByRole("button", { name: "Send" })).toHaveProperty(
      "disabled",
      false,
    );
  },
);

test("visibility recovery checks the current clock when background timers have not fired", async () => {
  const { input } = await blockedComposer();
  const visibility = vi.spyOn(document, "visibilityState", "get");
  vi.setSystemTime(BLOCK_START + 60_001);
  visibility.mockReturnValue("hidden");
  fireEvent(document, new Event("visibilitychange"));
  expect(screen.getByRole("button", { name: "Send" })).toHaveProperty(
    "disabled",
    true,
  );
  visibility.mockReturnValue("visible");
  fireEvent(document, new Event("visibilitychange"));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByRole("button", { name: "Send" })).toHaveProperty(
    "disabled",
    false,
  );
  expect(input).toHaveProperty("value", BLOCK_DRAFT);
});

test.each([30_000, 60_000])(
  "an Activity return reschedules expiry using the current time (%i ms)",
  async (elapsed) => {
    const { view, page, input } = await blockedComposer();
    view.rerender(page("hidden"));
    expect(vi.getTimerCount()).toBe(0);
    vi.setSystemTime(BLOCK_START + elapsed);
    await act(async () => {
      view.rerender(page("visible"));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(input).toHaveProperty("value", BLOCK_DRAFT);
    expect(screen.getByRole("button", { name: "Send" })).toHaveProperty(
      "disabled",
      elapsed < 60_000,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000 - elapsed);
    });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "Send" })).toHaveProperty(
      "disabled",
      false,
    );
  },
);

test.each(["Activity", "room change"])(
  "a late BLOCKED response cannot disable a new visit (%s)",
  async (navigation) => {
    const pending = deferResponse();
    const { view, page, allowSending } = await blockedComposer(
      BLOCK_END,
      pending.promise,
    );
    allowSending();
    const currentRoom =
      navigation === "room change"
        ? { ...room, id: "another-room", name: "Marston" }
        : room;
    if (navigation === "Activity") view.rerender(page("hidden"));
    await act(async () => {
      view.rerender(page("visible", currentRoom));
    });
    await act(async () => {
      pending.resolve(
        json(
          {
            error: {
              code: "BLOCKED",
              message: BLOCK_MESSAGE,
              until: BLOCK_END,
            },
          },
          403,
        ),
      );
    });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "Send" })).toHaveProperty(
      "disabled",
      false,
    );
    expect(screen.getByLabelText(`Message ${currentRoom.name}`)).toHaveProperty(
      "value",
      BLOCK_DRAFT,
    );
  },
);

async function rejoinActivityWithDraft() {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const page = (mode: "visible" | "hidden") => (
    <Activity mode={mode}>
      <ChatRoom room={room} />
    </Activity>
  );
  const { rerender } = render(page("visible"));
  await screen.findByText(/you are/i);
  const input = screen.getByLabelText("Message Library West");
  fireEvent.change(input, { target: { value: "saved draft" } });
  expect(screen.getByRole("button", { name: "Send" })).toHaveProperty(
    "disabled",
    false,
  );
  rerender(page("hidden"));
  await act(() => vi.advanceTimersByTimeAsync(61_000));
  expect(requestsTo("/heartbeat")).toHaveLength(0);

  const rejoin = deferResponse();
  fetchMock.mockReturnValueOnce(rejoin.promise);
  await act(async () => {
    rerender(page("visible"));
  });
  return { input, rejoin };
}

test("removal wins over pending history and delayed live echoes", async () => {
  const history = deferResponse();
  const normalFetch = fetchMock.getMockImplementation()!;
  fetchMock.mockImplementation((url, init) =>
    String(url).endsWith("/messages") && !init?.method
      ? history.promise
      : normalFetch(url, init),
  );
  render(<ChatRoom room={room} />);
  await screen.findByText(/you are/i);
  await act(async () => {
    channel.onMessage(message("removed", "Hidden by an admin"));
    channel.onMessage(message("visible", "Still visible"));
  });
  expect(screen.getByText("Hidden by an admin")).toBeDefined();
  await act(async () => channel.onMessageRemoved("removed"));
  expect(screen.queryByText("Hidden by an admin")).toBeNull();
  await act(async () => {
    history.resolve(json([message("removed", "Hidden by an admin")]));
    channel.onMessage(message("removed", "Hidden by an admin"));
  });
  expect(screen.queryByText("Hidden by an admin")).toBeNull();
  expect(screen.getByText("Still visible")).toBeDefined();
});

test("removal wins over a delayed send acknowledgement", async () => {
  render(<ChatRoom room={room} />);
  await screen.findByText(/you are/i);
  const post = deferResponse();
  fetchMock.mockReturnValueOnce(post.promise);
  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: "Removed send" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await act(async () => {
    channel.onMessage(message("sent-1", "Removed send"));
  });
  await act(async () => channel.onMessageRemoved("sent-1"));
  await act(async () =>
    post.resolve(json(message("sent-1", "Removed send"), 201)),
  );
  expect(screen.queryByText("Removed send", { selector: "p" })).toBeNull();
});

test.each([201, 503])(
  "a late send response (HTTP %i) cannot change a returning visit",
  async (status) => {
    const page = (mode: "visible" | "hidden") => (
      <Activity mode={mode}>
        <ChatRoom room={room} />
      </Activity>
    );
    const view = render(page("visible"));
    await screen.findByText(/you are/i);
    const post = deferResponse();
    fetchMock.mockReturnValueOnce(post.promise);
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "Old draft" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await act(async () => {});
    view.rerender(page("hidden"));
    view.rerender(page("visible"));
    await screen.findByText(/you are/i);
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "New draft" },
    });
    await act(async () =>
      post.resolve(json(message("old-send", "Old draft"), status)),
    );
    expect(screen.getByRole("textbox")).toHaveProperty("value", "New draft");
    expect(screen.queryByText("Old draft", { selector: "p" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(auth.signOut).not.toHaveBeenCalled();
  },
);

test("joins with the session token and starts without demo messages", async () => {
  render(<ChatRoom room={room} />);

  expect((await screen.findByText(/you are/i)).textContent).toContain(
    "Quiet Otter",
  );
  const join = requestTo(`/api/v1/rooms/${room.id}/join`);
  expect(join.method).toBe("POST");
  expect(new Headers(join.headers).get("Authorization")).toBe(
    "Bearer test-access-token",
  );
  expect(screen.queryByText("Bright Heron")).toBeNull();
  expect(channel.roomId).toBe(room.id);
});

test("sends through the API and shows the message once, even after its broadcast", async () => {
  render(<ChatRoom room={room} />);
  await screen.findByText(/you are/i);

  const input = screen.getByLabelText("Message Library West");
  fireEvent.change(input, { target: { value: "  hello there  " } });
  fireEvent.keyDown(input, { key: "Enter", code: "Enter" });

  const sent = await screen.findByText("hello there", { selector: "p" });
  expect(sent.closest("article")?.dataset.ownMessage).toBe("true");
  const post = fetchMock.mock.calls.find(
    ([input, init]) =>
      String(input).endsWith(`/api/v1/rooms/${room.id}/messages`) &&
      init?.method === "POST",
  )![1]!;
  expect(JSON.parse(String(post.body))).toEqual({ body: "hello there" });
  expect(new Headers(post.headers).get("Authorization")).toBe(
    "Bearer test-access-token",
  );

  act(() => channel.onMessage(message("sent-1", "hello there", "Quiet Otter")));
  expect(screen.getAllByText("hello there", { selector: "p" })).toHaveLength(1);
});

test("shows messages from other people as they arrive", async () => {
  render(<ChatRoom room={room} />);
  await screen.findByText(/you are/i);

  act(() => channel.onMessage(message("other-1", "anyone at the desk?")));

  const incoming = await screen.findByText("anyone at the desk?", {
    selector: "p",
  });
  expect(incoming.closest("article")?.dataset.ownMessage).toBe("false");
});

test("updates the room header from live presence events", async () => {
  render(<ChatRoom room={room} />);
  await screen.findByText(/you are/i);
  expect(screen.getByText("0 people here")).toBeDefined();

  act(() => channel.onParticipantCount(1));
  expect(screen.getByText("1 person here")).toBeDefined();

  act(() => channel.onParticipantCount(8));
  expect(screen.getByText("8 people here")).toBeDefined();
});

test("the status badge follows the realtime channel", async () => {
  const { rerender } = render(<ChatRoom room={room} />);
  expect(screen.getByRole("status").textContent).toBe("Connecting…");

  channel.status = "subscribed";
  rerender(<ChatRoom room={room} />);
  expect(screen.getByRole("status").textContent).toBe("Connected");

  channel.status = "error";
  rerender(<ChatRoom room={room} />);
  expect(screen.getByRole("status").textContent).toBe("Reconnecting…");
});

test("refreshes the participant count when the room channel connects", async () => {
  render(<ChatRoom room={room} />);
  await screen.findByText(/you are/i);
  fetchMock.mockResolvedValueOnce(json([{ ...room, participant_count: 1 }]));

  await act(async () => channel.onStatus("subscribed"));

  expect(await screen.findByText("1 person here")).toBeDefined();
  expect(requestsTo("/api/v1/rooms")).toHaveLength(1);
  expect(requestsTo("/join")).toHaveLength(1);
});

test("tells the participant when the connection is lost and restored", async () => {
  channel.status = "subscribed";
  const { rerender } = render(<ChatRoom room={room} />);
  expect(screen.queryByTestId("connection-banner")).toBeNull();
  await screen.findByText(/you are/i);

  channel.status = "error";
  rerender(<ChatRoom room={room} />);
  expect(screen.getByTestId("connection-banner").textContent).toBe(
    "Connection lost, reconnecting…",
  );

  channel.status = "subscribed";
  rerender(<ChatRoom room={room} />);
  expect(screen.getByTestId("connection-banner").textContent).toBe(
    "Reconnected",
  );
  expect(requestsTo("/join")).toHaveLength(1);
  expect(requestsTo("/leave")).toHaveLength(0);
  expect(auth.signOut).not.toHaveBeenCalled();
});

test("shows the API's message when sending is rejected", async () => {
  render(<ChatRoom room={room} />);
  await screen.findByText(/you are/i);
  fetchMock.mockResolvedValueOnce(
    json(
      {
        error: {
          code: "RATE_LIMITED",
          message: "You are sending messages too fast. Try again in 7 seconds.",
          retry_after: 7,
        },
      },
      429,
    ),
  );

  const input = screen.getByLabelText("Message Library West");
  fireEvent.change(input, { target: { value: "spam" } });
  fireEvent.keyDown(input, { key: "Enter", code: "Enter" });

  expect((await screen.findByRole("alert")).textContent).toMatch(/too fast/i);
  await waitFor(() => expect(input).toHaveProperty("value", "spam"));
});

test.each([
  [409, "ALREADY_REPORTED", "You already reported this message."],
  [403, "CANNOT_REPORT_OWN", "You cannot report your own message."],
])(
  "shows the API message when reporting returns %i",
  async (status, code, apiMessage) => {
    render(<ChatRoom room={room} />);
    await screen.findByText(/you are/i);
    act(() => channel.onMessage(message("other-1", "unsafe message")));

    fetchMock.mockResolvedValueOnce(
      json({ error: { code, message: apiMessage } }, status),
    );
    const messageText = await screen.findByText("unsafe message");
    const bubble = within(messageText.closest("article")!);
    fireEvent.click(bubble.getByRole("button", { name: "Report" }));
    fireEvent.change(bubble.getByLabelText(/reason/i), {
      target: { value: "spam" },
    });
    fireEvent.click(bubble.getByRole("button", { name: "Submit report" }));

    expect((await bubble.findByRole("alert")).textContent).toBe(apiMessage);
    const post = requestTo(`/api/v1/messages/other-1/reports`);
    expect(post.method).toBe("POST");
    expect(JSON.parse(String(post.body))).toEqual({ reason: "spam" });
    expect(new Headers(post.headers).get("Authorization")).toBe(
      "Bearer test-access-token",
    );
  },
);

test("shows the API's message when the room cannot be joined", async () => {
  fetchMock.mockResolvedValueOnce(
    json(
      {
        error: {
          code: "ROOM_NOT_FOUND",
          message: "This room does not exist or has been closed.",
        },
      },
      404,
    ),
  );

  render(<ChatRoom room={room} />);

  expect(await screen.findByText(/has been closed/i)).toBeDefined();
});

test.each([
  ["the Leave button", () => screen.getByRole("button", { name: "Leave" })],
  ["the back link", () => screen.getByRole("link", { name: /all rooms/i })],
])(
  "%s leaves the room with the token, then returns to the list",
  async (_name, control) => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    render(<ChatRoom room={room} />);
    await screen.findByText(/you are/i);

    await act(async () => {
      fireEvent.click(control());
    });

    expect(router.push).toHaveBeenCalledWith("/");
    const leave = requestTo(`/api/v1/rooms/${room.id}/leave`);
    expect(leave.method).toBe("POST");
    expect(new Headers(leave.headers).get("Authorization")).toBe(
      "Bearer test-access-token",
    );
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(requestsTo("/heartbeat")).toHaveLength(0);
    expect(auth.signOut).not.toHaveBeenCalled();
  },
);

test("returns to the list even if leaving fails", async () => {
  render(<ChatRoom room={room} />);
  await screen.findByText(/you are/i);
  fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));

  fireEvent.click(screen.getByRole("button", { name: "Leave" }));

  await waitFor(() => expect(router.push).toHaveBeenCalledWith("/"));
});

test("count updates do not rejoin or reload history", async () => {
  const { rerender } = render(<ChatRoom room={room} />);
  await screen.findByText(/you are/i);
  await act(async () => {
    rerender(<ChatRoom room={{ ...room, participant_count: 2 }} />);
  });

  expect(screen.getByText("2 people here")).toBeDefined();
  expect(requestsTo("/join")).toHaveLength(1);
  expect(requestsTo("/messages")).toHaveLength(1);
  expect(requestsTo("/leave")).toHaveLength(0);
});

test("refresh and tab reopening rejoin the URL with persisted auth and clean up heartbeats", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const first = render(<RoomScreen roomId={room.id} />);
  expect((await screen.findByText(/you are/i)).textContent).toContain(
    "Quiet Otter",
  );
  await act(() => vi.advanceTimersByTimeAsync(15_000));
  expect(requestsTo("/heartbeat")).toHaveLength(1);

  window.dispatchEvent(new Event("beforeunload"));
  window.dispatchEvent(new Event("pagehide"));
  first.unmount();
  await act(() => vi.advanceTimersByTimeAsync(30_000));
  expect(requestsTo("/heartbeat")).toHaveLength(1);
  expect(requestsTo("/leave")).toHaveLength(0);

  render(<RoomScreen roomId={room.id} />);
  expect((await screen.findByText(/you are/i)).textContent).toContain(
    "Quiet Otter",
  );
  await act(() => vi.advanceTimersByTimeAsync(15_000));
  expect(requestsTo("/heartbeat")).toHaveLength(2);
  expect(requestsTo(`/rooms/${room.id}/join`)).toHaveLength(2);
  for (const [, init] of requestsTo("/join")) {
    expect(new Headers(init?.headers).get("Authorization")).toBe(
      "Bearer test-access-token",
    );
  }
  expect(auth.getSession).toHaveBeenCalled();
  expect(auth.signInAnonymously).not.toHaveBeenCalled();
  expect(auth.signOut).not.toHaveBeenCalled();
  expect(requestsTo("/leave")).toHaveLength(0);
});

test("StrictMode cleanup leaves only one heartbeat and never sends Leave", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const page = render(
    <StrictMode>
      <ChatRoom room={room} />
    </StrictMode>,
  );
  await screen.findByText(/you are/i);
  await act(() => vi.advanceTimersByTimeAsync(15_000));
  expect(requestsTo("/heartbeat")).toHaveLength(1);
  expect(requestsTo("/messages")).toHaveLength(1);
  page.unmount();
  await act(() => vi.advanceTimersByTimeAsync(30_000));
  expect(requestsTo("/heartbeat")).toHaveLength(1);
  expect(requestsTo("/leave")).toHaveLength(0);
});

test("ignores a late join from a closed page without loading its history", async () => {
  const oldJoin = deferResponse();
  fetchMock.mockReturnValueOnce(oldJoin.promise);
  const first = render(<ChatRoom room={room} />);
  await waitFor(() => expect(requestsTo("/join")).toHaveLength(1));
  first.unmount();
  fetchMock.mockResolvedValueOnce(json({ room, nickname: "Calm Fox" }));
  render(<ChatRoom room={room} />);
  await act(async () => {
    oldJoin.resolve(json({ room, nickname: "Quiet Otter" }));
  });
  await screen.findByText("Calm Fox");
  expect(screen.queryByText("Quiet Otter")).toBeNull();
  expect(requestsTo("/messages")).toHaveLength(1);
  expect(requestsTo("/leave")).toHaveLength(0);
});

test("a kept-alive room waits for its rejoin before restarting one heartbeat", async () => {
  const { input, rejoin } = await rejoinActivityWithDraft();
  expect(requestsTo("/join")).toHaveLength(2);
  expect(input).toHaveProperty("value", "saved draft");
  expect(screen.getByRole("button", { name: "Send" })).toHaveProperty(
    "disabled",
    true,
  );
  await act(async () => {
    fireEvent.keyDown(input, { key: "Enter", code: "Enter" });
    fireEvent.submit(input.closest("form")!);
  });
  expect(
    requestsTo("/messages").filter(([, init]) => init?.method === "POST"),
  ).toHaveLength(0);
  await act(() => vi.advanceTimersByTimeAsync(15_000));
  expect(requestsTo("/heartbeat")).toHaveLength(0);
  await act(async () => {
    rejoin.resolve(json({ room, nickname: "Calm Fox" }));
  });
  expect(screen.getByText("Calm Fox")).toBeDefined();
  expect(screen.getByRole("button", { name: "Send" })).toHaveProperty(
    "disabled",
    false,
  );
  await act(async () => {
    fireEvent.submit(input.closest("form")!);
  });
  expect(
    requestsTo("/messages").filter(([, init]) => init?.method === "POST"),
  ).toHaveLength(1);
  await act(() => vi.advanceTimersByTimeAsync(15_000));
  expect(requestsTo("/heartbeat")).toHaveLength(1);
  expect(requestsTo("/leave")).toHaveLength(0);
});

test("a failed Activity rejoin shows its error and keeps the preserved draft unsendable", async () => {
  const { input, rejoin } = await rejoinActivityWithDraft();
  await act(async () => {
    rejoin.resolve(
      json({ error: { message: "This visit could not join." } }, 503),
    );
  });

  expect(screen.getByRole("alert").textContent).toBe(
    "This visit could not join.",
  );
  expect(screen.queryByText("Quiet Otter")).toBeNull();
  expect(screen.getByRole("button", { name: "Send" })).toHaveProperty(
    "disabled",
    true,
  );
  await act(async () => {
    fireEvent.keyDown(input, { key: "Enter", code: "Enter" });
    fireEvent.submit(input.closest("form")!);
  });
  expect(
    requestsTo("/messages").filter(([, init]) => init?.method === "POST"),
  ).toHaveLength(0);
  await act(() => vi.advanceTimersByTimeAsync(30_000));
  expect(requestsTo("/heartbeat")).toHaveLength(0);
  expect(requestsTo("/leave")).toHaveLength(0);
});

test.each([
  ["Leave", () => screen.getByRole("button", { name: "Leave" })],
  ["All rooms/Back", () => screen.getByRole("link", { name: /all rooms/i })],
])(
  "%s navigates immediately during a pending join and ignores its late result",
  async (_name, control) => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const pending = deferResponse();
    fetchMock.mockReturnValueOnce(pending.promise);
    await act(async () => {
      render(<ChatRoom room={room} />);
    });
    expect(requestsTo("/join")).toHaveLength(1);
    fireEvent.click(control());
    expect(router.push).toHaveBeenCalledExactlyOnceWith("/");
    expect(channel.roomId).toBeNull();
    await act(async () => {
      pending.resolve(json({ room, nickname: "Quiet Otter" }));
    });
    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/"));
    expect(requestsTo("/leave")).toHaveLength(1);
    expect(requestsTo("/messages")).toHaveLength(0);
    expect(screen.queryByText("Quiet Otter")).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(requestsTo("/heartbeat")).toHaveLength(0);
  },
);

test.each([
  ["join", 200, "remount"],
  ["leave", 200, "remount"],
  ["leave", 503, "remount"],
  ["join", 200, "Activity"],
  ["leave", 200, "Activity"],
] as const)(
  "old %s pending (cleanup HTTP %i, %s return) cannot end the new membership",
  async (pendingStage, cleanupStatus, revisit) => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const oldJoin = deferResponse();
    const oldLeave = deferResponse();
    let joined = false;
    let joinCount = 0;
    const operations: string[] = [];
    const defaultFetch = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url, init) => {
      if (String(url).endsWith("/join")) {
        const index = ++joinCount;
        operations.push(`join ${index}`);
        const response =
          index === 1 && pendingStage === "join"
            ? await oldJoin.promise
            : json({
                room,
                nickname: index === 1 ? "Quiet Otter" : "Calm Fox",
              });
        joined = true;
        return response;
      }
      if (String(url).endsWith("/leave")) {
        operations.push("leave");
        const response = await oldLeave.promise;
        joined = false;
        return response;
      }
      return defaultFetch(url, init);
    });

    const page = (mode: "visible" | "hidden") => (
      <Activity mode={mode}>
        <ChatRoom room={room} />
      </Activity>
    );
    const first = render(page("visible"));
    await act(async () => {});
    if (pendingStage === "leave") await screen.findByText(/you are/i);
    fireEvent.click(screen.getByRole("button", { name: "Leave" }));
    expect(router.push).toHaveBeenCalledExactlyOnceWith("/");
    if (revisit === "Activity") first.rerender(page("hidden"));
    else first.unmount();
    await act(async () => {
      if (revisit === "Activity") first.rerender(page("visible"));
      else render(page("visible"));
    });
    expect(requestsTo("/join")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Leave" })).toHaveProperty(
      "disabled",
      false,
    );
    expect(screen.getByRole("button", { name: "Send" })).toHaveProperty(
      "disabled",
      true,
    );

    await act(async () => {
      oldJoin.resolve(json({ room, nickname: "Quiet Otter" }));
    });
    expect(requestsTo("/leave")).toHaveLength(1);
    expect(requestsTo("/join")).toHaveLength(1);
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(requestsTo("/heartbeat")).toHaveLength(0);
    await act(async () => {
      oldLeave.resolve(json({ status: "ok" }, cleanupStatus));
    });

    expect(operations).toEqual(["join 1", "leave", "join 2"]);
    expect(joined).toBe(true);
    expect(screen.getByText("Calm Fox")).toBeDefined();
    expect(screen.queryByText("Quiet Otter")).toBeNull();
    expect(router.push).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    expect(requestsTo("/heartbeat")).toHaveLength(1);
    expect(auth.signOut).not.toHaveBeenCalled();
  },
);

function callsTo(suffix: string) {
  return fetchMock.mock.calls.filter(([input]) =>
    String(input).endsWith(suffix),
  ).length;
}

test("an archived room tells the student it was closed and returns to the list", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  render(<ChatRoom room={room} />);
  await screen.findByText("Quiet Otter");

  act(() => channel.onArchived());

  expect(screen.getByRole("alert").textContent).toMatch(
    /this room was closed/i,
  );
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(
    screen
      .getByRole("link", { name: "Back to all rooms" })
      .getAttribute("href"),
  ).toBe("/");
  expect(channel.roomId).toBeNull();
  expect(router.push).not.toHaveBeenCalled();

  await act(() => vi.advanceTimersByTimeAsync(4_000));
  expect(router.push).toHaveBeenCalledExactlyOnceWith("/");

  // The visit is over: no more heartbeats, and no Leave for a closed room.
  const heartbeats = callsTo("/heartbeat");
  await act(() => vi.advanceTimersByTimeAsync(31_000));
  expect(callsTo("/heartbeat")).toBe(heartbeats);
  expect(callsTo("/leave")).toBe(0);
});

function rejectWithRoomNotFound(suffix: string) {
  const normal = fetchMock.getMockImplementation()!;
  fetchMock.mockImplementation(async (input, init) =>
    String(input).endsWith(suffix) && init?.method === "POST"
      ? json(
          {
            error: {
              code: "ROOM_NOT_FOUND",
              message: "This room does not exist or has been closed.",
            },
          },
          404,
        )
      : normal(input, init),
  );
}

test("a missed archive event is noticed on the next heartbeat", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  render(<ChatRoom room={room} />);
  await screen.findByText("Quiet Otter");
  rejectWithRoomNotFound("/heartbeat");

  await act(() => vi.advanceTimersByTimeAsync(15_000));

  expect(await screen.findByText(/this room was closed/i)).toBeDefined();
});

test("a missed archive event is noticed when sending", async () => {
  render(<ChatRoom room={room} />);
  await screen.findByText("Quiet Otter");
  rejectWithRoomNotFound("/messages");

  fireEvent.change(screen.getByRole("textbox"), { target: { value: "hi" } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));

  expect(await screen.findByText(/this room was closed/i)).toBeDefined();
});

test("leaving the closed page early cancels the automatic return", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const view = render(<ChatRoom room={room} />);
  await screen.findByText("Quiet Otter");
  act(() => channel.onArchived());

  view.unmount();
  await act(() => vi.advanceTimersByTimeAsync(10_000));
  expect(router.push).not.toHaveBeenCalled();
});
