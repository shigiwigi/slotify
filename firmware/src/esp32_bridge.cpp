#include <Arduino.h>
#include <WiFi.h>
#include <NetworkClientSecure.h>
#include <HTTPClient.h>
#include <Wire.h>
#include <SPI.h>
#include <LiquidCrystal_I2C.h>
#include <MFRC522.h>
#include <ArduinoJson.h>
#include <ESP32Servo.h>
#include <esp_wifi.h>
#include <time.h>
#include "device_config.h"

const bool wifiConfigured = WIFI_SSID[0] != '\0';
const bool firebaseConfigured = String(RTDB_URL).startsWith("https://") &&
  FIREBASE_API_KEY[0] != '\0' && FIREBASE_DEVICE_EMAIL[0] != '\0' &&
  FIREBASE_DEVICE_PASSWORD[0] != '\0' && FIREBASE_CA_PEM[0] != '\0';

// SPI RC522 Pins
#define SS_PIN              5
#define RST_PIN             4

// UART2 Pins to STM32 (PA9 TX -> GPIO 16, PA10 RX <- GPIO 17)
#define RX2_PIN             16
#define TX2_PIN             17

// Piezo Buzzer Pin (LEDC Core v3)
#define BUZZER_PIN          27
#define BUZZER_RES_BITS     8

// Servo Output Pins
#define SERVO_ENTRY_PIN     13
#define SERVO_EXIT_PIN      33
#define SERVO_RESERVED_PIN  14

// ==================== SERVO INVERSION CONFIG ====================
// Adjust true/false if any horn is mounted opposite
#define ENTRY_IS_INVERTED     false  // false: Closed = 0,  Open = 90 | true: Closed = 90, Open = 0
#define EXIT_IS_INVERTED      false  // false: Closed = 0,  Open = 90 | true: Closed = 90, Open = 0
#define RESERVED_IS_INVERTED  true   // false: Closed = 0,  Open = 90 | true: Closed = 90, Open = 0

const int ENTRY_CLOSED_ANGLE    = ENTRY_IS_INVERTED    ? 90 : 0;
const int ENTRY_OPEN_ANGLE      = ENTRY_IS_INVERTED    ? 0  : 90;

const int EXIT_CLOSED_ANGLE     = EXIT_IS_INVERTED     ? 90 : 0;
const int EXIT_OPEN_ANGLE       = EXIT_IS_INVERTED     ? 0  : 90;

const int RESERVED_CLOSED_ANGLE = RESERVED_IS_INVERTED ? 90 : 0;
const int RESERVED_OPEN_ANGLE   = RESERVED_IS_INVERTED ? 0  : 90;

// Timing parameters
#define GATE_HOLD_TIME_MS       5000   // Gate holds open for exactly 5 seconds
#define GATE_COOLDOWN_MS        1200   // Lockout after gate returns to closed position
#define SERVO_SETTLE_MS         400    // Delay to detach PWM AFTER reaching closed position
#define SERVO_STEP_DELAY_MS     10     // Smooth sweep delay per degree (anti-brownout)

#define ALLOW_ANY_RFID_CARD     false

// ======================== HARDWARE OBJECTS ========================
Servo entryServo;
Servo exitServo;
Servo reservedServo;

LiquidCrystal_I2C lcd(0x27, 16, 2);
MFRC522 rfid(SS_PIN, RST_PIN);

// ======================== SHARED SYSTEM STATE ========================
volatile bool slotOccupied[7] = {false, false, false, false, false, false, false};
const char* slotNames[7] = {"G1", "G2", "G3", "R1", "R2", "R3", "R4"};

volatile bool slotsDirty = true;
portMUX_TYPE stateMux = portMUX_INITIALIZER_UNLOCKED;

struct TopReservation {
  bool reserved;
  String rfid;
  String plate;
};
TopReservation topBookings[4];

// Thread-safe Core 0 -> Core 1 Bridge
volatile bool pendingRemoteBuzzer = false;
volatile bool pendingRemoteGateCmd = false;
char pendingGateName[16] = "";
char pendingGateAction[16] = "";
bool lastControlBuzzerState = false;

// ======================== GATE STATE MACHINE ========================
enum GatePhase {
  PHASE_IDLE,
  PHASE_OPENING,
  PHASE_OPEN_HOLD,
  PHASE_CLOSING,
  PHASE_COOLDOWN
};

struct GateController {
  const char* key;
  const char* displayName;
  Servo* servo;
  int pin;
  int closedAngle;
  int openAngle;
  int currentAngle;
  int targetAngle;
  GatePhase phase;
  bool manualOverride;
  uint32_t phaseTimer;
  uint32_t lastStepTime;
  uint32_t detachTimer;
};

