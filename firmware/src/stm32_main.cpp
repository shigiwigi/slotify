#include <Arduino.h>
#include <IWatchdog.h>

struct SensorPin {
  const char* tag;
  uint8_t pin;
  bool isGate;
  bool stableState;
  bool lastReading;
  uint32_t lastDebounce;
  uint32_t lastTrigger;
  bool hasTriggered;
};

// 7 parking bays (G1-G3 ground, R1-R4 top) + 2 gate break-beams
SensorPin sensors[] = {
  {"G1",    PB0,  false, HIGH, HIGH, 0, 0, false},
  {"G2",    PB1,  false, HIGH, HIGH, 0, 0, false},
  {"G3",    PB10, false, HIGH, HIGH, 0, 0, false},
  {"R1",    PB11, false, HIGH, HIGH, 0, 0, false},
  {"R2",    PB12, false, HIGH, HIGH, 0, 0, false},
  {"R3",    PB13, false, HIGH, HIGH, 0, 0, false},
  {"R4",    PB14, false, HIGH, HIGH, 0, 0, false},
  {"ENTRY", PA3,  true,  HIGH, HIGH, 0, 0, false},
  {"EXIT",  PA1,  true,  HIGH, HIGH, 0, 0, false}
};

const size_t NUM_SENSORS = sizeof(sensors) / sizeof(sensors[0]);
const uint32_t DEBOUNCE_DELAY_MS = 40;
// Short lockout only to filter beam flicker. The ESP32 now queues triggers
// itself, so a long lockout here just made the exit gate miss real cars.
const uint32_t GATE_RETRIGGER_MS = 1500;

String rxBuffer = "";

void sendState(SensorPin& s, bool active) {
  if (s.isGate) {
    if (!active) return;                       // only react to beam BREAK
    uint32_t now = millis();
    if (s.hasTriggered && (now - s.lastTrigger < GATE_RETRIGGER_MS)) return;
    s.hasTriggered = true;                     // first trigger after boot is never blocked
    s.lastTrigger = now;
    Serial.print("GATE:");
    Serial.print(s.tag);
    Serial.println(":TRIGGER");
  } else {
    // 1 = occupied, 0 = vacant
    Serial.print("SLOT:");
    Serial.print(s.tag);
    Serial.print(":");
    Serial.println(active ? "1" : "0");
  }
}

void syncAllSlots() {
  for (size_t i = 0; i < NUM_SENSORS; i++) {
    if (!sensors[i].isGate) {
      sendState(sensors[i], sensors[i].stableState == LOW);
    }
  }
}

void setup() {
  delay(500);   // let the power rail settle while the ESP32 parks the servos

  // USART1: PA9 (TX) -> ESP32 GPIO16 (RX2), PA10 (RX) <- ESP32 GPIO17 (TX2)
  Serial.begin(115200);

  uint32_t now = millis();
  for (size_t i = 0; i < NUM_SENSORS; i++) {
    pinMode(sensors[i].pin, INPUT_PULLUP);
    bool r = digitalRead(sensors[i].pin);
    sensors[i].stableState = r;
    sensors[i].lastReading = r;
    sensors[i].lastDebounce = now;
  }

  syncAllSlots();
  IWatchdog.begin(2000000);   // 2 s hardware watchdog
}

void loop() {
  IWatchdog.reload();
  uint32_t now = millis();

  // 1. UART commands from ESP32
  while (Serial.available() > 0) {
    char c = (char)Serial.read();
    if (c == '\n') {
      rxBuffer.trim();
      if (rxBuffer == "REQ:STATUS") {
        syncAllSlots();
      }
      rxBuffer = "";
    } else if (c != '\r' && rxBuffer.length() < 32) {
      rxBuffer += c;
    }
  }

  // 2. Poll and debounce sensors
  for (size_t i = 0; i < NUM_SENSORS; i++) {
    bool raw = digitalRead(sensors[i].pin);

    if (raw != sensors[i].lastReading) {
      sensors[i].lastDebounce = now;
      sensors[i].lastReading = raw;
    }

    if ((now - sensors[i].lastDebounce) >= DEBOUNCE_DELAY_MS) {
      if (raw != sensors[i].stableState) {
        sensors[i].stableState = raw;
        sendState(sensors[i], sensors[i].stableState == LOW);
      }
    }
  }

  // 3. Slot heartbeat every 3 s
  static uint32_t lastBroadcast = 0;
  if (now - lastBroadcast >= 3000) {
    lastBroadcast = now;
    syncAllSlots();
  }
}