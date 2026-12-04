"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";

type EventItem = {
  id: string;
  title: string;
  description: string;
  startsAt: string;
  address: string;
  organisation: { displayName: string };
};

export default function EventsPage() {
  const [events, setEvents] = useState<EventItem[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    void api<EventItem[]>("/events").then(setEvents)
      .catch((loadError) => setError(loadError instanceof Error ? loadError.message : "Could not load events"));
  }, []);
  return (
    <>
      <div className="page-title"><div className="eyebrow">Meet, share, help</div><h1>Community events</h1><p className="muted">Events from verified local organisations.</p></div>
      {error && <p className="error-box" role="alert">{error}</p>}
      {!events.length && !error && <div className="empty">No upcoming events yet.</div>}
      <section className="event-grid">
        {events.map((event) => (
          <article className="event-card" key={event.id}>
            <span className="status">📅 {new Date(event.startsAt).toLocaleString()}</span>
            <h2>{event.title}</h2>
            <p>{event.description}</p>
            <p className="muted">{event.organisation.displayName} · {event.address}</p>
          </article>
        ))}
      </section>
    </>
  );
}
