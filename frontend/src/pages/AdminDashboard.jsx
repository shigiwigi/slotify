import React, { useState, useEffect, useRef } from "react";
import { signOut } from "firebase/auth";
import { auth } from "../config/firebase";
import { useParams, useNavigate } from "react-router-dom";
import {
  subscribeToParking,
  subscribeToBuzzerAlerts,
  toggleGate,
  toggleBuzzer,
  updateCameraConfig,
  triggerManualBuzzer,
  checkoutSlot,
} from "../services/parkingService";
import SlotTile from "../components/SlotTile";

const GROUND_IDS = ["G1", "G2", "G3"];
const TOP_IDS = ["R1", "R2", "R3", "R4"];
const HOUR_MS = 3600000;
const MAX_STREAM_RETRIES = 10;
const STREAM_RETRY_DELAY_MS = 4000;

/* ---------- Icons ---------- */
const iconProps = {
  width: 20,
  height: 20,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
};

const CameraIcon = () => (
  <svg {...iconProps}>
    <path d="M3 8.5A2.5 2.5 0 0 1 5.5 6h1.6l1.2-1.8A1.5 1.5 0 0 1 9.5 3.5h5a1.5 1.5 0 0 1 1.2.7L16.9 6h1.6A2.5 2.5 0 0 1 21 8.5v9a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5Z" />
    <circle cx="12" cy="13" r="3.6" />
  </svg>
);
const GateIcon = () => (
  <svg {...iconProps}>
    <path d="M4 20V9M4 13h16M20 20v-5M8 13v-3M12 13v-3M16 13v-3" />
    <rect x="2.5" y="8" width="3" height="3" rx="0.8" />
  </svg>
);
const BellIcon = () => (
  <svg {...iconProps}>
    <path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15Z" />
    <path d="M10 20.5a2.2 2.2 0 0 0 4 0" />
  </svg>
);
const GridIcon = () => (
  <svg {...iconProps}>
    <rect x="3" y="3" width="7.5" height="7.5" rx="1.8" />
    <rect x="13.5" y="3" width="7.5" height="7.5" rx="1.8" />
    <rect x="3" y="13.5" width="7.5" height="7.5" rx="1.8" />
    <rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.8" />
  </svg>
);
const FullscreenIcon = ({ exit }) => (
  <svg {...iconProps} width={16} height={16}>
    {exit ? (
      <path d="M9 4v4a1 1 0 0 1-1 1H4M15 4v4a1 1 0 0 0 1 1h4M9 20v-4a1 1 0 0 0-1-1H4M15 20v-4a1 1 0 0 1 1-1h4" />
    ) : (
      <path d="M4 9V5a1 1 0 0 1 1-1h4M20 9V5a1 1 0 0 0-1-1h-4M4 15v4a1 1 0 0 0 1 1h4M20 15v4a1 1 0 0 1-1 1h-4" />
    )}
  </svg>
);

const TABS = [
  { id: "camera", label: "Surveillance", short: "Camera", Icon: CameraIcon },
  { id: "gates", label: "Gate Controls", short: "Gates", Icon: GateIcon },
  { id: "overstay", label: "Overstay & Alarms", short: "Alarms", Icon: BellIcon },
  { id: "slots", label: "Slots Overview", short: "Slots", Icon: GridIcon },
];

const GATES = [
  { key: "entry", title: "Main Entry Barrier", sub: "Ground floor IR trigger (GPIO 13)" },
  { key: "exit", title: "Main Exit Barrier", sub: "Exit IR beam trigger (GPIO 33)" },
  { key: "reserved", title: "Reserved Ramp Barrier", sub: "RFID authenticated (GPIO 14)" },
];

/* ---------- Helpers ---------- */
const pad = (n) => String(n).padStart(2, "0");
const formatHMS = (ms) => {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${pad(Math.floor(total / 3600))}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
};

// Handles both JS Date.now() (> 1e12) and ESP32 millis() uptime (< 1e9)
const formatSmartTimestamp = (ts) => {
  const n = Number(ts) || 0;
  if (!n) return "—";
  if (n > 1e11) {
    return new Date(n).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  }
  const sec = Math.floor(n / 1000);
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `MCU +${m}m ${s}s`;
};

const cardClass = "bg-[#11182c]/90 backdrop-blur-md border border-[#232f4e] rounded-2xl shadow-xl shadow-black/25";
const inputClass =
  "w-full px-3.5 py-2.5 bg-[#1a233d] border border-[#232f4e] rounded-xl text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-[#3b82f6] focus:ring-2 focus:ring-[#3b82f6]/25 transition font-mono";

