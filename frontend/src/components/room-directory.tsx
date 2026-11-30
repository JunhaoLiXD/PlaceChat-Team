"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { shouldUseMocks } from "@/lib/config";
import { formatDistance, groupRoomsByDistance } from "@/lib/nearby";
import { listRooms } from "@/lib/placechat-api";
import type { RoomSummary } from "@/lib/placechat-types";
import {
  type RoomCountEvent,
  useRoomCountsChannel,
} from "@/lib/use-room-counts-channel";
import {
  type NearbyLocation,
  useNearbyLocation,
} from "@/lib/use-nearby-location";

const categoryStyles: Record<RoomSummary["category"], string> = {
  academic: "bg-sky-50 text-sky-700 ring-sky-600/10",
  dining: "bg-orange-50 text-orange-700 ring-orange-600/10",
  library: "bg-violet-50 text-violet-700 ring-violet-600/10",
  recreation: "bg-emerald-50 text-emerald-700 ring-emerald-600/10",
  "student life": "bg-rose-50 text-rose-700 ring-rose-600/10",
};

function formatCategory(category: RoomSummary["category"]) {
  return category.replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function applyRoomCount(
  rooms: RoomSummary[],
  event: RoomCountEvent,
): RoomSummary[] {
  let changed = false;
  const nextRooms = rooms.map((room) => {
    if (room.id !== event.room_id || room.participant_count === event.count) {
      return room;
    }
    changed = true;
    return { ...room, participant_count: event.count };
  });
  return changed ? nextRooms : rooms;
}

function RoomCard({
  room,
  distance,
}: {
  room: RoomSummary;
  distance?: number;
}) {
  const participantLabel = `${room.participant_count} ${
    room.participant_count === 1 ? "person" : "people"
  } here`;
  const distanceLabel =
    distance === undefined ? null : `${formatDistance(distance)} away`;

  return (
    <Link
      href={`/rooms/${room.id}`}
      className="group relative flex min-h-56 flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white p-6 shadow-sm transition duration-200 hover:-translate-y-1 hover:border-violet-200 hover:shadow-xl hover:shadow-violet-100/70 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-violet-600"
      aria-label={`Join ${room.name}, ${participantLabel}${
        distanceLabel ? `, ${distanceLabel}` : ""
      }`}
    >
      <div className="flex items-start justify-between gap-4">
        <span
          className={`rounded-full px-3 py-1 text-xs font-semibold ring-1 ring-inset ${categoryStyles[room.category]}`}
        >
          {formatCategory(room.category)}
        </span>
        <span className="grid h-9 w-9 place-items-center rounded-full bg-slate-50 text-slate-400 transition group-hover:bg-violet-600 group-hover:text-white">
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
              d="m9 18 6-6-6-6"
            />
          </svg>
        </span>
      </div>

      <div className="mt-8 flex-1">
        <h2 className="text-xl font-bold tracking-[-0.025em] text-slate-950">
          {room.name}
        </h2>
        <p className="mt-2 line-clamp-2 text-sm leading-6 text-slate-600">
          {room.description}
        </p>
      </div>

      <div className="mt-6 flex items-center gap-2 border-t border-slate-100 pt-4 text-sm font-medium text-slate-500">
        <span className="relative flex h-2.5 w-2.5">
          {room.participant_count > 0 ? (
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-50" />
          ) : null}
          <span
            className={`relative inline-flex h-2.5 w-2.5 rounded-full ${
              room.participant_count > 0 ? "bg-emerald-500" : "bg-slate-300"
            }`}
          />
        </span>
        {participantLabel}
        {distanceLabel ? (
          <span className="ml-auto text-slate-400">{distanceLabel}</span>
        ) : null}
      </div>
    </Link>
  );
}

function RoomSkeleton() {
  return (
    <div
      className="min-h-56 animate-pulse rounded-3xl border border-slate-200 bg-white p-6"
      aria-hidden="true"
    >
      <div className="h-6 w-24 rounded-full bg-slate-100" />
      <div className="mt-9 h-6 w-2/3 rounded bg-slate-100" />
      <div className="mt-3 h-4 w-full rounded bg-slate-100" />
      <div className="mt-2 h-4 w-4/5 rounded bg-slate-100" />
      <div className="mt-7 h-px bg-slate-100" />
      <div className="mt-4 h-4 w-28 rounded bg-slate-100" />
    </div>
  );
}

function NearbyControls({
  location,
  onLocate,
  imprecise,
}: {
  location: NearbyLocation;
  onLocate: () => void;
  imprecise: boolean;
}) {
  const buttonClass =
    "min-h-11 rounded-xl bg-violet-600 px-4 text-sm font-semibold text-white transition hover:bg-violet-700 disabled:cursor-wait disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-600";
  const noteClass = "text-sm text-slate-500";

  let note: string;
  switch (location.status) {
    case "idle":
      note = "Your location stays on this device.";
      break;
    case "locating":
      note = "Finding rooms near you…";
      break;
    case "denied":
      note = "Location is off, so rooms stay in A–Z order.";
      break;
    case "unavailable":
      note = "We couldn’t find your location, so rooms stay in A–Z order.";
      break;
    case "located":
      note = imprecise
        ? "Your location is approximate, so rooms are sorted by rough distance. Turn on precise location to see rooms near you."
        : "Sorted by distance from you. Your location stays on this device.";
      break;
  }

  const showButton =
    location.status === "idle" ||
    location.status === "locating" ||
    location.status === "unavailable";

  return (
    <div className="mb-6 flex flex-wrap items-center gap-3">
      {showButton ? (
        <button
          type="button"
          onClick={onLocate}
          disabled={location.status === "locating"}
          className={buttonClass}
        >
          {location.status === "unavailable"
            ? "Try again"
            : "Show rooms near me"}
        </button>
      ) : null}
      <p role="status" className={noteClass}>
        {note}
      </p>
    </div>
  );
}

function RoomGrid({
  items,
}: {
  items: { room: RoomSummary; distance?: number }[];
}) {
  return (
    <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
      {items.map(({ room, distance }) => (
        <RoomCard key={room.id} room={room} distance={distance} />
      ))}
    </div>
  );
}

export function RoomDirectory() {
  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { location, locate } = useNearbyLocation();
  const groups = useMemo(
    () =>
      location.status === "located"
        ? groupRoomsByDistance(rooms, location.position)
        : null,
    [rooms, location],
  );

  const lastRequest = useRef(0);
  const shownRequest = useRef(0);

  // Every list request goes through here. A response older than the one on
  // screen is dropped, so it cannot bring back an archived room. A failure is
  // ignored when a newer list is already shown.
  const loadRooms = useCallback(() => {
    const request = ++lastRequest.current;
    const isOutdated = () => request < shownRequest.current;
    return listRooms().then(
      (nextRooms) => {
        if (isOutdated()) return;
        shownRequest.current = request;
        setRooms([...nextRooms].sort((a, b) => a.name.localeCompare(b.name)));
        setError(null);
        setIsLoading(false);
      },
      (caught: unknown) => {
        if (!isOutdated()) throw caught;
      },
    );
  }, []);

  // An administrator changed a room. A failed refresh keeps the current list.
  function refreshRooms() {
    loadRooms().catch(() => {});
  }

  function showLoadError(caught: unknown) {
    setError(
      caught instanceof Error
        ? caught.message
        : "We couldn’t load campus rooms. Please try again.",
    );
    setIsLoading(false);
  }

  useRoomCountsChannel(
    !shouldUseMocks(),
    (event) => {
      setRooms((current) => applyRoomCount(current, event));
    },
    refreshRooms,
  );

  const handleRetry = async () => {
    setIsLoading(true);
    setError(null);
    await loadRooms().catch(showLoadError);
  };

  useEffect(() => {
    let cancelled = false;

    loadRooms().catch((caught: unknown) => {
      if (!cancelled) showLoadError(caught);
    });

    return () => {
      cancelled = true;
    };
  }, [loadRooms]);

  return (
    <section
      className="mx-auto w-full max-w-6xl px-5 sm:px-8"
      aria-labelledby="rooms-heading"
      aria-busy={isLoading}
    >
      <div className="mb-6 flex items-end justify-between gap-4">
        <div>
          <p className="text-sm font-semibold text-violet-600">Open now</p>
          <h2
            id="rooms-heading"
            className="mt-1 text-2xl font-bold tracking-[-0.035em] text-slate-950 sm:text-3xl"
          >
            Campus rooms
          </h2>
        </div>
        {!isLoading && !error ? (
          <p className="hidden text-sm text-slate-500 sm:block">
            {rooms.length} places to join
          </p>
        ) : null}
      </div>

      {!isLoading && !error && rooms.length > 0 ? (
        <NearbyControls
          location={location}
          onLocate={() => {
            void locate();
          }}
          imprecise={groups?.imprecise ?? false}
        />
      ) : null}

      {error ? (
        <div
          role="alert"
          className="rounded-3xl border border-rose-200 bg-rose-50 p-6 text-rose-950"
        >
          <p className="font-semibold">
            Rooms are taking a little longer to arrive.
          </p>
          <p className="mt-1 text-sm text-rose-800">{error}</p>
          <button
            type="button"
            onClick={() => {
              void handleRetry();
            }}
            className="mt-4 min-h-11 rounded-xl bg-rose-700 px-4 text-sm font-semibold text-white transition hover:bg-rose-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700"
          >
            Try again
          </button>
        </div>
      ) : null}

      {isLoading ? (
        <div
          className="grid gap-4 md:grid-cols-2 lg:grid-cols-3"
          aria-label="Loading rooms"
        >
          {Array.from({ length: 6 }, (_, index) => (
            <RoomSkeleton key={index} />
          ))}
        </div>
      ) : null}

      {!isLoading && !error && rooms.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-slate-300 bg-white/70 p-10 text-center">
          <h3 className="font-semibold text-slate-900">
            No rooms are open right now
          </h3>
          <p className="mt-1 text-sm text-slate-500">
            Check back soon for a conversation.
          </p>
        </div>
      ) : null}

      {!isLoading && !error && rooms.length > 0 && !groups ? (
        <RoomGrid items={rooms.map((room) => ({ room }))} />
      ) : null}

      {!isLoading && !error && rooms.length > 0 && groups ? (
        <div className="space-y-8">
          {groups.nearYou.length > 0 ? (
            <section aria-labelledby="near-you-heading">
              <h3
                id="near-you-heading"
                className="mb-4 text-lg font-bold tracking-[-0.025em] text-slate-950"
              >
                Near you
              </h3>
              <RoomGrid items={groups.nearYou} />
            </section>
          ) : null}
          {groups.others.length > 0 ? (
            <section aria-labelledby="other-rooms-heading">
              <h3
                id="other-rooms-heading"
                className="mb-4 text-lg font-bold tracking-[-0.025em] text-slate-950"
              >
                {groups.nearYou.length > 0 ? "Farther away" : "Nearest first"}
              </h3>
              <RoomGrid items={groups.others} />
            </section>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
