"use client";

import {
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { shouldUseMocks } from "@/lib/config";
import { mergeMessages } from "@/lib/messages";
import {
  ApiRequestError,
  heartbeatRoom,
  joinRoom,
  leaveRoom,
  listRooms,
  reportMessage,
  sendRoomMessage,
} from "@/lib/placechat-api";
import type {
  ChatMessage,
  ReportReason,
  RoomSummary,
} from "@/lib/placechat-types";
import { createRoomRecovery } from "@/lib/room-recovery";
import { useConnectionBanner } from "@/lib/use-connection-banner";
import { type RoomChannelStatus, useRoomChannel } from "@/lib/use-room-channel";

const MESSAGE_MAX_LENGTH = 500;
const ROOM_CLOSED_RETURN_MS = 4_000;
const HEARTBEAT_INTERVAL_MS = 15_000;

type BlockNotice = {
  roomId: string;
  expiresAt: number;
  message: string;
};

const DEMO_MESSAGES: ChatMessage[] = [
  {
    id: "welcome-1",
    room_id: "demo",
    nickname: "Bright Heron",
    body: "Has anyone found a quiet corner nearby?",
    created_at: "2026-10-13T13:42:00-04:00",
  },
  {
    id: "welcome-2",
    room_id: "demo",
    nickname: "Calm Fox",
    body: "The east side has a few open tables right now.",
    created_at: "2026-10-13T13:43:00-04:00",
  },
  {
    id: "welcome-3",
    room_id: "demo",
    nickname: "Bright Heron",
    body: "Perfect, heading over. Thanks! 👋",
    created_at: "2026-10-13T13:44:00-04:00",
  },
];

// The badge shows the live status; the lost/restored banner below the header is PBI-17 (#21).
const CONNECTION_BADGES: Record<
  RoomChannelStatus | "demo",
  { label: string; className: string; dotClassName: string }
> = {
  subscribed: {
    label: "Connected",
    className: "bg-emerald-50 text-emerald-700",
    dotClassName: "bg-emerald-500",
  },
  connecting: {
    label: "Connecting…",
    className: "bg-slate-100 text-slate-600",
    dotClassName: "bg-slate-400",
  },
  error: {
    label: "Reconnecting…",
    className: "bg-amber-50 text-amber-700",
    dotClassName: "bg-amber-500",
  },
  closed: {
    label: "Reconnecting…",
    className: "bg-amber-50 text-amber-700",
    dotClassName: "bg-amber-500",
  },
  demo: {
    label: "Demo data",
    className: "bg-slate-100 text-slate-600",
    dotClassName: "bg-slate-400",
  },
};

function formatMessageTime(value: string) {
  return new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/New_York",
  }).format(new Date(value));
}