function BarrierGlyph({ open }) {
  return (
    <svg viewBox="0 0 120 56" className="w-full h-12 sm:h-14" aria-hidden="true">
      <rect x="6" y="22" width="14" height="30" rx="3" fill="#1a233d" stroke="#232f4e" />
      <circle cx="13" cy="30" r="2.5" fill={open ? "#10b981" : "#f43f5e"} />
      <g
        style={{
          transform: open ? "rotate(-65deg)" : "rotate(0deg)",
          transformOrigin: "16px 38px",
          transition: "transform 0.55s cubic-bezier(0.34, 1.56, 0.64, 1)",
        }}
      >
        <rect x="16" y="35" width="96" height="6" rx="3" fill={open ? "#10b981" : "#3b82f6"} />
        <rect x="40" y="35" width="10" height="6" fill="#0a0f1d" fillOpacity="0.45" />
        <rect x="64" y="35" width="10" height="6" fill="#0a0f1d" fillOpacity="0.45" />
        <rect x="88" y="35" width="10" height="6" fill="#0a0f1d" fillOpacity="0.45" />
      </g>
    </svg>
  );
}

function InfoRow({ label, children }) {
  return (
    <div className="flex items-center justify-between gap-3 text-xs">
      <span className="text-slate-400">{label}</span>
      <span className="text-slate-200 text-right font-medium">{children}</span>
    </div>
  );
}