GateController gates[3] = {
  {"entry",    "ENTRY GATE", &entryServo,    SERVO_ENTRY_PIN,    ENTRY_CLOSED_ANGLE,    ENTRY_OPEN_ANGLE,    ENTRY_CLOSED_ANGLE,    ENTRY_CLOSED_ANGLE,    PHASE_IDLE, false, 0, 0, 0},
  {"exit",     "EXIT GATE",  &exitServo,     SERVO_EXIT_PIN,     EXIT_CLOSED_ANGLE,     EXIT_OPEN_ANGLE,     EXIT_CLOSED_ANGLE,     EXIT_CLOSED_ANGLE,     PHASE_IDLE, false, 0, 0, 0},
  {"reserved", "VIP RAMP",   &reservedServo, SERVO_RESERVED_PIN, RESERVED_CLOSED_ANGLE, RESERVED_OPEN_ANGLE, RESERVED_CLOSED_ANGLE, RESERVED_CLOSED_ANGLE, PHASE_IDLE, false, 0, 0, 0}
};

bool isAnyGateBusy() {
  for (int i = 0; i < 3; i++) {
    if (gates[i].phase != PHASE_IDLE) return true;
  }
  return false;
}

GateController* getActiveGateForLcd() {
  for (int i = 0; i < 3; i++) {
    if (gates[i].phase != PHASE_IDLE) return &gates[i];
  }
  return nullptr;
}

GateController* findGate(const String& name) {
  for (int i = 0; i < 3; i++) {
    if (name.equalsIgnoreCase(gates[i].key)) return &gates[i];
  }
  return nullptr;
}

// Async Outbox Queue for Core 0 Firebase Sync
struct QueuedPatch {
  char path[48];
  char payload[256];
  bool active;
};
#define MAX_QUEUE 10
QueuedPatch outbox[MAX_QUEUE];

void enqueueFirebasePatch(const char* path, const char* payload) {
  portENTER_CRITICAL(&stateMux);
  for (int i = 0; i < MAX_QUEUE; i++) {
    if (!outbox[i].active) {
      strncpy(outbox[i].path, path, sizeof(outbox[i].path) - 1);
      outbox[i].path[sizeof(outbox[i].path) - 1] = '\0';
      strncpy(outbox[i].payload, payload, sizeof(outbox[i].payload) - 1);
      outbox[i].payload[sizeof(outbox[i].payload) - 1] = '\0';
      outbox[i].active = true;
      break;
    }
  }
  portEXIT_CRITICAL(&stateMux);
}

// ======================== NON-BLOCKING BUZZER ENGINE ========================
struct ToneStep {
  uint16_t freq;
  uint16_t duration;
};
ToneStep currentPattern[6];
uint8_t patternLength = 0;
uint8_t patternIndex = 0;
uint32_t stepStartTime = 0;
bool buzzerBusy = false;

void silenceBuzzerHardware() {
  ledcWriteTone(BUZZER_PIN, 0);
  ledcWrite(BUZZER_PIN, 0);
  digitalWrite(BUZZER_PIN, LOW);
}

void playBuzzerPattern(const ToneStep* steps, uint8_t count) {
  if (count > 6) count = 6;
  for (uint8_t i = 0; i < count; i++) {
    currentPattern[i] = steps[i];
  }
  patternLength = count;
  patternIndex = 0;
  stepStartTime = millis();
  buzzerBusy = true;
  if (currentPattern[0].freq > 0) {
    ledcWriteTone(BUZZER_PIN, currentPattern[0].freq);
  } else {
    silenceBuzzerHardware();
  }
}

void triggerBeepRfid() {
  const ToneStep steps[] = {{2400, 40}, {0, 20}, {3200, 50}, {0, 10}};
  playBuzzerPattern(steps, 4);
}

void triggerBeepDenied() {
  const ToneStep steps[] = {{450, 60}, {0, 30}, {350, 70}, {0, 10}};
  playBuzzerPattern(steps, 4);
}

void triggerBeepGate() {
  const ToneStep steps[] = {{1800, 30}, {0, 20}, {2200, 40}, {0, 10}};
  playBuzzerPattern(steps, 4);
}

void triggerBeepBoot() {
  const ToneStep steps[] = {{1200, 35}, {1800, 35}, {2600, 45}, {0, 10}};
  playBuzzerPattern(steps, 4);
}

void triggerBeepAlert() {
  const ToneStep steps[] = {{2600, 45}, {0, 25}, {2600, 45}, {0, 10}};
  playBuzzerPattern(steps, 4);
}

void updateBuzzerLoop() {
  if (!buzzerBusy) return;
  if (millis() - stepStartTime >= currentPattern[patternIndex].duration) {
    patternIndex++;
    if (patternIndex >= patternLength) {
      silenceBuzzerHardware();
      buzzerBusy = false;
    } else {
      stepStartTime = millis();
      if (currentPattern[patternIndex].freq > 0) {
        ledcWriteTone(BUZZER_PIN, currentPattern[patternIndex].freq);
      } else {
        silenceBuzzerHardware();
      }
    }
  }
}

