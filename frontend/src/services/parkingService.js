import { ref, onValue, update, runTransaction } from "firebase/database";
import { auth, rtdb } from "../config/firebase";

const dbRef = (path) => ref(rtdb, path);

const VALID_GATES = ["entry", "exit", "reserved"];
const VALID_GATE_STATES = ["OPEN", "CLOSED", "CLOSE"];
const VALID_BUZZER_MODES = ["OFF", "ON", "SUCCESS", "ERROR", "OVERSTAY"];

const vacantTopSlot = () => ({
  reserved: false,
  plate: "",
  rfid: "",
  reservedAt: 0,
  durationHours: 1,
});

const defaultGate = () => ({
  state: "CLOSED",
  lastTriggered: 0,
  manualOverride: false,
});

const defaultBuzzerAlert = () => ({
  lastAlert: "IDLE",
  details: "System ready",
  timestamp: 0,
});

export const initialParkingData = {
  slots: {
    ground: {
      G1: { occupied: false },
      G2: { occupied: false },
      G3: { occupied: false },
    },
    top: {
      R1: { occupied: false, ...vacantTopSlot() },
      R2: { occupied: false, ...vacantTopSlot() },
      R3: { occupied: false, ...vacantTopSlot() },
      R4: { occupied: false, ...vacantTopSlot() },
    },
  },
  gates: {
    entry: defaultGate(),
    exit: defaultGate(),
    reserved: defaultGate(),
  },
  control: {
    buzzer: false,
    buzzerMode: "OFF",
  },
  alerts: {
    buzzer: defaultBuzzerAlert(),
  },
  camera: {
    ip: "",
    port: 81,
    path: "/stream",
  },
  rfid: {
    lastScannedPlate: "",
    lastScannedUid: "",
    checkoutSlot: "",
    status: "IDLE",
    timestamp: 0,
  },
};

export const subscribeToParking = (callback, extraPaths = [], onError = console.error) => {
  const paths = ["slots", "gates", "control", "rfid", ...extraPaths];
  const state = {};
  const subscriptions = paths.map((path) =>
    onValue(dbRef(path), (snapshot) => {
      state[path] = snapshot.val() || initialParkingData[path];
      if (paths.every((key) => Object.hasOwn(state, key))) callback({ ...state });
    }, onError)
  );
  return () => subscriptions.forEach((unsubscribe) => unsubscribe());
};

export const subscribeToBuzzerAlerts = (callback) => {
  return onValue(
    dbRef("alerts/buzzer"),
    (snapshot) => {
      callback(snapshot.val() || defaultBuzzerAlert());
    },
    (error) => {
      console.error("Buzzer alert subscription error:", error);
    }
  );
};

export const reserveSlot = async (slotId, plate, rfid, durationHours) => {
  if (!Object.keys(initialParkingData.slots.top).includes(slotId)) {
    throw new Error(`Invalid reserved bay: ${slotId}`);
  }

  const cleanPlate = String(plate || "").trim().toUpperCase();
  const cleanRfid = String(rfid || "").trim().toUpperCase();
  const uid = auth.currentUser?.uid;
  const hours = Number(durationHours);
  if (!uid || !/^[A-Z0-9 -]{1,32}$/.test(cleanPlate) || !/^[A-F0-9 ]{8,29}$/.test(cleanRfid) ||
      ![8, 14, 20].includes(cleanRfid.replace(/ /g, "").length) || !Number.isInteger(hours) || hours < 1 || hours > 24) {
    throw new Error("Enter a valid plate, RFID UID and booking duration.");
  }

  const result = await runTransaction(dbRef(`slots/top/${slotId}`), (slot) => {
    if (slot && (slot.reserved || slot.occupied)) {
      return; // abort -- bay is taken
    }
    return {
      ...(slot || {}),
      occupied: slot?.occupied || false,
      reserved: true,
      ownerUid: uid,
      plate: cleanPlate,
      rfid: cleanRfid,
      reservedAt: Date.now(),
      durationHours: hours,
    };
  });

  if (!result.committed) {
    throw new Error(`Bay ${slotId} is no longer available`);
  }
  return result;
};

export const checkoutSlot = async (slotId) => {
  if (!Object.hasOwn(initialParkingData.slots.top, slotId)) throw new Error(`Invalid reserved bay: ${slotId}`);
  return update(dbRef(`slots/top/${slotId}`), { ...vacantTopSlot(), ownerUid: null });
};

export const toggleGate = async (gateName, targetState) => {
  if (!VALID_GATES.includes(gateName)) {
    throw new Error(`Invalid gate: ${gateName}`);
  }
  const normalizedState = targetState === "CLOSE" ? "CLOSED" : targetState;
  if (!VALID_GATE_STATES.includes(normalizedState)) {
    throw new Error(`Invalid gate state: ${targetState}`);
  }
  const timestamp = Date.now();
  return update(dbRef(), {
    [`gates/${gateName}/state`]: normalizedState,
    [`gates/${gateName}/manualOverride`]: normalizedState === "OPEN",
    [`gates/${gateName}/lastTriggered`]: timestamp,
    "commands/gateTrigger": {
      gate: gateName,
      action: normalizedState === "CLOSED" ? "CLOSE" : "OPEN",
      timestamp,
    },
  });
};

export const toggleBuzzer = async (active, mode) => {
  const nextMode = active
    ? VALID_BUZZER_MODES.includes(mode) && mode !== "OFF"
      ? mode
      : "ON"
    : "OFF";
  return update(dbRef("control"), {
    buzzer: Boolean(active),
    buzzerMode: nextMode,
  });
};

export const triggerBuzzerAlert = async (alertType, details = "") => {
  return update(dbRef("alerts/buzzer"), {
    lastAlert: String(alertType).toUpperCase(),
    details: String(details),
    timestamp: Date.now(),
  });
};

export const updateCameraConfig = async (ip, port, path) => {
  const cleanPath = String(path || "/stream").trim();
  return update(dbRef("camera"), {
    ip: String(ip || "").trim(),
    port: Number(port) || 81,
    path: cleanPath.startsWith("/") ? cleanPath : `/${cleanPath}`,
  });
};

export const triggerManualBuzzer = async () => {
  return update(dbRef("commands"), {
    buzzerTrigger: true,
    timestamp: Date.now(),
  });
};