function MessageBubble({
  message,
  isMine,
}: {
  message: ChatMessage;
  isMine: boolean;
}) {
  const [isReportOpen, setIsReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState<ReportReason | "">("");
  const [isSubmittingReport, setIsSubmittingReport] = useState(false);
  const [reportStatus, setReportStatus] = useState<string | null>(null);
  const [reportError, setReportError] = useState<string | null>(null);

  const handleReport = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setIsSubmittingReport(true);
    setReportError(null);

    try {
      await reportMessage(message.id, reportReason || undefined);
      setIsReportOpen(false);
      setReportStatus("Report submitted");
    } catch (caught) {
      setReportError(
        caught instanceof Error
          ? caught.message
          : "We couldn’t submit this report.",
      );
    } finally {
      setIsSubmittingReport(false);
    }
  };

  return (
    <li className={`flex ${isMine ? "justify-end" : "justify-start"}`}>
      <article
        className={`max-w-[88%] rounded-2xl px-4 py-3 sm:max-w-[72%] ${
          isMine
            ? "rounded-br-md bg-violet-600 text-white shadow-md shadow-violet-200"
            : "rounded-bl-md border border-slate-200 bg-white text-slate-900 shadow-sm"
        }`}
        data-own-message={isMine ? "true" : "false"}
      >
        <div
          className={`flex items-baseline gap-2 text-xs ${
            isMine ? "text-violet-100" : "text-slate-500"
          }`}
        >
          <span className="font-semibold">
            {isMine ? "You" : message.nickname}
          </span>
          <time dateTime={message.created_at}>
            {formatMessageTime(message.created_at)}
          </time>
        </div>
        <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-6">
          {message.body}
        </p>

        {!isMine ? (
          <div className="mt-2 border-t border-slate-100 pt-2">
            {reportStatus ? (
              <p
                role="status"
                className="text-xs font-semibold text-emerald-700"
              >
                {reportStatus}
              </p>
            ) : isReportOpen ? (
              <form onSubmit={handleReport} className="space-y-2">
                <label className="block text-xs font-medium text-slate-600">
                  Reason <span className="font-normal">(optional)</span>
                  <select
                    value={reportReason}
                    onChange={(event) =>
                      setReportReason(event.target.value as ReportReason | "")
                    }
                    className="mt-1 min-h-10 w-full rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-800 outline-none focus:border-violet-400 focus:ring-2 focus:ring-violet-100"
                  >
                    <option value="">No reason selected</option>
                    <option value="harassment">Harassment</option>
                    <option value="spam">Spam</option>
                    <option value="other">Other</option>
                  </select>
                </label>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="submit"
                    disabled={isSubmittingReport}
                    className="min-h-9 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white transition hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-600 disabled:cursor-wait disabled:opacity-60"
                  >
                    {isSubmittingReport ? "Submitting…" : "Submit report"}
                  </button>
                  <button
                    type="button"
                    disabled={isSubmittingReport}
                    onClick={() => {
                      setIsReportOpen(false);
                      setReportError(null);
                    }}
                    className="min-h-9 rounded-lg px-3 text-xs font-semibold text-slate-600 transition hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-violet-600"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => setIsReportOpen(true)}
                className="min-h-8 rounded-md px-2 text-xs font-semibold text-slate-500 transition hover:bg-slate-100 hover:text-rose-700 focus-visible:outline-2 focus-visible:outline-violet-600"
              >
                Report
              </button>
            )}
            {reportError ? (
              <p
                role="alert"
                className="mt-2 text-xs font-medium text-rose-700"
              >
                {reportError}
              </p>
            ) : null}
          </div>
        ) : null}
      </article>
    </li>
  );
}