// ======================== CAPACITY HELPERS ========================
int getGroundFreeCount() {
  int freeCount = 0;
  portENTER_CRITICAL(&stateMux);
  for (int i = 0; i <= 2; i++) {
    if (!slotOccupied[i]) freeCount++;
  }
  portEXIT_CRITICAL(&stateMux);
  return freeCount;
}

int getTopOccupiedFreeCount() {
  int freeCount = 0;
  portENTER_CRITICAL(&stateMux);
  for (int i = 3; i <= 6; i++) {
    if (!slotOccupied[i]) freeCount++;
  }
  portEXIT_CRITICAL(&stateMux);
  return freeCount;
}

int getTotalAvailableSlots() {
  int freeCount = 0;
  portENTER_CRITICAL(&stateMux);
  for (int i = 0; i < 7; i++) {
    if (!slotOccupied[i]) freeCount++;
  }
  portEXIT_CRITICAL(&stateMux);
  return freeCount;
}

// ======================== DISPLAY DRIVER ========================
enum LcdState {
  LCD_BOOT,
  LCD_RFID_EVENT,
  LCD_SLOT_VIEW
};
LcdState currentLcdState = LCD_BOOT;
uint32_t rfidUiHoldTimer = 0;
String lastLcdLine0 = "";
String lastLcdLine1 = "";

String stmRxBuffer = "";
String lastCardUid = "";
int lastHttpCode = 200;
uint8_t consecutiveDbErrors = 0;

void updateLcdText(const String& line0, const String& line1) {
  String l0 = line0;
  String l1 = line1;
  while (l0.length() < 16) l0 += " ";
  while (l1.length() < 16) l1 += " ";
  l0 = l0.substring(0, 16);
  l1 = l1.substring(0, 16);

  if (l0 != lastLcdLine0) {
    lcd.setCursor(0, 0);
    lcd.print(l0);
    lastLcdLine0 = l0;
  }
  if (l1 != lastLcdLine1) {
    lcd.setCursor(0, 1);
    lcd.print(l1);
    lastLcdLine1 = l1;
  }
}

void triggerRfidUi(bool granted, const String& uid, const String& plate = "") {
  currentLcdState = LCD_RFID_EVENT;
  rfidUiHoldTimer = millis();

  if (granted) {
    String line1 = (plate.length() > 0) ? ("ID: " + plate) : ("ID: " + uid);
    updateLcdText("Access: GRANTED", line1);
  } else {
    updateLcdText("Access: DENIED", "ID: " + uid);
  }
}

void updateLcdDisplay() {
  uint32_t now = millis();

  // Priority 1: Gate Motion & Hold Countdown
  GateController* activeGate = getActiveGateForLcd();
  if (activeGate != nullptr) {
    String line0 = "** " + String(activeGate->displayName) + " **";
    String line1 = "";
    if (activeGate->phase == PHASE_OPENING) {
      line1 = "Status: OPENING";
    } else if (activeGate->phase == PHASE_OPEN_HOLD) {
      if (activeGate->manualOverride) {
        line1 = "HELD OPEN (WEB)";
      } else {
        uint32_t elapsed = now - activeGate->phaseTimer;
        uint32_t remSec = (elapsed < GATE_HOLD_TIME_MS) ? ((GATE_HOLD_TIME_MS - elapsed + 999) / 1000) : 0;
        line1 = "OPEN - Hold " + String(remSec) + "s";
      }
    } else if (activeGate->phase == PHASE_CLOSING) {
      line1 = "Status: CLOSING";
    } else if (activeGate->phase == PHASE_COOLDOWN) {
      line1 = "Status: READY";
    }
    updateLcdText(line0, line1);
    return;
  }

  // Priority 2: RFID Result Screen (Holds for 2.5s)
  if (currentLcdState == LCD_RFID_EVENT) {
    if (now - rfidUiHoldTimer >= 2500) {
      currentLcdState = LCD_SLOT_VIEW;
    } else {
      return;
    }
  }

  // Priority 3: Offline / DB Warnings
  if (WiFi.status() != WL_CONNECTED) {
    updateLcdText("! WIFI OFFLINE !", "Local Gate Mode");
    return;
  }
  if (consecutiveDbErrors >= 4) {
    updateLcdText("! DB SYNC ERR !", "Code: " + String(lastHttpCode));
    return;
  }

  // Priority 4: Live Capacity View
  static uint32_t lastRefresh = 0;
  if (now - lastRefresh >= 350) {
    lastRefresh = now;
    int groundFree = getGroundFreeCount();
    int topFree = getTopOccupiedFreeCount();
    int totalFree = groundFree + topFree;

    String line0 = (totalFree == 0) ? "* PARKING FULL *" : ("G:" + String(groundFree) + "/3 Top:" + String(topFree) + "/4");
    String line1 = "Total Free: " + String(totalFree) + "/7";
    updateLcdText(line0, line1);
  }
}

