import { dateTime } from "../lib/format";
import type { StoredEvent } from "../types";

function describe(payload: unknown): string {
  if (!payload || typeof payload !== "object") return String(payload ?? "");
  const record = payload as Record<string, unknown>;
  const symbol = typeof record.symbol === "string" ? record.symbol : undefined;
  const side = typeof record.side === "string" ? record.side : undefined;
  const reason = typeof record.reason === "string" ? record.reason : undefined;
  const source = typeof record.source === "string" ? record.source : undefined;
  return [symbol, side, reason, source].filter(Boolean).join(" · ") || "Részletek rögzítve";
}

export function EventLog({ events }: { events: StoredEvent[] }) {
  return (
    <div className="event-list">
      {events.length === 0 ? (
        <p className="empty-state">Az események itt jelennek meg.</p>
      ) : (
        events.slice(0, 80).map((event) => (
          <div className="event-row" key={event.id}>
            <span className={`event-dot event-${event.level}`} />
            <time>{dateTime(event.timestamp)}</time>
            <div>
              <strong>{event.eventType}</strong>
              <span>{describe(event.payload)}</span>
            </div>
          </div>
        ))
      )}
    </div>
  );
}
