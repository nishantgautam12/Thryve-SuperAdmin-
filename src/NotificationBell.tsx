import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";

interface SuperAdminNotification {
  id: string;
  eventId: string;
  type: string;
  title: string;
  body: string;
  salonId?: string;
  deepLink?: string;
  read: boolean;
  createdAt: string;
}

const SOUND_KEY = "thryve_sa_sound_enabled";

function isSoundEnabled(): boolean {
  try {
    return localStorage.getItem(SOUND_KEY) !== "false";
  } catch {
    return true;
  }
}

function playScissorsChime(force = false): void {
  if (!force && !isSoundEnabled()) return;
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const bufferSize = Math.floor(ctx.sampleRate * 0.065);
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i += 1) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / bufferSize, 2.2);
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.setValueAtTime(3200, now);
    const g1 = ctx.createGain();
    g1.gain.setValueAtTime(0.2, now);
    g1.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
    noise.connect(hp);
    hp.connect(g1);
    g1.connect(ctx.destination);
    noise.start(now);

    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(880, now + 0.08);
    osc.frequency.exponentialRampToValueAtTime(1174.66, now + 0.22);
    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.001, now + 0.075);
    g2.gain.linearRampToValueAtTime(0.1, now + 0.095);
    g2.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
    osc.connect(g2);
    g2.connect(ctx.destination);
    osc.start(now + 0.075);
    osc.stop(now + 0.44);
    window.setTimeout(() => { void ctx.close(); }, 600);
  } catch {
    /* ignore autoplay errors */
  }
}

export function NotificationBell({
  apiFetch,
}: {
  apiFetch: (path: string, options?: RequestInit) => Promise<Record<string, unknown>>;
}) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<"all" | "unread">("all");
  const [notifications, setNotifications] = useState<SuperAdminNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [soundOn, setSoundOn] = useState(isSoundEnabled);
  const seenIdsRef = useRef<Set<string> | null>(null);

  async function load(showLoading = false) {
    if (showLoading) setLoading(true);
    setError("");
    try {
      const data = await apiFetch(`/notifications?limit=30&filter=${filter}`);
      const list = (data.notifications as SuperAdminNotification[] | undefined) ?? [];
      const count = Number(data.unreadCount ?? 0);
      setNotifications(list);
      setUnreadCount(count);
      const currentIds = new Set(list.map((n) => n.id));
      if (seenIdsRef.current === null) {
        seenIdsRef.current = currentIds;
      } else {
        const hasNewUnread = list.some((n) => !n.read && !seenIdsRef.current?.has(n.id));
        seenIdsRef.current = currentIds;
        if (hasNewUnread && soundOn) playScissorsChime(false);
      }
    } catch {
      setError("Unable to load notifications.");
    } finally {
      if (showLoading) setLoading(false);
    }
  }

  useEffect(() => {
    void load(true);
    const timer = window.setInterval(() => { void load(false); }, 20_000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter]);

  async function markRead(id: string) {
    try {
      await apiFetch(`/notifications/${id}/read`, { method: "PATCH" });
      await load(false);
    } catch {
      setError("Failed to mark notification as read.");
    }
  }

  async function markAllRead() {
    try {
      await apiFetch("/notifications/read-all", { method: "POST" });
      await load(false);
    } catch {
      setError("Failed to mark all as read.");
    }
  }

  async function removeItem(id: string) {
    try {
      await apiFetch(`/notifications/${id}`, { method: "DELETE" });
      await load(false);
    } catch {
      setError("Failed to delete notification.");
    }
  }

  function toggleSound() {
    const next = !soundOn;
    setSoundOn(next);
    try { localStorage.setItem(SOUND_KEY, next ? "true" : "false"); } catch { /* ignore */ }
    if (next) playScissorsChime(true);
  }

  function handleOpen(n: SuperAdminNotification) {
    if (!n.read) void markRead(n.id);
    if (n.deepLink) {
      setOpen(false);
      navigate(n.deepLink);
    }
  }

  return (
    <div className="notif-wrap">
      <button
        type="button"
        className="notif-trigger"
        aria-label="Platform notifications"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
          <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </svg>
        {unreadCount > 0 && <span className="notif-badge">{unreadCount > 99 ? "99+" : unreadCount}</span>}
      </button>

      {open && (
        <>
          <button type="button" className="notif-backdrop" aria-label="Close notifications" onClick={() => setOpen(false)} />
          <div className="notif-popover" role="dialog" aria-label="Notifications">
            <div className="notif-head">
              <div>
                <strong>Platform Alerts</strong>
                <span>{unreadCount > 0 ? `${unreadCount} unread` : "All caught up"}</span>
              </div>
              <div className="notif-head-actions">
                <button type="button" className="notif-chip-btn" onClick={toggleSound}>
                  {soundOn ? "Mute" : "Unmute"}
                </button>
                <button type="button" className="notif-chip-btn" onClick={() => playScissorsChime(true)}>
                  Test
                </button>
                {unreadCount > 0 && (
                  <button type="button" className="notif-chip-btn is-primary" onClick={() => void markAllRead()}>
                    Read all
                  </button>
                )}
              </div>
            </div>

            <div className="notif-tabs">
              <button type="button" className={filter === "all" ? "is-active" : ""} onClick={() => setFilter("all")}>All</button>
              <button type="button" className={filter === "unread" ? "is-active" : ""} onClick={() => setFilter("unread")}>
                Unread{unreadCount > 0 ? ` (${unreadCount})` : ""}
              </button>
            </div>

            <div className="notif-list">
              {loading && <p className="notif-state">Loading alerts…</p>}
              {!loading && error && <p className="notif-state is-error">{error}</p>}
              {!loading && !error && notifications.length === 0 && (
                <div className="notif-empty">
                  <strong>{filter === "unread" ? "No unread alerts" : "No platform alerts yet"}</strong>
                  <span>Salon creation, suspension, and reactivation alerts will appear here.</span>
                </div>
              )}
              {!loading && !error && notifications.map((n) => (
                <div key={n.id} className={`notif-item ${n.read ? "" : "is-unread"}`}>
                  <button type="button" className="notif-item-body" onClick={() => handleOpen(n)}>
                    <div className="notif-item-title">
                      {!n.read && <i aria-hidden="true" />}
                      <strong>{n.title}</strong>
                    </div>
                    <p>{n.body}</p>
                    <small>
                      {new Date(n.createdAt).toLocaleString([], {
                        month: "short",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </small>
                  </button>
                  <button
                    type="button"
                    className="notif-delete"
                    aria-label="Delete notification"
                    onClick={() => void removeItem(n.id)}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