// ======================== GATE & SERVO CONTROL ========================
// Lock all gates to 0 deg before initializing any Wi-Fi or screen
void forceAllGatesClosedAtBoot() {
  ESP32PWM::allocateTimer(0);
  ESP32PWM::allocateTimer(1);
  ESP32PWM::allocateTimer(2);
  ESP32PWM::allocateTimer(3);

  for (int i = 0; i < 3; i++) {
    GateController& g = gates[i];
    g.servo->setPeriodHertz(50);
    g.servo->attach(g.pin, 500, 2400);

    // Write closed angle directly and delay briefly to confirm alignment
    g.servo->write(g.closedAngle);
    delay(250);
    g.servo->detach(); // Detach once closed to save power

    g.currentAngle = g.closedAngle;
    g.targetAngle = g.closedAngle;
    g.phase = PHASE_IDLE;
    g.manualOverride = false;
    g.detachTimer = 0;
  }
}

void startGateOpen(const String& gateName, bool isManualWeb) {
  GateController* g = findGate(gateName);
  if (!g) return;

  // Ignore automatic triggers if any gate is busy
  if (!isManualWeb && isAnyGateBusy()) return;

  triggerBeepGate();

  g->manualOverride = isManualWeb;
  g->targetAngle = g->openAngle;
  g->phase = PHASE_OPENING;
  g->phaseTimer = millis();
  g->lastStepTime = millis();
  g->detachTimer = 0;

  // Attach and hold active torque during movement and hold
  if (!g->servo->attached()) {
    g->servo->setPeriodHertz(50);
    g->servo->attach(g->pin, 500, 2400);
    g->servo->write(g->currentAngle);
  }

  char buf[160];
  snprintf(buf, sizeof(buf), "{\"state\":\"OPEN\",\"lastTriggered\":%lu,\"manualOverride\":%s}",
           (unsigned long)millis(), isManualWeb ? "true" : "false");
  enqueueFirebasePatch((String("/gates/") + g->key).c_str(), buf);
}

void startGateClose(const String& gateName) {
  GateController* g = findGate(gateName);
  if (!g) return;

  g->manualOverride = false;

  // If already at closed angle, update DB state and exit
  if (g->phase == PHASE_IDLE && g->currentAngle == g->closedAngle) {
    char buf[128];
    snprintf(buf, sizeof(buf), "{\"state\":\"CLOSED\",\"lastTriggered\":%lu,\"manualOverride\":false}", (unsigned long)millis());
    enqueueFirebasePatch((String("/gates/") + g->key).c_str(), buf);
    return;
  }

  g->targetAngle = g->closedAngle;
  g->phase = PHASE_CLOSING;
  g->phaseTimer = millis();
  g->lastStepTime = millis();
  g->detachTimer = 0;

  if (!g->servo->attached()) {
    g->servo->setPeriodHertz(50);
    g->servo->attach(g->pin, 500, 2400);
    g->servo->write(g->currentAngle);
  }

  char buf[128];
  snprintf(buf, sizeof(buf), "{\"state\":\"CLOSED\",\"lastTriggered\":%lu,\"manualOverride\":false}", (unsigned long)millis());
  enqueueFirebasePatch((String("/gates/") + g->key).c_str(), buf);
}

void updateAllGatesAndServos() {
  uint32_t now = millis();

  for (int i = 0; i < 3; i++) {
    GateController& g = gates[i];

    // 1. Smooth degree-by-degree sweep
    if (g.currentAngle != g.targetAngle) {
      if (now - g.lastStepTime >= SERVO_STEP_DELAY_MS) {
        g.lastStepTime = now;
        int step = (g.targetAngle > g.currentAngle) ? 1 : -1;
        g.currentAngle += step;
        g.servo->write(g.currentAngle);

        if (g.currentAngle == g.targetAngle) {
          if (g.phase == PHASE_OPENING) {
            // Reached open angle -> Hold active for 5 seconds (keeps servo energized)
            g.phase = PHASE_OPEN_HOLD;
            g.phaseTimer = now;
          } else if (g.phase == PHASE_CLOSING) {
            // Reached closed position -> Enter cooldown and prepare to detach PWM
            g.phase = PHASE_COOLDOWN;
            g.phaseTimer = now;
            g.detachTimer = now; // Only schedule detachment AFTER reaching closed position
          }
        }
      }
    }

    // 2. Detach servo only when fully closed to silence hum and save power
    if (g.detachTimer != 0 && (now - g.detachTimer >= SERVO_SETTLE_MS)) {
      if (g.servo->attached()) {
        g.servo->detach();
      }
      g.detachTimer = 0;
    }

    // 3. Hold timer check (5-second auto-close)
    if (g.phase == PHASE_OPEN_HOLD) {
      if (!g.manualOverride && (now - g.phaseTimer >= GATE_HOLD_TIME_MS)) {
        startGateClose(g.key);
      }
    } else if (g.phase == PHASE_COOLDOWN) {
      if (now - g.phaseTimer >= GATE_COOLDOWN_MS) {
        g.phase = PHASE_IDLE;
      }
    }
  }
}

