import React, { useState, useEffect, useRef } from "react";
import { signOut } from "firebase/auth";
import { auth } from "../config/firebase";
import { useParams, useNavigate, useSearchParams } from "react-router-dom";
import {
  subscribeToParking,
  reserveSlot,
  checkoutSlot,
} from "../services/parkingService";
import { Shell, Card, Button, Input } from "../components/UI";
import SlotTile from "../components/SlotTile";
import RouteMap from "../components/RouteMap";

const GROUND_IDS = ["G1", "G2", "G3"];
const TOP_IDS = ["R1", "R2", "R3", "R4"];
const HOUR_MS = 3600000;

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

const GridIcon = () => (
  <svg {...iconProps}>
    <rect x="3" y="3" width="7.5" height="7.5" rx="1.8" />
    <rect x="13.5" y="3" width="7.5" height="7.5" rx="1.8" />
    <rect x="3" y="13.5" width="7.5" height="7.5" rx="1.8" />
    <rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.8" />
  </svg>
);

const ReserveIcon = () => (
  <svg {...iconProps}>
    <rect x="3.5" y="4.5" width="17" height="16" rx="2.5" />
    <path d="M8 2.8v3.4M16 2.8v3.4M3.5 9.5h17M12 13v4.5M9.75 15.25h4.5" />
  </svg>
);

const TicketIcon = () => (
  <svg {...iconProps}>
    <path d="M4 8.5V6.5A1.5 1.5 0 0 1 5.5 5h13A1.5 1.5 0 0 1 20 6.5v2a2.5 2.5 0 0 0 0 5v2a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 15.5v-2a2.5 2.5 0 0 0 0-5Z" />
    <path d="M14.5 5v14" strokeDasharray="2 2.4" />
  </svg>
);

const TABS = [
  { id: "grid", label: "Live Slots", icon: GridIcon },
  { id: "reserve", label: "Reserve Bay", icon: ReserveIcon },
  { id: "ticket", label: "My Ticket", icon: TicketIcon },
];

const pad = (n) => String(n).padStart(2, "0");
const formatDuration = (ms) => {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
};

const storageKey = (uid) => `slotify:mySlot:${uid || "guest"}`;
const readStoredSlot = (uid) => {
  try {
    return window.localStorage.getItem(storageKey(uid)) || "";
  } catch {
    return "";
  }
};
const writeStoredSlot = (uid, slotId) => {
  try {
    if (slotId) window.localStorage.setItem(storageKey(uid), slotId);
    else window.localStorage.removeItem(storageKey(uid));
  } catch {
    /* ignore */
  }
};

const labelClass = "block text-xs font-semibold text-slate-400 mb-1.5";