export function MessageFeed({
  messages,
  ownMessageIds,
}: {
  messages: ChatMessage[];
  ownMessageIds: Set<string>;
}) {
  const scrollRegionRef = useRef<HTMLDivElement>(null);
  const scrollFrameRef = useRef<number | null>(null);
  const previousIdsRef = useRef(new Set(messages.map((message) => message.id)));
  const previousSubmittedIdsRef = useRef(new Set(ownMessageIds));
  const isNearBottomRef = useRef(true);
  const [unreadCount, setUnreadCount] = useState(0);

  const scrollToBottom = (behavior: ScrollBehavior = "smooth") => {
    const region = scrollRegionRef.current;
    if (!region) return;

    if (typeof region.scrollTo === "function") {
      region.scrollTo({ top: region.scrollHeight, behavior });
    } else {
      region.scrollTop = region.scrollHeight;
    }
    isNearBottomRef.current = true;
    setUnreadCount(0);
  };

  useEffect(
    () => () => {
      if (scrollFrameRef.current !== null)
        cancelAnimationFrame(scrollFrameRef.current);
      scrollFrameRef.current = null;
    },
    [],
  );

  useEffect(() => {
    // Catch-up can insert missed messages before live arrivals already on screen.
    const addedMessages = messages.filter(
      (message) => !previousIdsRef.current.has(message.id),
    );
    // History ownership (including another tab) does not mean the reader just
    // submitted a message. A POST acknowledgement may also follow its live echo.
    const newlySubmitted = messages.some(
      (message) =>
        ownMessageIds.has(message.id) &&
        !previousSubmittedIdsRef.current.has(message.id),
    );
    previousIdsRef.current = new Set(messages.map((message) => message.id));
    previousSubmittedIdsRef.current = new Set(ownMessageIds);
    if (addedMessages.length === 0 && !newlySubmitted) return;
    const onlyOwnMessages = addedMessages.every((message) =>
      ownMessageIds.has(message.id),
    );

    if (isNearBottomRef.current || onlyOwnMessages || newlySubmitted) {
      if (scrollFrameRef.current !== null)
        cancelAnimationFrame(scrollFrameRef.current);
      scrollFrameRef.current = requestAnimationFrame(() => {
        scrollFrameRef.current = null;
        scrollToBottom(onlyOwnMessages || newlySubmitted ? "smooth" : "auto");
      });
    } else {
      setUnreadCount((count) => count + addedMessages.length);
    }
  }, [messages, ownMessageIds]);

  const handleScroll = () => {
    const region = scrollRegionRef.current;
    if (!region) return;

    const distanceFromBottom =
      region.scrollHeight - region.scrollTop - region.clientHeight;
    isNearBottomRef.current = distanceFromBottom < 72;
    if (isNearBottomRef.current) {
      setUnreadCount(0);
    }
  };

  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={scrollRegionRef}
        onScroll={handleScroll}
        data-testid="message-scroll-region"
        className="h-full overflow-y-auto px-4 py-6 sm:px-6"
        aria-label="Messages"
        aria-live="polite"
      >
        <ol className="space-y-4">
          {messages.map((message) => (
            <MessageBubble
              key={message.id}
              message={message}
              isMine={ownMessageIds.has(message.id) || message.is_mine === true}
            />
          ))}
        </ol>
      </div>

      {unreadCount > 0 ? (
        <button
          type="button"
          onClick={() => scrollToBottom()}
          className="absolute bottom-4 left-1/2 min-h-10 -translate-x-1/2 rounded-full bg-slate-950 px-4 text-xs font-semibold text-white shadow-lg transition hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-950"
        >
          {unreadCount} new {unreadCount === 1 ? "message" : "messages"} ↓
        </button>
      ) : null}
    </div>
  );
}

function isRoomClosed(caught: unknown) {
  return (
    caught instanceof ApiRequestError &&
    caught.status === 404 &&
    caught.code === "ROOM_NOT_FOUND"
  );
}