// ======================== STM32 UART HANDLER ========================
void handleStmMessage(const String& msg) {
  if (msg.startsWith("SLOT:")) {
    int firstColon = msg.indexOf(':');
    int secondColon = msg.indexOf(':', firstColon + 1);

    if (secondColon != -1) {
      String tag = msg.substring(firstColon + 1, secondColon);
      bool isOccupied = (msg.substring(secondColon + 1) == "1");

      for (int i = 0; i < 7; i++) {
        if (tag == slotNames[i]) {
          portENTER_CRITICAL(&stateMux);
          if (slotOccupied[i] != isOccupied) {
            slotOccupied[i] = isOccupied;
            slotsDirty = true;
          }
          portEXIT_CRITICAL(&stateMux);
          break;
        }
      }
    }
  } else if (msg.startsWith("GATE:")) {
    int firstColon = msg.indexOf(':');
    int secondColon = msg.indexOf(':', firstColon + 1);

    if (firstColon != -1 && secondColon != -1) {
      String gateName = msg.substring(firstColon + 1, secondColon);
      gateName.toLowerCase();

      // STRICT LOCKOUT: If any gate is moving, ignore incoming triggers
      if (isAnyGateBusy()) return;

      if (gateName == "entry") {
        if (getTotalAvailableSlots() > 0) {
          startGateOpen("entry", false);
        } else {
          triggerBeepDenied();
          char alertBuf[160];
          snprintf(alertBuf, sizeof(alertBuf), "{\"lastAlert\":\"ENTRY_DENIED\",\"details\":\"All bays full\",\"timestamp\":%lu}", (unsigned long)millis());
          enqueueFirebasePatch("/alerts/buzzer", alertBuf);
        }
      } else if (gateName == "exit") {
        startGateOpen("exit", false);
      }
    }
  }
}

bool signInDevice(NetworkClientSecure& client, String& idToken) {
  HTTPClient authRequest;
  const String url = String("https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=") +
    FIREBASE_API_KEY;
  if (!authRequest.begin(client, url)) return false;
  authRequest.setTimeout(3000);
  authRequest.addHeader("Content-Type", "application/json");

  JsonDocument request;
  request["email"] = FIREBASE_DEVICE_EMAIL;
  request["password"] = FIREBASE_DEVICE_PASSWORD;
  request["returnSecureToken"] = true;
  String body;
  serializeJson(request, body);
  const int code = authRequest.POST(body);
  if (code == 200) {
    JsonDocument response;
    if (!deserializeJson(response, authRequest.getString())) {
      idToken = response["idToken"] | "";
    }
  }
  authRequest.end();
  return idToken.length() > 0;
}

String databaseUrl(const char* path, const String& idToken) {
  return String(RTDB_URL) + path + ".json?auth=" + idToken;
}

bool isRecentCommand(int64_t timestamp) {
  const int64_t ageMs = static_cast<int64_t>(time(nullptr)) * 1000 - timestamp;
  return timestamp > 0 && ageMs >= -5000 && ageMs <= 20000;
}