export default function CustomerDashboard({ user, isAdmin }) {
  const { tab } = useParams();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const activeTab = TABS.some((t) => t.id === tab) ? tab : "grid";

  const [dbData, setDbData] = useState(null);
  const [syncError, setSyncError] = useState("");
  const [plate, setPlate] = useState("");
  const [rfid, setRfid] = useState("");
  const [selectedSlot, setSelectedSlot] = useState("R1");
  const [duration, setDuration] = useState(1);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isCheckingOut, setIsCheckingOut] = useState(false);
  const [formError, setFormError] = useState("");
  const [mySlotId, setMySlotId] = useState(() => readStoredSlot(user?.uid));
  const [now, setNow] = useState(() => Date.now());
  const [toastOpen, setToastOpen] = useState(false);
  const firstScanKeyRef = useRef(null);

  useEffect(() => {
    const unsubscribe = subscribeToParking(setDbData, [], () => setSyncError("Could not read the parking database."));
    return () => unsubscribe();
  }, []);

  const dataReady = dbData !== null;
  const groundSlots = dbData?.slots?.ground || {};
  const topSlots = dbData?.slots?.top || {};
  const rfidState = dbData?.rfid || {};
  const gates = dbData?.gates || {};
  const control = dbData?.control || {};

  const buzzerActive = Boolean(control.buzzer);

  const freeGround = GROUND_IDS.filter((id) => !groundSlots[id]?.occupied).length;
  const availableTop = TOP_IDS.filter((id) => !topSlots[id]?.reserved && !topSlots[id]?.occupied);
  const availableTopKey = availableTop.join(",");

  const isBooked = (slot) => Boolean(slot?.reserved && slot.ownerUid === user.uid);
  const activeSlotId =
    (mySlotId && TOP_IDS.includes(mySlotId) && isBooked(topSlots[mySlotId]) ? mySlotId : null) ||
    TOP_IDS.find((id) => isBooked(topSlots[id])) ||
    null;
  const activeBooking = activeSlotId ? topSlots[activeSlotId] : null;

  const slotFromUrl = activeTab === "reserve" ? searchParams.get("slot") : null;
  useEffect(() => {
    if (!dataReady) return;
    if (slotFromUrl && availableTop.includes(slotFromUrl)) {
      setSelectedSlot(slotFromUrl);
      return;
    }
    if (!availableTop.includes(selectedSlot)) {
      setSelectedSlot(availableTop[0] || "");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataReady, availableTopKey, slotFromUrl]);

  const goReserve = (id) => navigate(`/customer/reserve?slot=${id}`);

  const hasBooking = Boolean(activeBooking);
  useEffect(() => {
    if (activeTab !== "ticket" || !hasBooking) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [activeTab, hasBooking]);

  const scanPlate = rfidState?.lastScannedPlate || "";
  const scanUid = rfidState?.lastScannedUid || "";
  const scanKey = `${scanPlate}|${scanUid}|${rfidState?.timestamp || 0}`;
  const validScan = Boolean(activeBooking?.rfid && scanUid.replace(/\s/g, "") === activeBooking.rfid.replace(/\s/g, "") && rfidState?.status === "GRANTED");

  useEffect(() => {
    if (!dataReady) return undefined;
    if (firstScanKeyRef.current === null) {
      firstScanKeyRef.current = scanKey;
      return undefined;
    }
    if (scanKey === firstScanKeyRef.current) return undefined;
    firstScanKeyRef.current = scanKey;
    if (!validScan) return undefined;
    setToastOpen(true);
    const timer = setTimeout(() => setToastOpen(false), 7000);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scanKey, dataReady]);

  const handleBooking = async (e) => {
    e.preventDefault();
    setFormError("");
    if (!plate.trim() || !rfid.trim() || !selectedSlot) {
      setFormError("Enter vehicle plate, RFID UID, and choose an open bay.");
      return;
    }
    setIsSubmitting(true);
    try {
      await reserveSlot(selectedSlot, plate, rfid, duration);
      writeStoredSlot(user?.uid, selectedSlot);
      setMySlotId(selectedSlot);
      setPlate("");
      setRfid("");
      navigate("/customer/ticket");
    } catch (err) {
      console.error(err);
      setFormError(err?.message || "Booking failed.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleManualCheckout = async () => {
    if (!activeSlotId) return;
    setIsCheckingOut(true);
    try {
      await checkoutSlot(activeSlotId);
      writeStoredSlot(user?.uid, "");
      setMySlotId("");
      navigate("/customer/grid");
    } catch (err) {
      console.error(err);
    } finally {
      setIsCheckingOut(false);
    }
  };

  const handleSignOut = () => signOut(auth).catch((error) => setFormError(error.message));

  const durationHours = Number(activeBooking?.durationHours ?? activeBooking?.duration) || 1;
  const reservedAt = Number(activeBooking?.reservedAt ?? activeBooking?.bookedAt) || 0;
  const endsAt = reservedAt ? reservedAt + durationHours * HOUR_MS : null;
  const remainingMs = endsAt ? endsAt - now : null;
  const expired = remainingMs !== null && remainingMs <= 0;
  const parked = Boolean(activeBooking?.occupied);

  let ticketStatus = { label: "Reserved — Awaiting Arrival", tone: "amber" };
  if (parked && expired) ticketStatus = { label: "Overstay Alert", tone: "rose" };
  else if (parked) ticketStatus = { label: "Vehicle Parked", tone: "emerald" };
  else if (expired) ticketStatus = { label: "Reservation Expired", tone: "slate" };

  const toneClass = {
    amber: "text-amber-300 bg-amber-950/80 border-amber-700/80",
    emerald: "text-emerald-300 bg-emerald-950/80 border-emerald-700/80",
    rose: "text-rose-300 bg-rose-950/80 border-rose-700/80",
    slate: "text-slate-300 bg-[#1a233d] border-[#232f4e]",
  }[ticketStatus.tone];

  return (
    <Shell
      title="Slotify Driver"
      subtitle="Smart Multi-Deck Parking"
      onLogout={handleSignOut}
      tabs={TABS}
      tab={activeTab}
      setTab={(id) => navigate(`/customer/${id}`)}
    >
      <div className="w-full flex items-center justify-between bg-[#11182c]/70 border border-[#232f4e] rounded-2xl px-4 py-2.5">
        <div className="flex items-center gap-2 text-xs">
          <span className="inline-block h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
          <span className="text-slate-300 font-medium">
            Total Available: <strong className="text-white font-mono">{freeGround + availableTop.length}/7</strong>
          </span>
        </div>
        {isAdmin && (
          <Button variant="secondary" onClick={() => navigate("/admin/camera")} className="h-8 px-3 text-[11px]">
            Admin Panel →
          </Button>
        )}
      </div>

      {!dataReady && (
        <div className="text-center py-20 text-slate-500 text-sm animate-pulse">{syncError || "Syncing live parking sensors..."}</div>
      )}

      {/* Tab 1: Live Slots */}
      {dataReady && activeTab === "grid" && (
        <div className="space-y-5">
          {/* Gate Barrier Status Bar */}
          <Card className="p-4 grid grid-cols-3 gap-2 bg-[#0a0f1d]/60">
            <div className="text-center border-r border-[#232f4e] pr-2">
              <span className="block text-[10px] text-slate-400 uppercase tracking-wider mb-1">Entry Gate</span>
              <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold border ${gates.entry?.state === "OPEN" ? "bg-emerald-950/80 border-emerald-700 text-emerald-300" : "bg-[#1a233d] border-[#232f4e] text-slate-300"}`}>
                {gates.entry?.state || "CLOSED"}
              </span>
            </div>
            <div className="text-center border-r border-[#232f4e] px-2">
              <span className="block text-[10px] text-slate-400 uppercase tracking-wider mb-1">VIP Ramp</span>
              <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold border ${gates.reserved?.state === "OPEN" ? "bg-emerald-950/80 border-emerald-700 text-emerald-300" : "bg-[#1a233d] border-[#232f4e] text-slate-300"}`}>
                {gates.reserved?.state || "CLOSED"}
              </span>
            </div>
            <div className="text-center pl-2">
              <span className="block text-[10px] text-slate-400 uppercase tracking-wider mb-1">Exit Gate</span>
              <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold border ${gates.exit?.state === "OPEN" ? "bg-emerald-950/80 border-emerald-700 text-emerald-300" : "bg-[#1a233d] border-[#232f4e] text-slate-300"}`}>
                {gates.exit?.state || "CLOSED"}
              </span>
            </div>
          </Card>

          <Card className="p-4 sm:p-5">
            <div className="flex items-center justify-between mb-3.5">
              <div>
                <h2 className="text-xs uppercase tracking-wider text-white font-bold">Ground Deck — Drive-In</h2>
                <p className="text-[11px] text-slate-400">Automatic IR beam entry</p>
              </div>
              <span className="text-xs font-mono font-bold px-2.5 py-1 rounded-full bg-emerald-950/80 border border-emerald-800 text-emerald-300">
                {freeGround}/{GROUND_IDS.length} Open
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2.5 sm:gap-4">
              {GROUND_IDS.map((id) => (
                <SlotTile key={id} id={id} floor="ground" status={groundSlots[id]?.occupied ? "occupied" : "vacant"} />
              ))}
            </div>
          </Card>

          <Card className="p-4 sm:p-5">
            <div className="flex items-center justify-between mb-3.5">
              <div>
                <h2 className="text-xs uppercase tracking-wider text-white font-bold">Top Deck — RFID Reserved</h2>
                <p className="text-[11px] text-slate-400">Tap an open bay below to pre-book with RFID</p>
              </div>
              <span className="text-xs font-mono font-bold px-2.5 py-1 rounded-full bg-[#1a233d] border border-[#232f4e] text-sky-300">
                {availableTop.length}/{TOP_IDS.length} Open
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-4">
              {TOP_IDS.map((id) => {
                const s = topSlots[id];
                const free = !s?.occupied && !s?.reserved;
                return (
                  <SlotTile
                    key={id}
                    id={id}
                    floor="top"
                    status={s?.occupied ? "occupied" : s?.reserved ? "reserved" : "vacant"}
                    plate={s?.ownerUid === user.uid ? s.plate : undefined}
                    onClick={free ? () => goReserve(id) : undefined}
                  />
                );
              })}
            </div>
          </Card>
        </div>
      )}

      {/* Tab 2: Reserve Bay */}
      {dataReady && activeTab === "reserve" && (
        <Card className="p-5 sm:p-6">
          <h2 className="text-base sm:text-lg font-bold text-white">Reserve Top Deck Bay</h2>
          <p className="text-xs text-slate-400 mt-1 mb-5">
            Link your license plate and RFID card UID. Scanning your card at the ramp will automatically raise the barrier.
          </p>

          <form onSubmit={handleBooking} className="space-y-4">
            <div>
              <label className={labelClass}>Vehicle License Plate</label>
              <Input
                type="text"
                required
                value={plate}
                onChange={(e) => setPlate(e.target.value.toUpperCase())}
                placeholder="KL-47-E-1001"
                className="uppercase tracking-wider font-mono"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-semibold text-slate-400">RFID Card UID</label>
                {scanUid && (
                  <button
                    type="button"
                    onClick={() => setRfid(scanUid)}
                    className="text-[11px] font-mono font-semibold text-sky-400 hover:text-sky-300 bg-sky-950/50 border border-sky-800/60 px-2 py-0.5 rounded-lg cursor-pointer transition"
                  >
                    + Use Last Scanned ({scanUid})
                  </button>
                )}
              </div>
              <Input
                type="text"
                required
                value={rfid}
                onChange={(e) => setRfid(e.target.value.toUpperCase())}
                placeholder="Tap card on reader or enter e.g. A1 B2 C3 D4"
                className="uppercase tracking-wider font-mono"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={labelClass}>Select Bay</label>
                <select
                  value={selectedSlot}
                  onChange={(e) => setSelectedSlot(e.target.value)}
                  className="w-full h-12 px-4 rounded-xl bg-[#1a233d] border border-[#232f4e] text-slate-100 text-sm focus:outline-none focus:border-[#3b82f6] focus:ring-2 focus:ring-[#3b82f6]/25 transition"
                >
                  {availableTop.length === 0 && <option value="">No Bays Open</option>}
                  {TOP_IDS.map((id) => {
                    const taken = topSlots[id]?.reserved || topSlots[id]?.occupied;
                    return (
                      <option key={id} value={id} disabled={taken}>
                        Bay {id} {taken ? "(Unavailable)" : "(Available)"}
                      </option>
                    );
                  })}
                </select>
              </div>

              <div>
                <label className={labelClass}>Booking Duration</label>
                <select
                  value={duration}
                  onChange={(e) => setDuration(Number(e.target.value))}
                  className="w-full h-12 px-4 rounded-xl bg-[#1a233d] border border-[#232f4e] text-slate-100 text-sm focus:outline-none focus:border-[#3b82f6] focus:ring-2 focus:ring-[#3b82f6]/25 transition"
                >
                  {[1, 2, 3, 4].map((h) => (
                    <option key={h} value={h}>
                      {h} {h === 1 ? "Hour" : "Hours"}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {formError && (
              <div className="text-xs text-rose-300 bg-rose-950/60 border border-rose-800/80 rounded-xl px-3.5 py-2.5">
                {formError}
              </div>
            )}

            <Button
              type="submit"
              variant="primary"
              disabled={isSubmitting || availableTop.length === 0}
              className="w-full mt-2"
            >
              {isSubmitting ? "Locking Bay..." : "Confirm & Activate RFID Pass"}
            </Button>
          </form>
        </Card>
      )}

      {/* Tab 3: My Ticket */}
      {dataReady && activeTab === "ticket" && (
        <div className="space-y-5">
          {activeBooking ? (
            <Card className="p-5 sm:p-6 space-y-5">
              {buzzerActive && parked && expired && (
                <div className="bg-rose-600/20 border border-rose-500/60 text-rose-300 px-4 py-3 rounded-xl animate-pulse text-center font-bold text-xs sm:text-sm">
                  OVERSTAY ALARM ACTIVE — PLEASE CHECK OUT
                </div>
              )}

              <div className="flex justify-between items-center pb-3.5 border-b border-dashed border-[#232f4e]">
                <div>
                  <h3 className="font-bold text-white text-base sm:text-lg">Active RFID Pass</h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Assigned Bay <span className="text-sky-400 font-bold">{activeSlotId}</span> • Top Deck
                  </p>
                </div>
                <span className="px-3 py-1 bg-[#1a233d] border border-blue-500/50 text-sky-400 text-xs rounded-full font-mono font-bold">
                  {activeBooking.plate}
                </span>
              </div>

              <div className={`rounded-xl border p-4 text-center ${parked && expired ? "bg-rose-950/40 border-rose-800" : "bg-[#0a0f1d] border-[#232f4e]"}`}>
                <span className="block text-[11px] uppercase tracking-wider text-slate-400 mb-1">
                  {expired ? (parked ? "Overstayed By" : "Reservation Expired") : "Remaining Time"}
                </span>
                <span className={`block font-mono text-3xl sm:text-4xl font-bold tabular-nums ${parked && expired ? "text-rose-400" : "text-white"}`}>
                  {remainingMs === null ? "--:--:--" : formatDuration(expired ? Math.abs(remainingMs) : remainingMs)}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="p-3 bg-[#1a233d] rounded-xl border border-[#232f4e]">
                  <span className="text-slate-400 block text-[11px]">Booked Duration</span>
                  <span className="text-white font-semibold">{durationHours}h</span>
                </div>
                <div className="p-3 bg-[#1a233d] rounded-xl border border-[#232f4e]">
                  <span className="text-slate-400 block text-[11px]">Authorized RFID UID</span>
                  <span className="text-amber-300 font-mono font-semibold truncate block">{activeBooking.rfid || "—"}</span>
                </div>
                <div className="col-span-2 p-3 bg-[#1a233d] rounded-xl border border-[#232f4e] flex items-center justify-between">
                  <span className="text-slate-400">Live Sensor Status</span>
                  <span className={`px-2.5 py-0.5 rounded-full border text-[11px] font-bold ${toneClass}`}>
                    {ticketStatus.label}
                  </span>
                </div>
              </div>

              <RouteMap targetSlot={activeSlotId} />

              <Button
                variant="danger"
                onClick={handleManualCheckout}
                disabled={isCheckingOut}
                className="w-full"
              >
                {isCheckingOut ? "Releasing Bay..." : "End Session & Release Bay"}
              </Button>
            </Card>
          ) : (
            <Card className="text-center py-14 px-4">
              <p className="text-slate-200 text-sm font-bold">No Active Reservation</p>
              <p className="text-slate-400 text-xs mt-1 mb-5">Reserve a top-deck bay to link your RFID card and view turn-by-turn deck navigation.</p>
              <Button onClick={() => navigate("/customer/reserve")}>
                Reserve a Bay Now
              </Button>
            </Card>
          )}
        </div>
      )}

      {/* Real-time RFID Scan Toast */}
      {toastOpen && validScan && (
        <div className="fixed left-4 right-4 bottom-20 md:bottom-6 z-50 max-w-sm mx-auto">
          <div className="flex items-center justify-between gap-3 bg-[#11182c]/95 backdrop-blur-md border border-emerald-500/60 rounded-2xl p-3.5 shadow-2xl">
            <div className="text-xs">
              <span className="text-emerald-400 font-bold block">✓ RFID Access Granted</span>
              <span className="text-slate-300 font-mono text-[11px]">
                {scanPlate} ({scanUid}) — Ramp Barrier Open
              </span>
            </div>
            <button onClick={() => setToastOpen(false)} className="text-slate-400 hover:text-white px-2 py-1 text-sm font-bold cursor-pointer">
              ✕
            </button>
          </div>
        </div>
      )}
    </Shell>
  );
}