function GateCard({ title, sub, gate, busy, onOpen, onClose, onRelease, children }) {
  const isOpen = gate?.state === "OPEN";
  const override = Boolean(gate?.manualOverride);

  return (
    <div className={`${cardClass} p-4 sm:p-5 flex flex-col gap-3.5`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-white tracking-tight">{title}</h3>
          <p className="text-[11px] text-slate-400 mt-0.5">{sub}</p>
        </div>
        <span
          className={`px-2.5 py-0.5 rounded-full border text-[10px] font-bold tracking-wider ${
            isOpen
              ? "bg-emerald-950/80 border-emerald-600/60 text-emerald-300 shadow-[0_0_12px_rgba(16,185,129,0.25)]"
              : "bg-[#1a233d] border-[#232f4e] text-slate-300"
          }`}
        >
          {isOpen ? "OPEN" : "CLOSED"}
        </span>
      </div>

      <BarrierGlyph open={isOpen} />

      <div className="space-y-2 border-t border-dashed border-[#232f4e] pt-3">
        {children}
        <InfoRow label="Last Event">
          <span className="font-mono text-[11px] text-slate-300">{formatSmartTimestamp(gate?.lastTriggered)}</span>
        </InfoRow>
        <InfoRow label="Control Mode">
          {override ? (
            <span className="px-2 py-0.5 rounded bg-amber-950/80 border border-amber-700/60 text-amber-300 text-[10px] font-semibold">
              MANUAL OVERRIDE
            </span>
          ) : (
            <span className="text-emerald-400 text-[11px] font-semibold">Auto (Sensors/RFID)</span>
          )}
        </InfoRow>
      </div>

      <div className="grid grid-cols-2 gap-2 mt-auto pt-2">
        <button
          onClick={onOpen}
          disabled={busy || isOpen}
          className="py-2.5 rounded-xl text-xs font-semibold bg-[#2563eb] hover:bg-[#3b82f6] text-white transition active:scale-[0.98] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer shadow-lg shadow-blue-600/20"
        >
          Open Gate
        </button>
        <button
          onClick={onClose}
          disabled={busy || !isOpen}
          className="py-2.5 rounded-xl text-xs font-semibold bg-[#1a233d] hover:bg-[#232f4e] border border-[#232f4e] text-slate-200 transition active:scale-[0.98] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
        >
          Close Gate
        </button>
        {override && (
          <button
            onClick={onRelease}
            disabled={busy}
            className="col-span-2 py-2 rounded-xl text-xs font-semibold border border-amber-800/60 text-amber-300 hover:bg-amber-950/50 transition cursor-pointer"
          >
            Release Override & Return to Auto
          </button>
        )}
      </div>
    </div>
  );
}

export default function AdminDashboard() {
  const { tab } = useParams();
  const navigate = useNavigate();
  const activeTab = TABS.some((t) => t.id === tab) ? tab : "camera";

  const [dbData, setDbData] = useState(null);
  const [buzzerAlert, setBuzzerAlert] = useState(null);
  const [now, setNow] = useState(() => Date.now());
  const [actionError, setActionError] = useState("");
  const [busyGate, setBusyGate] = useState("");

  const [wantStream, setWantStream] = useState(true);
  const [streamStatus, setStreamStatus] = useState("connecting");
  const [retryCount, setRetryCount] = useState(0);
  const [streamNonce, setStreamNonce] = useState(0);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [draft, setDraft] = useState({ ip: "", port: "81", path: "/stream" });
  const [savingCfg, setSavingCfg] = useState(false);
  const [isFs, setIsFs] = useState(false);
  const frameRef = useRef(null);

  useEffect(() => {
    const unsubscribeParking = subscribeToParking(setDbData, ["camera"], () => setActionError("Could not read the parking database."));
    const unsubscribeBuzzer = subscribeToBuzzerAlerts((data) => setBuzzerAlert(data));

    return () => {
      unsubscribeParking();
      unsubscribeBuzzer();
    };
  }, []);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const dataReady = dbData !== null;
  const groundSlots = dbData?.slots?.ground || {};
  const topSlots = dbData?.slots?.top || {};
  const gates = dbData?.gates || {};
  const control = dbData?.control || {};
  const rfidState = dbData?.rfid || {};
  const camera = dbData?.camera || {};

  const buzzerActive = Boolean(control.buzzer);
  const buzzerMode = control.buzzerMode || "OFF";

  const safe = async (fn) => {
    try {
      setActionError("");
      await fn();
    } catch (err) {
      console.error(err);
      setActionError(err?.message || "Action failed");
    }
  };

  const rawIp = camera.ip || "";
  const cleanIp = rawIp.replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  const camPort = camera.port || 81;
  const rawPath = camera.path || "/stream";
  const camPath = rawPath.startsWith("/") ? rawPath : `/${rawPath}`;

  const streamBase = cleanIp ? `http://${cleanIp}:${camPort}${camPath}` : "";
  const streamSrc = streamBase
    ? `${streamBase}${streamBase.includes("?") ? "&" : "?"}_=${streamNonce}`
    : "";
  const mixedContent =
    typeof window !== "undefined" &&
    window.location.protocol === "https:" &&
    streamBase.startsWith("http:");

  useEffect(() => {
    setStreamStatus("connecting");
    setRetryCount(0);
    setStreamNonce((n) => n + 1);
  }, [streamBase]);

  useEffect(() => {
    if (streamStatus !== "error" || !wantStream || retryCount >= MAX_STREAM_RETRIES) return undefined;
    const timer = setTimeout(() => {
      setRetryCount((c) => c + 1);
      setStreamNonce((n) => n + 1);
      setStreamStatus("connecting");
    }, STREAM_RETRY_DELAY_MS);
    return () => clearTimeout(timer);
  }, [streamStatus, wantStream, retryCount]);

  const retryNow = () => {
    setWantStream(true);
    setRetryCount(0);
    setStreamNonce((n) => n + 1);
    setStreamStatus("connecting");
  };

  const toggleStream = () => {
    if (wantStream) {
      setWantStream(false);
    } else {
      retryNow();
    }
  };

  useEffect(() => {
    const onChange = () => setIsFs(document.fullscreenElement === frameRef.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  const toggleFullscreen = () => {
    if (document.fullscreenElement) {
      document.exitFullscreen?.();
    } else {
      frameRef.current?.requestFullscreen?.().catch(() => {});
    }
  };

  const openDrawer = () => {
    setDraft({ ip: cleanIp, port: String(camPort), path: camPath });
    setDrawerOpen((v) => !v);
  };

  const saveCamera = async () => {
    const port = Number(draft.port);
    const sanitizedIp = draft.ip.trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "");
    const sanitizedPath = draft.path.trim().startsWith("/") ? draft.path.trim() : `/${draft.path.trim()}`;

    if (!sanitizedIp) {
      setActionError("Enter the ESP32-CAM IP address.");
      return;
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      setActionError("Port must be a number between 1 and 65535.");
      return;
    }
    setSavingCfg(true);
    await safe(() => updateCameraConfig(sanitizedIp, port, sanitizedPath));
    setSavingCfg(false);
    setDrawerOpen(false);
  };

  const streamBadge = !wantStream
    ? { label: "PAUSED", cls: "bg-[#1a233d] border-[#232f4e] text-slate-300", dot: "bg-slate-500" }
    : streamStatus === "live"
    ? { label: "LIVE", cls: "bg-emerald-950/80 border-emerald-600/70 text-emerald-300", dot: "bg-emerald-400 animate-pulse" }
    : streamStatus === "connecting"
    ? { label: "CONNECTING", cls: "bg-amber-950/80 border-amber-800/70 text-amber-300", dot: "bg-amber-400 animate-ping" }
    : { label: "OFFLINE", cls: "bg-rose-950/80 border-rose-800/80 text-rose-300", dot: "bg-rose-400" };

  const handleGate = async (gateKey, action) => {
    setBusyGate(gateKey);
    await safe(() => toggleGate(gateKey, action === "release" ? "CLOSED" : action));
    setBusyGate("");
  };

  const groundTaken = GROUND_IDS.filter((id) => groundSlots[id]?.occupied).length;
  const exitGate = gates.exit || {};
  let exitTimerLabel = "Armed (Auto 5s)";
  if (exitGate.state === "OPEN") {
    exitTimerLabel = exitGate.manualOverride ? "Held Open" : "Auto-closing (5s)";
  }

  const rfidStatus = String(rfidState.status || "IDLE").toUpperCase();
  const rfidTone = /GRANT|OK|AUTH|VALID|SUCCESS|SCANNED/.test(rfidStatus) && !/INVALID|DENIED/.test(rfidStatus)
    ? "bg-emerald-950/80 border-emerald-700/60 text-emerald-300"
    : /DENY|DENIED|INVALID|UNKNOWN|FAIL|ERROR/.test(rfidStatus)
    ? "bg-rose-950/80 border-rose-800/70 text-rose-300"
    : "bg-[#1a233d] border-[#232f4e] text-slate-300";

  const tracked = TOP_IDS.map((id) => ({ id, ...(topSlots[id] || {}) }))
    .filter((s) => s.reserved || s.occupied)
    .map((s) => {
      const hours = Number(s.durationHours ?? s.duration) || 1;
      const start = Number(s.reservedAt ?? s.bookedAt) || 0;
      const endsAt = start ? start + hours * HOUR_MS : null;
      const expired = endsAt !== null && now > endsAt;
      return {
        ...s,
        hours,
        elapsed: start ? now - start : null,
        remaining: endsAt !== null ? endsAt - now : null,
        expired,
        overstay: expired && Boolean(s.occupied),
      };
    });
  const overstayCount = tracked.filter((s) => s.overstay).length;

  const fireBuzzer = (mode, autoStopMs) =>
    safe(async () => {
      await toggleBuzzer(true, mode);
      await triggerManualBuzzer();
      if (autoStopMs) {
        setTimeout(() => {
          toggleBuzzer(false).catch(() => {});
        }, autoStopMs);
      }
    });

  const handleForceRelease = (slotId) =>
    safe(async () => {
      await checkoutSlot(slotId);
    });

  const handleSignOut = () => safe(() => signOut(auth));

  const stats = [
    { label: "Ground Free", value: `${GROUND_IDS.length - groundTaken}/${GROUND_IDS.length}`, tone: "text-emerald-400" },
    { label: "Top Reserved", value: `${TOP_IDS.filter((id) => topSlots[id]?.reserved).length}/${TOP_IDS.length}`, tone: "text-amber-400" },
    { label: "Top Occupied", value: `${TOP_IDS.filter((id) => topSlots[id]?.occupied).length}/${TOP_IDS.length}`, tone: "text-sky-400" },
    { label: "Overstays", value: overstayCount, tone: overstayCount ? "text-rose-400 font-extrabold" : "text-slate-300" },
  ];

  return (
    <div className="min-h-screen bg-[#070b14] text-slate-100 flex flex-col justify-between">
      {/* ---------- Header ---------- */}
      <header className="sticky top-0 z-40 bg-[#0a0f1d]/90 backdrop-blur-md border-b border-[#232f4e] px-4 sm:px-6 py-3">
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-xl bg-blue-600/20 border border-blue-500/40 flex items-center justify-center font-extrabold text-blue-400 text-sm">
              S.
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-sm sm:text-base font-bold text-white tracking-tight">Slotify Control</h1>
                <span className="text-[10px] uppercase tracking-wider text-rose-300 font-bold bg-rose-950/70 border border-rose-800/60 px-2 py-0.5 rounded-md">
                  Admin
                </span>
              </div>
              <p className="text-[11px] text-slate-400 hidden sm:block">ESP32 + STM32 Hardware Telemetry</p>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-2.5">
            <button
              onClick={() => navigate("/customer/grid")}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-[#11182c] hover:bg-[#1a233d] border border-[#232f4e] text-sky-400 hover:text-sky-300 transition active:scale-95 cursor-pointer"
            >
              Driver App →
            </button>

            <button
              onClick={handleSignOut}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-rose-950/60 hover:bg-rose-900/60 border border-rose-800 text-rose-200 transition active:scale-95 cursor-pointer shrink-0"
            >
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      {/* ---------- Main ---------- */}
      <main className="max-w-6xl w-full mx-auto px-4 sm:px-6 py-5 sm:py-6 space-y-6 flex-1 pb-28 md:pb-10">
        {/* Desktop Tabs */}
        <nav className="hidden md:flex items-center gap-1.5 p-1.5 rounded-2xl bg-[#11182c] border border-[#232f4e] w-fit">
          {TABS.map(({ id, label, Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                onClick={() => navigate(`/admin/${id}`)}
                className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs lg:text-sm font-semibold cursor-pointer transition ${
                  active
                    ? "bg-[#2563eb] text-white shadow-[0_0_20px_-2px_rgba(59,130,246,0.6)]"
                    : "text-slate-400 hover:text-slate-100 hover:bg-[#1a233d]"
                }`}
              >
                <Icon />
                {label}
                {id === "overstay" && overstayCount > 0 && (
                  <span className="ml-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center">
                    {overstayCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {actionError && (
          <div
            role="alert"
            className="flex items-start justify-between gap-3 text-xs text-rose-300 bg-[#4c0519]/70 border border-rose-800/80 rounded-xl px-4 py-3 shadow-lg"
          >
            <span>{actionError}</span>
            <button onClick={() => setActionError("")} className="text-rose-300 hover:text-white cursor-pointer font-bold">
              ✕
            </button>
          </div>
        )}

        {!dataReady && (
          <div className="text-center py-20 text-slate-500 text-sm animate-pulse">Connecting to Firebase RTDB...</div>
        )}

        {/* Tab 1: Surveillance */}
        {dataReady && activeTab === "camera" && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className={`${cardClass} p-4 sm:p-5 lg:col-span-2 space-y-4`}>
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-sm font-bold text-white">ESP32-CAM Live Stream</h2>
                  <p className="text-[11px] text-slate-400 font-mono mt-0.5 truncate">
                    {streamBase || "No camera IP configured"}
                  </p>
                </div>
                <span className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[10px] font-bold shrink-0 ${streamBadge.cls}`}>
                  <span className={`inline-block h-2 w-2 rounded-full ${streamBadge.dot}`} />
                  {streamBadge.label}
                </span>
              </div>

              <div
                ref={frameRef}
                className={`relative bg-[#05080f] overflow-hidden ${
                  isFs ? "" : "w-full aspect-video rounded-xl border border-[#232f4e]"
                }`}
              >
                {wantStream && streamSrc && (
                  <img
                    key={streamNonce}
                    src={streamSrc}
                    alt="ESP32 CAM"
                    className={`absolute inset-0 w-full h-full object-contain ${
                      streamStatus === "live" ? "opacity-100" : "opacity-0"
                    }`}
                    onLoad={() => {
                      setStreamStatus("live");
                      setRetryCount(0);
                    }}
                    onError={() => setStreamStatus("error")}
                  />
                )}

                {(!wantStream || streamStatus !== "live" || !streamSrc) && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-center px-6">
                    <p className="text-xs text-slate-400 max-w-xs">
                      {!streamSrc
                        ? "Open Camera Config below to set the ESP32-CAM local IP."
                        : !wantStream
                        ? "Video stream paused."
                        : streamStatus === "connecting"
                        ? "Connecting to MJPEG stream..."
                        : "Stream unreachable. Verify ESP32-CAM power & Wi-Fi."}
                    </p>
                    {streamSrc && (
                      <button
                        onClick={retryNow}
                        className="px-4 py-2 text-xs font-semibold rounded-xl bg-[#2563eb] hover:bg-[#3b82f6] text-white transition cursor-pointer"
                      >
                        Reconnect Stream
                      </button>
                    )}
                  </div>
                )}

                <button
                  onClick={toggleFullscreen}
                  className="absolute bottom-3 right-3 h-8 w-8 flex items-center justify-center rounded-lg bg-[#0a0f1d]/80 backdrop-blur border border-[#232f4e] text-slate-200 hover:text-white cursor-pointer"
                  aria-label="Fullscreen"
                >
                  <FullscreenIcon exit={isFs} />
                </button>
              </div>

              {mixedContent && (
                <p className="text-[11px] text-amber-300 bg-[#451a03]/50 border border-amber-800/60 rounded-xl p-3">
                  Note: Browsers block HTTP local streams on HTTPS domains. Run locally over HTTP to view live video.
                </p>
              )}

              <div className="flex gap-2.5">
                <button
                  onClick={toggleStream}
                  className="flex-1 sm:flex-none px-4 py-2 bg-[#1a233d] hover:bg-[#232f4e] border border-[#232f4e] text-slate-100 text-xs font-semibold rounded-xl transition cursor-pointer"
                >
                  {wantStream ? "Pause Stream" : "Resume Stream"}
                </button>
                <button
                  onClick={openDrawer}
                  className="flex-1 sm:flex-none px-4 py-2 bg-[#1a233d] hover:bg-[#232f4e] border border-[#232f4e] text-slate-100 text-xs font-semibold rounded-xl transition cursor-pointer"
                >
                  {drawerOpen ? "Hide Config" : "Camera Config"}
                </button>
              </div>
            </div>

            <div className="space-y-4">
              {drawerOpen ? (
                <div className={`${cardClass} p-4 sm:p-5 space-y-3`}>
                  <h3 className="text-sm font-bold text-white">Camera Stream Settings</h3>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">ESP32-CAM IP Address</label>
                    <input
                      className={inputClass}
                      value={draft.ip}
                      onChange={(e) => setDraft({ ...draft, ip: e.target.value })}
                      placeholder="Camera IP or hostname"
                    />
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div className="col-span-1">
                      <label className="block text-[11px] text-slate-400 mb-1">Port</label>
                      <input
                        className={inputClass}
                        value={draft.port}
                        onChange={(e) => setDraft({ ...draft, port: e.target.value })}
                        placeholder="81"
                      />
                    </div>
                    <div className="col-span-2">
                      <label className="block text-[11px] text-slate-400 mb-1">Stream Path</label>
                      <input
                        className={inputClass}
                        value={draft.path}
                        onChange={(e) => setDraft({ ...draft, path: e.target.value })}
                        placeholder="/stream"
                      />
                    </div>
                  </div>
                  <button
                    onClick={saveCamera}
                    disabled={savingCfg}
                    className="w-full py-2.5 bg-[#2563eb] hover:bg-[#3b82f6] text-white text-xs font-bold rounded-xl transition disabled:opacity-50 cursor-pointer"
                  >
                    {savingCfg ? "Saving..." : "Save Configuration"}
                  </button>
                </div>
              ) : (
                <div className={`${cardClass} p-4 sm:p-5 space-y-2.5`}>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-1">Stream Endpoint</h3>
                  <InfoRow label="IP Host"><span className="font-mono text-xs">{cleanIp || "—"}</span></InfoRow>
                  <InfoRow label="Port"><span className="font-mono text-xs">{camPort}</span></InfoRow>
                  <InfoRow label="Endpoint"><span className="font-mono text-xs">{camPath}</span></InfoRow>
                </div>
              )}

              <div className={`${cardClass} p-4 sm:p-5 space-y-2.5`}>
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">Latest RFID Scan</h3>
                  <span className={`px-2 py-0.5 rounded border text-[10px] font-bold ${rfidTone}`}>
                    {rfidStatus}
                  </span>
                </div>
                <InfoRow label="Card UID">
                  <span className="font-mono text-xs text-amber-300 font-semibold">{rfidState.lastScannedUid || "—"}</span>
                </InfoRow>
                <InfoRow label="Matched Plate">
                  <span className="font-mono text-xs text-sky-400">{rfidState.lastScannedPlate || "—"}</span>
                </InfoRow>
                <InfoRow label="Target Bay">
                  <span className="font-mono text-xs">{rfidState.checkoutSlot || "—"}</span>
                </InfoRow>
                <InfoRow label="Scanned At">
                  <span className="font-mono text-xs text-slate-400">{formatSmartTimestamp(rfidState.timestamp)}</span>
                </InfoRow>
              </div>
            </div>
          </div>
        )}

        {/* Tab 2: Gates */}
        {dataReady && activeTab === "gates" && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
            {GATES.map(({ key, title, sub }) => (
              <GateCard
                key={key}
                title={title}
                sub={sub}
                gate={gates[key]}
                busy={busyGate === key}
                onOpen={() => handleGate(key, "OPEN")}
                onClose={() => handleGate(key, "CLOSED")}
                onRelease={() => handleGate(key, "release")}
              >
                {key === "entry" && (
                  <InfoRow label="Ground Bays">
                    <span className="font-mono text-xs">{groundTaken}/{GROUND_IDS.length} Occupied</span>
                  </InfoRow>
                )}
                {key === "exit" && <InfoRow label="Auto-Close">{exitTimerLabel}</InfoRow>}
                {key === "reserved" && (
                  <InfoRow label="Last RFID Auth">
                    <span className={`px-2 py-0.5 rounded border text-[10px] font-bold ${rfidTone}`}>
                      {rfidStatus}
                    </span>
                  </InfoRow>
                )}
              </GateCard>
            ))}
          </div>
        )}

        {/* Tab 3: Alarms */}
        {dataReady && activeTab === "overstay" && (
          <div className="grid grid-cols-1 lg:grid-cols-5 gap-5">
            <div className="lg:col-span-2 space-y-5">
              <div className={`${cardClass} p-5 space-y-4`}>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-white">Hardware Piezo Buzzer</h3>
                    <p className="text-[11px] text-slate-400 mt-0.5">Trigger alert pattern on ESP32 (GPIO 27)</p>
                  </div>
                  <span className={`px-2.5 py-0.5 rounded-full border text-[10px] font-bold ${buzzerActive ? "bg-rose-950/80 text-rose-300 border-rose-800 animate-pulse" : "bg-slate-900 border-slate-700 text-slate-400"}`}>
                    {buzzerActive ? buzzerMode : "IDLE"}
                  </span>
                </div>

                <button
                  onClick={() => (buzzerActive ? safe(() => toggleBuzzer(false)) : fireBuzzer("ON", 2000))}
                  className={`w-full py-3 rounded-xl text-xs font-bold transition active:scale-[0.98] cursor-pointer ${
                    buzzerActive
                      ? "bg-rose-600 hover:bg-rose-500 text-white shadow-lg shadow-rose-600/30"
                      : "bg-rose-950/50 hover:bg-rose-900/60 border border-rose-800 text-rose-200"
                  }`}
                >
                  {buzzerActive ? "SILENCE ALARM" : "PING HARDWARE BUZZER"}
                </button>

                <div className="grid grid-cols-3 gap-2 pt-1">
                  <button onClick={() => fireBuzzer("SUCCESS", 1000)} className="py-2 text-[11px] font-semibold bg-emerald-950/40 hover:bg-emerald-950/70 border border-emerald-800/60 text-emerald-300 rounded-xl cursor-pointer transition">
                    Chirp
                  </button>
                  <button onClick={() => fireBuzzer("ERROR", 1500)} className="py-2 text-[11px] font-semibold bg-amber-950/40 hover:bg-amber-950/70 border border-amber-800/60 text-amber-300 rounded-xl cursor-pointer transition">
                    Warn
                  </button>
                  <button onClick={() => fireBuzzer("OVERSTAY", 3000)} className="py-2 text-[11px] font-semibold bg-rose-950/40 hover:bg-rose-950/70 border border-rose-800/60 text-rose-300 rounded-xl cursor-pointer transition">
                    Siren
                  </button>
                </div>
              </div>

              <div className={`${cardClass} p-5 space-y-3`}>
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-1">Latest MCU Telemetry Log</h3>
                <InfoRow label="Event Type">
                  <span className="font-mono text-[11px] text-sky-300 bg-sky-950/50 px-2 py-0.5 rounded border border-sky-800/60">
                    {buzzerAlert?.lastAlert || "IDLE"}
                  </span>
                </InfoRow>
                <InfoRow label="Payload">
                  <span className="font-mono text-xs text-slate-200">{buzzerAlert?.details || "—"}</span>
                </InfoRow>
                <InfoRow label="Timestamp">
                  <span className="font-mono text-xs text-slate-400">
                    {formatSmartTimestamp(buzzerAlert?.timestamp)}
                  </span>
                </InfoRow>
              </div>
            </div>

            <div className={`${cardClass} p-5 lg:col-span-3 space-y-3.5`}>
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-white">Top Deck Reservations & Overstays</h3>
                {overstayCount > 0 && (
                  <span className="text-xs font-bold text-rose-300 bg-rose-950 border border-rose-800 px-2.5 py-0.5 rounded-full animate-pulse">
                    {overstayCount} Overstay{overstayCount > 1 ? "s" : ""}
                  </span>
                )}
              </div>

              {tracked.length === 0 ? (
                <div className="text-center py-12 text-xs text-slate-500">No active reservations or occupied top-deck bays.</div>
              ) : (
                <div className="space-y-3">
                  {tracked.map((s) => (
                    <div key={s.id} className={`p-3.5 rounded-xl border text-xs flex flex-col gap-2.5 ${s.overstay ? "bg-rose-950/30 border-rose-700/60" : "bg-[#1a233d]/60 border-[#232f4e]"}`}>
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <span className="font-mono font-bold text-white text-sm">{s.id} — {s.plate || "Walk-In"}</span>
                          <span className="block font-mono text-[11px] text-amber-300 mt-0.5">RFID: {s.rfid || "None"}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${s.overstay ? "bg-rose-600 text-white animate-pulse" : s.occupied ? "bg-emerald-950/80 border border-emerald-700 text-emerald-300" : "bg-amber-950/80 border border-amber-700 text-amber-300"}`}>
                            {s.overstay ? "OVERSTAY" : s.occupied ? "OCCUPIED" : "RESERVED"}
                          </span>
                          <button
                            onClick={() => handleForceRelease(s.id)}
                            className="px-2 py-1 rounded-lg bg-rose-950/70 hover:bg-rose-900 border border-rose-800/70 text-rose-200 text-[10px] font-semibold cursor-pointer"
                          >
                            Clear
                          </button>
                        </div>
                      </div>
                      <div className="grid grid-cols-3 gap-2 text-[11px] text-slate-400 border-t border-[#232f4e] pt-2">
                        <div>Elapsed: <span className="font-mono text-slate-200">{s.elapsed ? formatHMS(s.elapsed) : "—"}</span></div>
                        <div>Booked: <span className="font-mono text-slate-200">{s.hours}h</span></div>
                        <div>{s.expired ? "Over:" : "Left:"} <span className="font-mono text-slate-200">{s.remaining ? formatHMS(Math.abs(s.remaining)) : "—"}</span></div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Tab 4: Slots Overview */}
        {dataReady && activeTab === "slots" && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
              {stats.map((st) => (
                <div key={st.label} className={`${cardClass} p-4`}>
                  <span className="block text-[10px] sm:text-[11px] uppercase tracking-wider text-slate-400 font-semibold">{st.label}</span>
                  <span className={`block text-xl sm:text-2xl font-bold font-mono mt-1 ${st.tone}`}>{st.value}</span>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <section className={`${cardClass} p-4 sm:p-5`}>
                <h2 className="text-xs uppercase tracking-wider text-slate-400 font-bold mb-3">Ground Floor — General (STM32 PB0, PB1, PB10)</h2>
                <div className="grid grid-cols-3 gap-2.5">
                  {GROUND_IDS.map((id) => (
                    <SlotTile key={id} id={id} floor="ground" status={groundSlots[id]?.occupied ? "occupied" : "vacant"} />
                  ))}
                </div>
              </section>

              <section className={`${cardClass} p-4 sm:p-5`}>
                <h2 className="text-xs uppercase tracking-wider text-slate-400 font-bold mb-3">Top Floor — Reserved (STM32 PB11–PB14)</h2>
                <div className="grid grid-cols-2 gap-2.5">
                  {TOP_IDS.map((id) => {
                    const s = topSlots[id];
                    return (
                      <SlotTile
                        key={id}
                        id={id}
                        floor="top"
                        status={s?.occupied ? "occupied" : s?.reserved ? "reserved" : "vacant"}
                        plate={s?.plate}
                      />
                    );
                  })}
                </div>
              </section>
            </div>
          </div>
        )}
      </main>

      {/* ---------- Mobile Bottom Navigation ---------- */}
      <nav
        className="md:hidden fixed bottom-0 inset-x-0 z-50 border-t border-[#232f4e] bg-[#0a0f1d]/95 backdrop-blur-xl pb-[env(safe-area-inset-bottom)]"
        aria-label="Admin Tabs"
      >
        <div className="grid grid-cols-4 h-14 items-center">
          {TABS.map(({ id, short, Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                onClick={() => navigate(`/admin/${id}`)}
                className={`flex flex-col items-center justify-center gap-1 h-full text-[10px] font-semibold transition cursor-pointer ${
                  active ? "text-[#60a5fa]" : "text-slate-400 hover:text-slate-200"
                }`}
              >
                <div className="relative">
                  <Icon />
                  {id === "overstay" && overstayCount > 0 && (
                    <span className="absolute -top-1 -right-2 min-w-[12px] h-[12px] px-0.5 rounded-full bg-rose-500 text-white text-[8px] font-bold flex items-center justify-center">
                      {overstayCount}
                    </span>
                  )}
                </div>
                <span>{short}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}