// ======================== CORE 0: FIREBASE TASK ========================
void firebaseTask(void* pvParameters) {
  NetworkClientSecure sslClient;
  HTTPClient http;
  sslClient.setCACert(FIREBASE_CA_PEM);
  String idToken;
  uint32_t signedInAt = 0;
  uint32_t lastSignInAttempt = 0;
  bool attemptedSignIn = false;

  char patchBuffer[384];
  uint32_t lastPoll = 0;

  for (;;) {
    uint32_t now = millis();

    if (WiFi.status() == WL_CONNECTED && time(nullptr) > 1700000000) {
      if (idToken.isEmpty() || now - signedInAt >= 55UL * 60 * 1000) {
        if (!attemptedSignIn || now - lastSignInAttempt >= 15000) {
          attemptedSignIn = true;
          lastSignInAttempt = now;
          idToken.clear();
          if (signInDevice(sslClient, idToken)) signedInAt = now;
        }
        if (idToken.isEmpty()) {
          vTaskDelay(pdMS_TO_TICKS(100));
          continue;
        }
      }

      // 1. Process Queued Patches
      for (int i = 0; i < MAX_QUEUE; i++) {
        if (outbox[i].active) {
          char path[48];
          char payload[256];

          portENTER_CRITICAL(&stateMux);
          strncpy(path, outbox[i].path, sizeof(path));
          strncpy(payload, outbox[i].payload, sizeof(payload));
          outbox[i].active = false;
          portEXIT_CRITICAL(&stateMux);

          String url = databaseUrl(path, idToken);
          http.begin(sslClient, url);
          http.setTimeout(2500);
          http.addHeader("Content-Type", "application/json");
          http.PATCH((uint8_t*)payload, strlen(payload));
          http.end();
          vTaskDelay(pdMS_TO_TICKS(35));
        }
      }

      // 2. Sync Slot Status to Firebase
      if (slotsDirty) {
        bool localCopy[7];
        portENTER_CRITICAL(&stateMux);
        for (int i = 0; i < 7; i++) localCopy[i] = slotOccupied[i];
        slotsDirty = false;
        portEXIT_CRITICAL(&stateMux);

        snprintf(patchBuffer, sizeof(patchBuffer),
          "{"
          "\"slots/ground/G1/occupied\":%s,"
          "\"slots/ground/G2/occupied\":%s,"
          "\"slots/ground/G3/occupied\":%s,"
          "\"slots/top/R1/occupied\":%s,"
          "\"slots/top/R2/occupied\":%s,"
          "\"slots/top/R3/occupied\":%s,"
          "\"slots/top/R4/occupied\":%s"
          "}",
          localCopy[0] ? "true" : "false",
          localCopy[1] ? "true" : "false",
          localCopy[2] ? "true" : "false",
          localCopy[3] ? "true" : "false",
          localCopy[4] ? "true" : "false",
          localCopy[5] ? "true" : "false",
          localCopy[6] ? "true" : "false"
        );

        http.begin(sslClient, databaseUrl("/", idToken));
        http.setTimeout(2500);
        http.addHeader("Content-Type", "application/json");
        int code = http.PATCH((uint8_t*)patchBuffer, strlen(patchBuffer));
        http.end();

        if (code >= 200 && code < 300) {
          consecutiveDbErrors = 0;
        } else {
          consecutiveDbErrors++;
          lastHttpCode = code;
          portENTER_CRITICAL(&stateMux);
          slotsDirty = true;
          portEXIT_CRITICAL(&stateMux);
        }
      }

      // 3. Poll Commands and Top Deck Reservations
      if (now - lastPoll >= 900) {
        lastPoll = now;

        // Poll /commands.json
        http.begin(sslClient, databaseUrl("/commands", idToken));
        http.setTimeout(2000);
        int code = http.GET();
        if (code == 200) {
          String payload = http.getString();
          http.end();

          if (payload != "null" && payload.length() > 4) {
            JsonDocument doc;
            if (!deserializeJson(doc, payload)) {
              if (doc["buzzerTrigger"] | false) {
                http.begin(sslClient, databaseUrl("/commands", idToken));
                http.addHeader("Content-Type", "application/json");
                const int acknowledged = http.PATCH("{\"buzzerTrigger\":false}");
                http.end();

                if (acknowledged == 200 && isRecentCommand(doc["timestamp"] | int64_t{0})) {
                  portENTER_CRITICAL(&stateMux);
                  pendingRemoteBuzzer = true;
                  portEXIT_CRITICAL(&stateMux);
                }
              }

              if (doc["gateTrigger"].is<JsonObject>()) {
                String gate = doc["gateTrigger"]["gate"] | "";
                String action = doc["gateTrigger"]["action"] | "";

                http.begin(sslClient, databaseUrl("/commands", idToken));
                http.addHeader("Content-Type", "application/json");
                const int acknowledged = http.PATCH("{\"gateTrigger\":null}");
                http.end();

                if (acknowledged == 200 &&
                    isRecentCommand(doc["gateTrigger"]["timestamp"] | int64_t{0}) &&
                    findGate(gate) && (action == "OPEN" || action == "CLOSE")) {
                  portENTER_CRITICAL(&stateMux);
                  strncpy(pendingGateName, gate.c_str(), sizeof(pendingGateName) - 1);
                  strncpy(pendingGateAction, action.c_str(), sizeof(pendingGateAction) - 1);
                  pendingRemoteGateCmd = true;
                  portEXIT_CRITICAL(&stateMux);
                }
              }
            }
          }
        } else {
          http.end();
        }

        // Poll /control.json (Auto-clears buzzer so it never stays stuck ON)
        http.begin(sslClient, databaseUrl("/control", idToken));
        http.setTimeout(2000);
        int ctrlCode = http.GET();
        if (ctrlCode == 200) {
          String ctrlPayload = http.getString();
          http.end();

          if (ctrlPayload != "null" && ctrlPayload.length() > 4) {
            JsonDocument cdoc;
            if (!deserializeJson(cdoc, ctrlPayload)) {
              bool bz = cdoc["buzzer"] | false;
              if (bz && !lastControlBuzzerState) {
                portENTER_CRITICAL(&stateMux);
                pendingRemoteBuzzer = true;
                portEXIT_CRITICAL(&stateMux);

                http.begin(sslClient, databaseUrl("/control", idToken));
                http.addHeader("Content-Type", "application/json");
                http.PATCH("{\"buzzer\":false,\"buzzerMode\":\"OFF\"}");
                http.end();
              }
              lastControlBuzzerState = false;
            }
          }
        } else {
          http.end();
        }

        // Sync Top Deck Bookings every ~2.7s
        static uint8_t reservationCycle = 0;
        if (++reservationCycle >= 3) {
          reservationCycle = 0;
          http.begin(sslClient, databaseUrl("/slots/top", idToken));
          http.setTimeout(2000);
          int topCode = http.GET();
          if (topCode == 200) {
            String topPayload = http.getString();
            JsonDocument topDoc;
            if (!deserializeJson(topDoc, topPayload)) {
              const char* rIds[4] = {"R1", "R2", "R3", "R4"};
              for (int i = 0; i < 4; i++) {
                JsonObject slotObj = topDoc[rIds[i]];
                if (!slotObj.isNull()) {
                  portENTER_CRITICAL(&stateMux);
                  topBookings[i].reserved = slotObj["reserved"] | false;
                  topBookings[i].rfid = slotObj["rfid"] | "";
                  topBookings[i].rfid.trim();
                  topBookings[i].rfid.toUpperCase();
                  topBookings[i].plate = slotObj["plate"] | "";
                  portEXIT_CRITICAL(&stateMux);
                }
              }
            }
          }
          http.end();
        }
      }
    }
    vTaskDelay(pdMS_TO_TICKS(100));
  }
}