export function ChatRoom({ room }: { room: RoomSummary }) {
  const mockMode = shouldUseMocks();
  const [liveParticipantCount, setLiveParticipantCount] = useState<{
    roomId: string;
    count: number;
  } | null>(null);
  const participantCount =
    liveParticipantCount?.roomId === room.id
      ? liveParticipantCount.count
      : room.participant_count;
  const setParticipantCount = (count: number) =>
    setLiveParticipantCount({ roomId: room.id, count });
  const [identity, setIdentity] = useState<{
    roomId: string;
    nickname: string;
  } | null>(null);
  const nickname = identity?.roomId === room.id ? identity.nickname : null;
  // A saved nickname is not proof that the current Activity visit has joined.
  const [hasJoined, setHasJoined] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>(() =>
    mockMode
      ? DEMO_MESSAGES.map((message) => ({ ...message, room_id: room.id }))
      : [],
  );
  const [ownMessageIds, setOwnMessageIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [draft, setDraft] = useState("");
  const [sendError, setSendError] = useState<string | null>(null);
  const [blockNotice, setBlockNotice] = useState<BlockNotice | null>(null);
  const blockRef = useRef<BlockNotice | null>(null);
  const currentBlock = blockNotice?.roomId === room.id ? blockNotice : null;
  const [isSending, setIsSending] = useState(false);
  const [isLeaving, setIsLeaving] = useState(false);
  const [closedRoomId, setClosedRoomId] = useState<string | null>(null);
  const isClosed = closedRoomId === room.id;
  const visitRef = useRef<{
    roomId: string;
    active: boolean;
    joined: boolean;
    recovery: ReturnType<typeof createRoomRecovery>;
    block: (expiresAt: number, message: string) => void;
    close: () => void;
    stop: () => void;
  } | null>(null);
  const router = useRouter();

  const trimmedDraft = draft.trim();
  const messageLength = Array.from(trimmedDraft).length;
  const isTooLong = messageLength > MESSAGE_MAX_LENGTH;
  const canSend =
    hasJoined &&
    nickname !== null &&
    messageLength > 0 &&
    !isTooLong &&
    !isSending &&
    !isLeaving &&
    !currentBlock;

  const participantLabel = useMemo(
    () =>
      `${participantCount} ${participantCount === 1 ? "person" : "people"} here`,
    [participantCount],
  );

  const channelStatus = useRoomChannel(
    mockMode || isLeaving || isClosed ? null : room.id,
    (message) => {
      const visit = visitRef.current;
      if (!visit?.active || visit.roomId !== room.id) return;
      // Recovery owns the removal tombstones for history, sends and live echoes.
      visit.recovery.add([message]);
    },
    (messageId) => {
      const visit = visitRef.current;
      if (!visit?.active || visit.roomId !== room.id) return;
      visit.recovery.remove(messageId);
      setMessages((current) =>
        current.filter((message) => message.id !== messageId),
      );
    },
    (status) => {
      const visit = visitRef.current;
      if (!visit?.active || visit.roomId !== room.id) return;
      visit.recovery.status(status);
      if (status === "subscribed") {
        void listRooms()
          .then((rooms) => {
            if (!visit.active || visitRef.current !== visit) return;
            const currentRoom = rooms.find(({ id }) => id === room.id);
            if (currentRoom) setParticipantCount(currentRoom.participant_count);
          })
          .catch(() => {
            // Live presence broadcasts continue updating the last known count.
          });
      }
    },
    setParticipantCount,
    () => {
      const visit = visitRef.current;
      if (visit?.active && visit.roomId === room.id) visit.close();
    },
  );
  const badge = CONNECTION_BADGES[mockMode ? "demo" : channelStatus];
  const banner = useConnectionBanner(channelStatus, room.id);

  useEffect(() => {
    let interval: number | undefined;
    let blockTimer: number | undefined;
    function refreshBlock() {
      if (!visit.active || visitRef.current !== visit) return;
      window.clearTimeout(blockTimer);
      const notice = blockRef.current;
      if (notice?.roomId !== room.id) return;
      const remaining = notice.expiresAt - Date.now();
      if (remaining <= 0) {
        blockRef.current = null;
        setBlockNotice(null);
      } else {
        // Recheck the clock when firing; long deadlines must not overflow setTimeout.
        blockTimer = window.setTimeout(
          refreshBlock,
          Math.min(remaining, 2_147_483_647),
        );
      }
    }
    function handleVisibility() {
      if (document.visibilityState === "visible") refreshBlock();
    }
    const recovery = createRoomRecovery(
      room.id,
      (incoming) =>
        setMessages((current) =>
          mergeMessages(
            current.filter((message) => message.room_id === room.id),
            incoming,
          ),
        ),
      setHistoryError,
    );
    const visit = {
      roomId: room.id,
      active: true,
      joined: false,
      recovery,
      block(expiresAt: number, message: string) {
        const notice = { roomId: room.id, expiresAt, message };
        blockRef.current = notice;
        setBlockNotice(notice);
        refreshBlock();
      },
      // Archived by an administrator (E1). The server refuses Leave for an archived room.
      close() {
        visit.stop();
        setClosedRoomId(room.id);
      },
      stop() {
        visit.active = false;
        visit.joined = false;
        recovery.stop();
        window.clearInterval(interval);
        window.clearTimeout(blockTimer);
        document.removeEventListener("visibilitychange", handleVisibility);
        setHasJoined(false);
        setIsSending(false);
        setOwnMessageIds(new Set());
      },
    };
    visitRef.current = visit;
    document.addEventListener("visibilitychange", handleVisibility);
    // A kept-alive page may return after its timer was cancelled or throttled.
    if (blockRef.current?.roomId === room.id)
      blockTimer = window.setTimeout(refreshBlock, 0);
    const request = joinRoom(room.id);

    // This also runs when Next shows a kept-alive page again (React <Activity>),
    // so a Leave from the earlier visit must not keep the controls disabled.
    async function join() {
      try {
        const result = await request;
        if (!visit.active) return;
        visit.joined = true;
        setIdentity({ roomId: room.id, nickname: result.nickname });
        setHasJoined(true);
        setJoinError(null);
        setIsLeaving(false);
        // One timer per joined visit keeps using the persisted session. Realtime
        // reconnects never rejoin, allocate a nickname, or start a second timer.
        interval = window.setInterval(() => {
          void heartbeatRoom(room.id).catch((caught: unknown) => {
            // The archive event may have been missed while offline. Any other
            // missed HTTP heartbeat is retried on the next 15-second tick.
            if (visit.active && isRoomClosed(caught)) visit.close();
          });
        }, HEARTBEAT_INTERVAL_MS);
        if (!mockMode) recovery.start();
      } catch (caught) {
        if (visit.active) {
          setIsLeaving(false);
          setJoinError(
            caught instanceof Error
              ? caught.message
              : "We couldn’t join this room.",
          );
        }
      }
    }

    void join();

    return () => {
      // Refresh, Activity hiding and StrictMode cleanup preserve the server's
      // 60-second hold from last_seen_at; only explicit navigation sends Leave.
      visit.stop();
      if (visitRef.current === visit) visitRef.current = null;
      setJoinError(null);
      setIsLeaving(false);
      setClosedRoomId(null);
      setHistoryError(null);
    };
  }, [mockMode, room.id]);

  useEffect(() => {
    if (!isClosed) return;
    const timer = window.setTimeout(
      () => router.push("/"),
      ROOM_CLOSED_RETURN_MS,
    );
    return () => window.clearTimeout(timer);
  }, [isClosed, router]);

  const handleSubmit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (isLeaving || isSending) return;
    const notice = blockRef.current;
    if (notice?.roomId === room.id && notice.expiresAt > Date.now()) return;
    setSendError(null);

    if (messageLength === 0) return;

    if (isTooLong) {
      setSendError(`Messages can be up to ${MESSAGE_MAX_LENGTH} characters.`);
      return;
    }

    const visit = visitRef.current;
    if (
      !nickname ||
      !hasJoined ||
      !visit?.active ||
      !visit.joined ||
      visit.roomId !== room.id
    ) {
      setSendError("Wait a moment while we finish joining the room.");
      return;
    }

    setIsSending(true);

    try {
      const sentMessage = await sendRoomMessage(
        room.id,
        trimmedDraft,
        nickname,
      );
      if (!visit.active || visitRef.current !== visit) return;
      setOwnMessageIds((ids) => new Set(ids).add(sentMessage.id));
      // The broadcast of this message may arrive first; merging keeps one copy.
      visit.recovery.add([{ ...sentMessage, is_mine: true }]);
      setDraft("");
    } catch (caught) {
      if (!visit.active || visitRef.current !== visit) return;
      if (isRoomClosed(caught)) {
        visit.close();
        return;
      }
      if (
        caught instanceof ApiRequestError &&
        caught.status === 403 &&
        caught.code === "BLOCKED"
      ) {
        const expiresAt = Date.parse(caught.until ?? "");
        if (expiresAt > Date.now()) {
          visit.block(expiresAt, caught.message);
          return;
        }
      }
      setSendError(
        caught instanceof Error
          ? caught.message
          : "Your message couldn’t be sent.",
      );
    } finally {
      if (visit.active && visitRef.current === visit) setIsSending(false);
    }
  };

  // Stop local activity and navigate now; ordered membership cleanup continues
  // even while a join or Leave response is stalled.
  const handleLeave = (event?: MouseEvent) => {
    event?.preventDefault();
    const visit = visitRef.current;
    if (isLeaving || (visit && !visit.active)) return;
    setIsLeaving(true);
    visit?.stop();
    if (visit) {
      // Queue after even a pending Join; a later visit's Join waits for this
      // explicit cleanup. Navigation and local cancellation remain immediate.
      void leaveRoom(room.id).catch(() => {
        // Still go back: presence times out after 30 seconds without heartbeats.
      });
    }
    router.push("/");
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void handleSubmit();
    }
  };

  if (isClosed) {
    return (
      <main className="grid min-h-dvh place-items-center px-5">
        <div className="max-w-sm text-center">
          <h1 className="text-lg font-bold text-slate-950">{room.name}</h1>
          <p role="alert" className="mt-2 text-sm text-slate-600">
            This room was closed. Taking you back to the room list…
          </p>
          <Link
            href="/"
            className="mt-5 inline-flex min-h-11 items-center rounded-xl bg-violet-600 px-4 text-sm font-semibold text-white hover:bg-violet-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-600"
          >
            Back to all rooms
          </Link>
        </div>
      </main>
    );
  }

  return (
    // One screen tall: the header and composer stay put and only the message list scrolls.
    <main className="flex h-dvh flex-col overflow-hidden bg-slate-100/80">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex h-16 w-full max-w-5xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link
            href="/"
            onClick={(event) => void handleLeave(event)}
            className="inline-flex min-h-10 items-center gap-2 rounded-lg px-2 text-sm font-semibold text-slate-600 transition hover:bg-slate-100 hover:text-slate-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-600"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              className="h-4 w-4"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="m15 18-6-6 6-6"
              />
            </svg>
            <span className="hidden sm:inline">All rooms</span>
            <span className="sm:hidden">Back</span>
          </Link>

          <div className="min-w-0 text-center">
            <h1 className="truncate text-sm font-bold text-slate-950 sm:text-base">
              {room.name}
            </h1>
            <p className="text-xs text-slate-500">{participantLabel}</p>
          </div>

          <button
            type="button"
            onClick={() => void handleLeave()}
            disabled={isLeaving}
            className="min-h-10 rounded-lg border border-slate-200 px-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-100 hover:text-slate-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-600 disabled:cursor-not-allowed disabled:text-slate-400"
          >
            {isLeaving ? "Leaving…" : "Leave"}
          </button>
        </div>
      </header>

      <div className="mx-auto flex min-h-0 w-full max-w-5xl flex-1 flex-col p-3 sm:p-6">
        <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-3xl border border-slate-200 bg-slate-50 shadow-xl shadow-slate-200/70">
          <div className="flex min-h-14 items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 sm:px-6">
            <div className="min-w-0">
              {joinError ? (
                <p role="alert" className="text-sm text-slate-500">
                  {joinError}
                </p>
              ) : hasJoined && nickname ? (
                <p className="truncate text-sm text-slate-600">
                  You are{" "}
                  <span className="font-bold text-slate-950">{nickname}</span>
                </p>
              ) : (
                <p className="text-sm text-slate-500">Finding your nickname…</p>
              )}
            </div>
            <div
              role="status"
              className={`inline-flex shrink-0 items-center gap-2 rounded-full px-3 py-1.5 text-xs font-semibold ${badge.className}`}
            >
              <span
                className={`h-2 w-2 rounded-full ${badge.dotClassName}`}
                aria-hidden="true"
              />
              {badge.label}
            </div>
          </div>

          {banner ? (
            <p
              aria-live="polite"
              data-testid="connection-banner"
              className={`border-b px-4 py-2 text-center text-sm font-medium sm:px-6 ${
                banner === "lost"
                  ? "border-amber-200 bg-amber-50 text-amber-800"
                  : "border-emerald-200 bg-emerald-50 text-emerald-800"
              }`}
            >
              {banner === "lost"
                ? "Connection lost, reconnecting…"
                : "Reconnected"}
            </p>
          ) : null}

          {historyError ? (
            <p role="alert" className="px-4 py-2 text-sm text-amber-800">
              {historyError}{" "}
              <button
                type="button"
                className="underline"
                onClick={() => visitRef.current?.recovery.retry()}
              >
                Retry messages
              </button>
            </p>
          ) : null}

          <MessageFeed
            key={room.id}
            messages={messages.filter((message) => message.room_id === room.id)}
            ownMessageIds={ownMessageIds}
          />

          <div className="border-t border-slate-200 bg-white p-3 sm:p-4">
            <p className="mb-2 px-1 text-xs text-slate-500">
              Keep it kind. Don’t share personal information, and report
              anything unsafe.
            </p>

            <form
              onSubmit={handleSubmit}
              className="rounded-2xl border border-slate-200 bg-slate-50 p-2 focus-within:border-violet-400 focus-within:ring-4 focus-within:ring-violet-100"
            >
              <label htmlFor="message" className="sr-only">
                Message {room.name}
              </label>
              <textarea
                id="message"
                value={draft}
                onChange={(event) => {
                  setDraft(event.target.value);
                  setSendError(null);
                }}
                onKeyDown={handleKeyDown}
                rows={2}
                placeholder={`Message ${room.name}`}
                className="max-h-36 min-h-16 w-full resize-none bg-transparent px-2 py-1.5 text-sm leading-6 text-slate-950 outline-none placeholder:text-slate-400"
                aria-describedby="message-help message-error"
              />

              <div className="flex items-center justify-between gap-3 px-1 pb-1">
                <p
                  id="message-help"
                  className={`text-xs font-medium ${isTooLong ? "text-rose-600" : "text-slate-400"}`}
                >
                  {messageLength} / {MESSAGE_MAX_LENGTH}
                </p>
                <button
                  type="submit"
                  disabled={!canSend}
                  className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-violet-600 px-4 text-sm font-semibold text-white shadow-sm transition hover:bg-violet-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-600 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-400 disabled:shadow-none"
                >
                  {isSending ? "Sending…" : "Send"}
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    className="h-4 w-4"
                    aria-hidden="true"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="m5 12 14-7-4 14-3-5-7-2Zm7 2 7-9"
                    />
                  </svg>
                </button>
              </div>
            </form>

            <div id="message-error" className="min-h-5 px-1 pt-1.5">
              {currentBlock ? (
                <p role="alert" className="text-xs font-medium text-rose-600">
                  {currentBlock.message} You can send again at{" "}
                  <time
                    dateTime={new Date(currentBlock.expiresAt).toISOString()}
                  >
                    {new Intl.DateTimeFormat(undefined, {
                      dateStyle: "medium",
                      timeStyle: "long",
                    }).format(currentBlock.expiresAt)}
                  </time>
                  .
                </p>
              ) : isTooLong ? (
                <p role="alert" className="text-xs font-medium text-rose-600">
                  Messages can be up to {MESSAGE_MAX_LENGTH} characters after
                  trimming.
                </p>
              ) : sendError ? (
                <p role="alert" className="text-xs font-medium text-rose-600">
                  {sendError}
                </p>
              ) : (
                <p className="text-xs text-slate-400">
                  Press Enter to send · Shift+Enter for a new line
                </p>
              )}
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}