// ======================== SETUP & MAIN LOOP ========================
void setup() {
  setCpuFrequencyMhz(160);

  // 1. Silence Buzzer Pin immediately
  pinMode(BUZZER_PIN, OUTPUT);
  digitalWrite(BUZZER_PIN, LOW);
  ledcAttach(BUZZER_PIN, 2000, BUZZER_RES_BITS);
  silenceBuzzerHardware();

  // 2. Lock all three gates to CLOSED position BEFORE starting Wi-Fi or LCD
  forceAllGatesClosedAtBoot();

  Serial.begin(115200);
  delay(50);

  for (int i = 0; i < MAX_QUEUE; i++) outbox[i].active = false;

  // 3. Initialize LCD & STM32 UART
  Wire.begin(21, 22);
  Wire.setClock(400000);
  lcd.init();
  lcd.backlight();
  updateLcdText("Gates Locked", "Connecting WiFi");

  Serial2.begin(115200, SERIAL_8N1, RX2_PIN, TX2_PIN);
  delay(50);
  Serial2.println("REQ:STATUS");

  // 4. Connect to Wi-Fi
  WiFi.mode(WIFI_STA);
  esp_wifi_set_ps(WIFI_PS_MIN_MODEM);
  if (wifiConfigured) WiFi.begin(WIFI_SSID, WIFI_PASS);

  uint32_t startAttempt = millis();
  while (wifiConfigured && WiFi.status() != WL_CONNECTED && millis() - startAttempt < 7000) {
    delay(200);
    Serial.print(".");
  }

  if (WiFi.status() == WL_CONNECTED) {
    updateLcdText("WiFi Connected", WiFi.localIP().toString());
  } else {
    updateLcdText("WiFi Offline", "Local Mode");
  }
  triggerBeepBoot();
  delay(500);

  enqueueFirebasePatch("/gates/entry", "{\"state\":\"CLOSED\",\"manualOverride\":false}");
  enqueueFirebasePatch("/gates/exit", "{\"state\":\"CLOSED\",\"manualOverride\":false}");
  enqueueFirebasePatch("/gates/reserved", "{\"state\":\"CLOSED\",\"manualOverride\":false}");

  SPI.begin();
  pinMode(SS_PIN, OUTPUT);
  digitalWrite(SS_PIN, HIGH);
  rfid.PCD_Init();
  delay(20);
  rfid.PCD_AntennaOn();

  Serial2.println("REQ:STATUS");

  if (wifiConfigured && firebaseConfigured) {
    configTime(0, 0, "time.google.com", "pool.ntp.org");
    xTaskCreatePinnedToCore(firebaseTask, "FB_Task", 12288, NULL, 1, NULL, 0);
  }

  currentLcdState = LCD_SLOT_VIEW;
}

void loop() {
  uint32_t now = millis();

  // 1. Process Commands from Core 0 safely on Core 1
  bool doBeep = false;
  bool doGate = false;
  char gName[16] = "";
  char gAct[16] = "";

  portENTER_CRITICAL(&stateMux);
  if (pendingRemoteBuzzer) {
    doBeep = true;
    pendingRemoteBuzzer = false;
  }
  if (pendingRemoteGateCmd) {
    doGate = true;
    strncpy(gName, pendingGateName, sizeof(gName));
    strncpy(gAct, pendingGateAction, sizeof(gAct));
    pendingRemoteGateCmd = false;
  }
  portEXIT_CRITICAL(&stateMux);

  if (doBeep) {
    triggerBeepAlert();
  }
  if (doGate) {
    String gateStr = String(gName);
    String actStr = String(gAct);
    actStr.toUpperCase();
    if (actStr == "OPEN") {
      startGateOpen(gateStr, true);
    } else if (actStr == "CLOSE" || actStr == "CLOSED") {
      startGateClose(gateStr);
    }
  }

  // 2. Hardware Engine Updates
  updateBuzzerLoop();
  updateAllGatesAndServos();
  updateLcdDisplay();

  // 3. Process UART from STM32
  while (Serial2.available() > 0) {
    char c = (char)Serial2.read();
    if (c == '\n') {
      stmRxBuffer.trim();
      if (stmRxBuffer.length() > 0) {
        handleStmMessage(stmRxBuffer);
      }
      stmRxBuffer = "";
    } else if (c != '\r') {
      if (stmRxBuffer.length() < 64) {
        stmRxBuffer += c;
      }
    }
  }

  // 4. Poll RC522 RFID Reader
  if (rfid.PICC_IsNewCardPresent() && rfid.PICC_ReadCardSerial()) {
    String currentUid = "";
    for (byte i = 0; i < rfid.uid.size; i++) {
      if (rfid.uid.uidByte[i] < 0x10) currentUid += "0";
      currentUid += String(rfid.uid.uidByte[i], HEX);
      if (i < rfid.uid.size - 1) currentUid += " ";
    }
    currentUid.toUpperCase();

    // Only process scan if no gate is in an active cycle
    if (!isAnyGateBusy()) {
      lastCardUid = currentUid;

      String cleanScanned = currentUid;
      cleanScanned.replace(" ", "");

      String cleanMaster = String(MASTER_RFID_UID);
      cleanMaster.replace(" ", "");
      bool isMaster = !cleanMaster.isEmpty() && cleanScanned == cleanMaster;

      bool matchedBooking = false;
      String matchedPlate = "";
      String matchedBay = "";

      if (isMaster) {
        matchedBooking = true;
        matchedPlate = "ADMIN";
        matchedBay = "MASTER";
      } else {
        portENTER_CRITICAL(&stateMux);
        for (int i = 0; i < 4; i++) {
          String cleanBooked = topBookings[i].rfid;
          cleanBooked.replace(" ", "");
          if (topBookings[i].reserved && cleanBooked.length() > 0 && cleanScanned == cleanBooked) {
            matchedBooking = true;
            matchedPlate = topBookings[i].plate;
            matchedBay = "R" + String(i + 1);
            break;
          }
        }
        portEXIT_CRITICAL(&stateMux);
      }

      bool accessGranted = matchedBooking || ALLOW_ANY_RFID_CARD;

      if (accessGranted) {
        triggerBeepRfid();
        triggerRfidUi(true, currentUid, matchedPlate);
        startGateOpen("reserved", false);

        char rfidJson[256];
        snprintf(rfidJson, sizeof(rfidJson),
          "{\"lastScannedUid\":\"%s\",\"lastScannedPlate\":\"%s\",\"checkoutSlot\":\"%s\",\"status\":\"GRANTED\",\"timestamp\":%lu}",
          currentUid.c_str(), matchedPlate.c_str(), matchedBay.c_str(), (unsigned long)millis()
        );
        enqueueFirebasePatch("/rfid", rfidJson);

        char alertBuf[192];
        snprintf(alertBuf, sizeof(alertBuf), "{\"lastAlert\":\"RFID_GRANTED\",\"details\":\"Access granted for %s\",\"timestamp\":%lu}", matchedPlate.c_str(), (unsigned long)millis());
        enqueueFirebasePatch("/alerts/buzzer", alertBuf);
      } else {
        triggerBeepDenied();
        triggerRfidUi(false, currentUid);

        char rfidJson[256];
        snprintf(rfidJson, sizeof(rfidJson),
          "{\"lastScannedUid\":\"%s\",\"lastScannedPlate\":\"UNAUTHORIZED\",\"checkoutSlot\":\"—\",\"status\":\"DENIED\",\"timestamp\":%lu}",
          currentUid.c_str(), (unsigned long)millis()
        );
        enqueueFirebasePatch("/rfid", rfidJson);

        char alertBuf[192];
        snprintf(alertBuf, sizeof(alertBuf), "{\"lastAlert\":\"RFID_DENIED\",\"details\":\"Tag %s rejected\",\"timestamp\":%lu}", currentUid.c_str(), (unsigned long)millis());
        enqueueFirebasePatch("/alerts/buzzer", alertBuf);
      }
    }

    rfid.PICC_HaltA();
    rfid.PCD_StopCrypto1();
  }

  // 5. Fallback Heartbeat to STM32 (Every 4 seconds)
  static uint32_t lastPing = 0;
  if (now - lastPing >= 4000) {
    lastPing = now;
    Serial2.println("REQ:STATUS");
    rfid.PCD_AntennaOn();
  }

  // 6. Background Wi-Fi Reconnect Check
  if (wifiConfigured && WiFi.status() != WL_CONNECTED) {
    static uint32_t lastReconnect = 0;
    if (now - lastReconnect >= 10000) {
      lastReconnect = now;
      WiFi.reconnect();
    }
  }

  delay(2);
}