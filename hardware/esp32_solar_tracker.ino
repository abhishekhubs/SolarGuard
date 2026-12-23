/*
 * =========================================================================
 * SolarFlow ESP32 Solar Tracker, Water Pump & Robotic Wiper Servo Controller
 * =========================================================================
 *
 * Pin Configuration:
 *   - LEFT_LDR        : GPIO 34 (Analog In)
 *   - RIGHT_LDR       : GPIO 35 (Analog In)
 *   - VOLTAGE_PIN     : GPIO 33 (Analog In, 0-25V Sensor via 5:1 Divider)
 *   - SERVO_PIN       : GPIO 18 (PWM: Sun Tracker Servo)
 *   - RELAY_PIN       : GPIO 26 (Relay: Water Pump)
 *   - WIPER_SERVO_PIN : GPIO 32 (PWM: Robotic Wiper Servo Motor +/-90 deg sweep)
 *   - CAM_RX_PIN      : GPIO 13 (UART2 RX <- ESP32-CAM TX)
 *   - CAM_TX_PIN      : GPIO 14 (UART2 TX -> ESP32-CAM RX)
 *   - TEMP_PIN        : GPIO 4  (DS18B20 OneWire Bus)
 *   - ONBOARD_LED     : GPIO 2  (Built-in Blue LED Indicator)
 *
 * Wiper Servo Operation (Replaces previous 30cm slider motor):
 *   - Neutral / Center: 90 degrees
 *   - Sweep Range     : +/-90 degrees (0 deg to 180 deg)
 *   - Full Wipe Cycle : Center (90 deg) -> +90 deg (180 deg) -> -90 deg (0 deg) -> Center (90 deg)
 * =========================================================================
 */

#include <WiFi.h>
#include <WebServer.h>
#include <ESP32Servo.h>
#include <OneWire.h>
#include <DallasTemperature.h>

// =================================================
//                 WIFI CONFIGURATION
// =================================================
const char* AP_SSID       = "SolarFlow-ESP32";
const char* AP_PASSWORD   = "YOUR_AP_PASSWORD";

// Home / Lab Wi-Fi credentials
const char* WIFI_SSID     = "YOUR_WIFI_SSID";
const char* WIFI_PASSWORD = "YOUR_WIFI_PASSWORD";

WebServer server(80);

// =================================================
//                  PIN CONFIGURATION
// =================================================
#define LEFT_LDR        34
#define RIGHT_LDR       35
#define VOLTAGE_PIN     33  // Voltage Sensor on GPIO 33 (ADC1_CH5)
#define SERVO_PIN       18  // Sun Tracker Servo
#define RELAY_PIN       26  // Water Pump Relay
#define WIPER_SERVO_PIN 32  // Wiper Servo Motor (PWM: moves +/-90 degrees)
#define CLEAN_SERVO_PIN 14  // Dedicated Cleaning Servo Motor (PWM: rotates 90 degrees to clean)
#define CAM_RX_PIN      13  // ESP32-CAM UART2 RX (connect to ESP-CAM TX / U0T)
#define TEMP_PIN        4   // DS18B20 Temp Sensor
#define ONBOARD_LED     2   // Visual Indicator LED

// Relay Polarity: true = Active LOW (most blue relay modules), false = Active HIGH
const bool RELAY_ACTIVE_LOW = true;

// =================================================
//             SUN TRACKER SERVO SETTINGS
// =================================================
Servo trackerServo;

float currentAngle = 90.0;
float targetAngle  = 90.0;

const int   MIN_ANGLE       = 0;
const int   MAX_ANGLE       = 180;
const int   SENSITIVITY     = 140;
const int   STEP_ANGLE      = 1;
const float SMOOTHING       = 0.035;

const unsigned long TRACK_INTERVAL = 120;
const unsigned long SERVO_INTERVAL = 35;

unsigned long lastTrack = 0;
unsigned long lastServo = 0;

int leftLDR  = 0;
int rightLDR = 0;

// =================================================
//          CLEANING SERVO MOTOR (PIN 14 - 90 DEG)
// =================================================
Servo cleanServo;

const int CLEAN_HOME_ANGLE  = 0;
const int CLEAN_SWEEP_ANGLE = 95;
float cleanCurrentAngle     = 0.0;

enum CleanServoState {
  CLEAN_IDLE,
  CLEAN_TO_90,
  CLEAN_PAUSE_90,
  CLEAN_TO_HOME
};

CleanServoState cleanState = CLEAN_IDLE;
unsigned long cleanLastStep = 0;
unsigned long cleanPauseStart = 0;
const unsigned long CLEAN_STEP_INTERVAL = 15;

void triggerCleanServo90() {
  cleanState = CLEAN_TO_90;
  Serial.println("CLEAN SERVO (Pin 14): Rotating 90 deg to clean...");
}

void stopCleanServo() {
  cleanState = CLEAN_IDLE;
  cleanCurrentAngle = CLEAN_HOME_ANGLE;
  cleanServo.write(CLEAN_HOME_ANGLE);
  Serial.println("CLEAN SERVO (Pin 14): Parked at 0 deg (IDLE)");
}

void setCleanServoManual(int deg) {
  cleanState = CLEAN_IDLE;
  deg = constrain(deg, 0, 95);
  cleanCurrentAngle = deg;
  cleanServo.write(deg);
  Serial.print("CLEAN SERVO (Pin 14): Manual angle ");
  Serial.print(deg);
  Serial.println(" deg");
}

void updateCleanServoMovement() {
  unsigned long now = millis();
  switch (cleanState) {
    case CLEAN_TO_90:
      if (now - cleanLastStep >= CLEAN_STEP_INTERVAL) {
        cleanLastStep = now;
        if (cleanCurrentAngle < CLEAN_SWEEP_ANGLE) {
          cleanCurrentAngle += 2.0;
          if (cleanCurrentAngle > CLEAN_SWEEP_ANGLE) cleanCurrentAngle = CLEAN_SWEEP_ANGLE;
          cleanServo.write((int)cleanCurrentAngle);
        } else {
          cleanState = CLEAN_PAUSE_90;
          cleanPauseStart = now;
        }
      }
      break;
    case CLEAN_PAUSE_90:
      if (now - cleanPauseStart >= 500) {
        cleanState = CLEAN_TO_HOME;
      }
      break;
    case CLEAN_TO_HOME:
      if (now - cleanLastStep >= CLEAN_STEP_INTERVAL) {
        cleanLastStep = now;
        if (cleanCurrentAngle > CLEAN_HOME_ANGLE) {
          cleanCurrentAngle -= 2.0;
          if (cleanCurrentAngle < CLEAN_HOME_ANGLE) cleanCurrentAngle = CLEAN_HOME_ANGLE;
          cleanServo.write((int)cleanCurrentAngle);
        } else {
          cleanState = CLEAN_IDLE;
          Serial.println("CLEAN SERVO (Pin 14): 90 deg Cleaning Cycle Complete!");
        }
      }
      break;
    case CLEAN_IDLE:
    default:
      break;
  }
}

// =================================================
//          WIPER SERVO MOTOR SETTINGS (+/-90 DEG)
// =================================================
Servo wiperServo;

const int WIPER_CENTER_ANGLE = 0;  // Home / parked position
const int WIPER_MIN_ANGLE    = 0;  // 0 degrees
const int WIPER_MAX_ANGLE    = 95; // 95 degrees max cleaning rotation

float wiperCurrentAngle = 0.0;
float wiperTargetAngle  = 0.0;

enum WiperServoState {
  WIPER_IDLE,          // Parked at center (90 deg)
  WIPER_SWEEP_PLUS90,  // Sweeping to +90 deg (180 deg)
  WIPER_PAUSE_PLUS90,  // Brief pause at +90 deg
  WIPER_SWEEP_MINUS90, // Sweeping to -90 deg (0 deg)
  WIPER_PAUSE_MINUS90, // Brief pause at -90 deg
  WIPER_RETURN_CENTER  // Returning to Center (90 deg)
};

WiperServoState wiperState = WIPER_IDLE;
unsigned long wiperLastStep = 0;
unsigned long wiperPauseStart = 0;
bool isAutoCleaningCycle = false;
const unsigned long WIPER_STEP_INTERVAL = 35; // Very slow smooth 35ms step
const float WIPER_STEP_DEG = 0.5;             // 0.5 deg per step (~12.6s per 180 deg pass)

// Directly set wiper angle (0 to 180 degrees)
void setWiperServoAngle(int angle) {
  angle = constrain(angle, WIPER_MIN_ANGLE, WIPER_MAX_ANGLE);
  wiperTargetAngle = angle;
  wiperCurrentAngle = angle;
  wiperServo.write(angle);
}

// Start moving to +90 deg (180 deg)
void startWiperPlus90() {
  wiperState = WIPER_SWEEP_PLUS90;
  wiperTargetAngle = WIPER_MAX_ANGLE;
  Serial.println("WIPER SERVO: Sweeping to +90 deg (180 deg)...");
}

// Start moving to -90 deg (0 deg)
void startWiperMinus90() {
  wiperState = WIPER_SWEEP_MINUS90;
  wiperTargetAngle = WIPER_MIN_ANGLE;
  Serial.println("WIPER SERVO: Sweeping to -90 deg (0 deg)...");
}

// Return to Center (90 deg) & stop continuous cleaning
void centerWiper() {
  isAutoCleaningCycle = false;
  wiperState = WIPER_RETURN_CENTER;
  wiperTargetAngle = WIPER_CENTER_ANGLE;
  stopCleanServo();
  Serial.println("WIPER SERVO: Returning to Center 90 deg...");
}

// Stop / Park wiper at center
void stopWiper() {
  wiperState = WIPER_IDLE;
  isAutoCleaningCycle = false;
  wiperTargetAngle = WIPER_CENTER_ANGLE;
  wiperCurrentAngle = WIPER_CENTER_ANGLE;
  wiperServo.write(WIPER_CENTER_ANGLE);
  stopCleanServo(); // Also park Pin 14 cleaning servo at 0 deg
  Serial.println("WIPER SERVO: Parked at Center 90 deg (IDLE)");
}

// Trigger continuous slow +/-90 deg sweep cleaning cycle
void triggerWiperFullCycle() {
  isAutoCleaningCycle = true;
  startWiperPlus90();
  Serial.println("WIPER SERVO: Starting Continuous Slow +/-90 deg Cleaning Sweep!");
}

// Non-blocking smooth state machine for the wiper servo
void updateWiperMovement() {
  unsigned long now = millis();

  switch (wiperState) {
    case WIPER_SWEEP_PLUS90:
      if (now - wiperLastStep >= WIPER_STEP_INTERVAL) {
        wiperLastStep = now;
        if (wiperCurrentAngle < WIPER_MAX_ANGLE) {
          wiperCurrentAngle += WIPER_STEP_DEG;
          if (wiperCurrentAngle > WIPER_MAX_ANGLE) wiperCurrentAngle = WIPER_MAX_ANGLE;
          wiperServo.write((int)wiperCurrentAngle);
          if (cleanState == CLEAN_IDLE) cleanServo.write((int)wiperCurrentAngle);
        } else {
          // Reached +90 deg (180 deg)
          if (isAutoCleaningCycle) {
            wiperState = WIPER_PAUSE_PLUS90;
            wiperPauseStart = now;
          } else {
            wiperState = WIPER_IDLE;
          }
        }
      }
      break;

    case WIPER_PAUSE_PLUS90:
      if (now - wiperPauseStart >= 300) {
        startWiperMinus90();
      }
      break;

    case WIPER_SWEEP_MINUS90:
      if (now - wiperLastStep >= WIPER_STEP_INTERVAL) {
        wiperLastStep = now;
        if (wiperCurrentAngle > WIPER_MIN_ANGLE) {
          wiperCurrentAngle -= WIPER_STEP_DEG;
          if (wiperCurrentAngle < WIPER_MIN_ANGLE) wiperCurrentAngle = WIPER_MIN_ANGLE;
          wiperServo.write((int)wiperCurrentAngle);
          if (cleanState == CLEAN_IDLE) cleanServo.write((int)wiperCurrentAngle);
        } else {
          // Reached -90 deg (0 deg)
          if (isAutoCleaningCycle) {
            wiperState = WIPER_PAUSE_MINUS90;
            wiperPauseStart = now;
          } else {
            wiperState = WIPER_IDLE;
          }
        }
      }
      break;

    case WIPER_PAUSE_MINUS90:
      if (now - wiperPauseStart >= 300) {
        if (isAutoCleaningCycle) {
          startWiperPlus90(); // Continue sweeping +90 and -90 while cleaning
        } else {
          centerWiper();
        }
      }
      break;

    case WIPER_RETURN_CENTER:
      if (now - wiperLastStep >= WIPER_STEP_INTERVAL) {
        wiperLastStep = now;
        if (wiperCurrentAngle < WIPER_CENTER_ANGLE) {
          wiperCurrentAngle += 1.5;
          if (wiperCurrentAngle > WIPER_CENTER_ANGLE) wiperCurrentAngle = WIPER_CENTER_ANGLE;
        } else if (wiperCurrentAngle > WIPER_CENTER_ANGLE) {
          wiperCurrentAngle -= 1.5;
          if (wiperCurrentAngle < WIPER_CENTER_ANGLE) wiperCurrentAngle = WIPER_CENTER_ANGLE;
        }
        wiperServo.write((int)wiperCurrentAngle);
        if (cleanState == CLEAN_IDLE) cleanServo.write((int)wiperCurrentAngle);
        if (abs(wiperCurrentAngle - WIPER_CENTER_ANGLE) < 1.0) {
          wiperCurrentAngle = WIPER_CENTER_ANGLE;
          wiperServo.write(WIPER_CENTER_ANGLE);
          if (cleanState == CLEAN_IDLE) cleanServo.write(WIPER_CENTER_ANGLE);
          wiperState = WIPER_IDLE;
          isAutoCleaningCycle = false;
          Serial.println("WIPER SERVO: Full +/-90 deg Cycle Completed! Parked at 90 deg.");
        }
      }
      break;

    case WIPER_IDLE:
    default:
      break;
  }
}

// =================================================
//        VOLTAGE SENSOR (PIN 33 ADC)
// =================================================
const float VOLTAGE_DIVIDER_RATIO = 5.0; // Standard 25V sensor module (5:1 divider)

float readVoltage() {
  long total = 0;
  for (int i = 0; i < 15; i++) {
    total += analogRead(VOLTAGE_PIN);
    delayMicroseconds(80);
  }
  float avgAdc = total / 15.0;
  float pinVoltage = (avgAdc / 4095.0) * 3.3;
  float actualVoltage = pinVoltage * VOLTAGE_DIVIDER_RATIO;
  return actualVoltage;
}

// =================================================
//                  LDR READING
// =================================================
int readAverage(int pin) {
  long total = 0;
  for (int i = 0; i < 10; i++) {
    total += analogRead(pin);
    delayMicroseconds(200);
  }
  return total / 10;
}

// =================================================
//                  SERVO TRACKING
// =================================================
void trackSunlight() {
  unsigned long now = millis();

  if (now - lastTrack >= TRACK_INTERVAL) {
    lastTrack = now;

    int rawLeft  = readAverage(LEFT_LDR);
    int rawRight = readAverage(RIGHT_LDR);

    static float smoothLeft = -1;
    static float smoothRight = -1;
    if (smoothLeft < 0) smoothLeft = rawLeft;
    if (smoothRight < 0) smoothRight = rawRight;
    smoothLeft  = smoothLeft  * 0.80f + rawLeft  * 0.20f;
    smoothRight = smoothRight * 0.80f + rawRight * 0.20f;

    leftLDR  = (int)(smoothLeft + 0.5f);
    rightLDR = (int)(smoothRight + 0.5f);

    // Dual-LDR differential tracking when both LDRs are active;
    // Smooth deadband proportional tracking when only one LDR is active.
    if (leftLDR >= 15 && rightLDR >= 15) {
      int difference = leftLDR - rightLDR;

      if (difference > SENSITIVITY) {
        targetAngle -= STEP_ANGLE;
      } else if (difference < -SENSITIVITY) {
        targetAngle += STEP_ANGLE;
      }

      targetAngle = constrain(targetAngle, MIN_ANGLE, MAX_ANGLE);
    } else if (leftLDR >= 15) {
      float mapped = constrain(map(leftLDR, 150, 2200, MAX_ANGLE, MIN_ANGLE), MIN_ANGLE, MAX_ANGLE);
      if (abs(mapped - targetAngle) >= 4.0f) {
        targetAngle = mapped;
      }
    } else if (rightLDR >= 15) {
      float mapped = constrain(map(rightLDR, 150, 2200, MIN_ANGLE, MAX_ANGLE), MIN_ANGLE, MAX_ANGLE);
      if (abs(mapped - targetAngle) >= 4.0f) {
        targetAngle = mapped;
      }
    }
  }

  if (now - lastServo >= SERVO_INTERVAL) {
    lastServo = now;

    currentAngle += (targetAngle - currentAngle) * SMOOTHING;

    if (abs(targetAngle - currentAngle) < 0.15) {
      currentAngle = targetAngle;
    }

    int angleToWrite = (int)(currentAngle + 0.5);
    static int lastWrittenAngle = -1;
    if (angleToWrite != lastWrittenAngle) {
      trackerServo.write(angleToWrite);
      lastWrittenAngle = angleToWrite;
    }
  }
}

// =================================================
//                TEMPERATURE SETTINGS
// =================================================
OneWire oneWire(TEMP_PIN);
DallasTemperature sensors(&oneWire);

float temperature      = -127.0;
bool  temperatureValid = false;

const float TEMP_ON_THRESHOLD  = 30.0;
const float TEMP_OFF_THRESHOLD = 28.0;

const unsigned long TEMP_INTERVAL        = 1000;
const unsigned long TEMP_CONVERSION_TIME = 750;

unsigned long lastTempRequest   = 0;
bool          conversionPending = false;

// =================================================
//                   PUMP SETTINGS
// =================================================
bool pumpOn     = false;
bool manualMode = false;  // false = AUTO (Temp controls), true = MANUAL (App controls)

// =================================================
//                  STATUS SETTINGS
// =================================================
unsigned long lastStatus = 0;

// =================================================
//           ESP32-CAM UART LINK (PINS 13 & 14)
// =================================================
String camIp = "";
bool camOnline = false;
unsigned long camLastSeen = 0;
String camSerialBuf = "";

void updateCameraLink() {
  while (Serial2.available() > 0) {
    char ch = (char)Serial2.read();
    if (ch == '\n' || ch == '\r') {
      camSerialBuf.trim();
      if (camSerialBuf.length() > 0) {
        camOnline = true;
        camLastSeen = millis();

        // Parse IP reported by ESP32-CAM (e.g. "IP:192.168.1.50" or "http://192.168.1.50")
        String lower = camSerialBuf;
        lower.toLowerCase();
        int idx = lower.indexOf("ip:");
        if (idx >= 0) {
          String ipPart = camSerialBuf.substring(idx + 3);
          ipPart.trim();
          int spaceIdx = ipPart.indexOf(' ');
          if (spaceIdx > 0) ipPart = ipPart.substring(0, spaceIdx);
          if (ipPart.length() >= 7) camIp = ipPart;
        } else if (lower.startsWith("http://")) {
          String ipPart = camSerialBuf.substring(7);
          int slashIdx = ipPart.indexOf('/');
          if (slashIdx > 0) ipPart = ipPart.substring(0, slashIdx);
          if (ipPart.length() >= 7) camIp = ipPart;
        }
        Serial.print("ESP-CAM (Pin 13/14): ");
        Serial.println(camSerialBuf);
      }
      camSerialBuf = "";
    } else if (camSerialBuf.length() < 128) {
      camSerialBuf += ch;
    }
  }
  if (camOnline && (millis() - camLastSeen > 15000)) {
    camOnline = false;
  }
}

// =================================================
//                  PUMP RELAY CONTROL
// =================================================
void setPump(bool state) {
  bool changed = (pumpOn != state);
  pumpOn = state;

  if (RELAY_ACTIVE_LOW) {
    digitalWrite(RELAY_PIN, state ? LOW : HIGH);
  } else {
    digitalWrite(RELAY_PIN, state ? HIGH : LOW);
  }

  // Visual confirmation on ESP32 board
  digitalWrite(ONBOARD_LED, state ? HIGH : LOW);

  // Rotate wiper servo slowly +90 and -90 continuously while motor/pump is ON
  if (state && wiperState == WIPER_IDLE) {
    triggerWiperFullCycle();
  } else if (!state && isAutoCleaningCycle) {
    centerWiper();
  }

  if (changed) {
    Serial.print("PUMP: ");
    Serial.println(state ? "ON" : "OFF");
  }
}

// =================================================
//              TEMPERATURE READING
// =================================================
void updateTemperature() {
  unsigned long now = millis();

  if (!conversionPending && now - lastTempRequest >= TEMP_INTERVAL) {
    sensors.requestTemperatures();
    lastTempRequest   = now;
    conversionPending = true;
  }

  if (conversionPending && now - lastTempRequest >= TEMP_CONVERSION_TIME) {
    float reading = sensors.getTempCByIndex(0);
    conversionPending = false;

    if (reading != DEVICE_DISCONNECTED_C && reading >= -55.0 && reading <= 125.0) {
      temperature      = reading;
      temperatureValid = true;
    } else {
      temperature      = -127.0;
      temperatureValid = false;
    }
  }
}

// =================================================
//             AUTOMATIC PUMP CONTROL
// =================================================
void automaticPumpControl() {
  if (manualMode) return; // User has taken manual control

  if (!temperatureValid) {
    setPump(false);
    return;
  }

  if (temperature >= TEMP_ON_THRESHOLD) {
    setPump(true);
  } else if (temperature <= TEMP_OFF_THRESHOLD) {
    setPump(false);
  }
}

// =================================================
//                 CORS HEADERS
// =================================================
void sendCORS() {
  server.sendHeader("Access-Control-Allow-Origin",  "*");
  server.sendHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  server.sendHeader("Access-Control-Allow-Headers", "*");
}

// =================================================
//                 STATUS JSON
// =================================================
void handleStatus() {
  sendCORS();

  String wiperStr = "CENTER_90";
  if (wiperState == WIPER_SWEEP_PLUS90)       wiperStr = "+90_DEG";
  else if (wiperState == WIPER_SWEEP_MINUS90) wiperStr = "-90_DEG";
  else if (wiperState == WIPER_RETURN_CENTER) wiperStr = "RETURNING";
  else if (wiperState == WIPER_PAUSE_PLUS90 || wiperState == WIPER_PAUSE_MINUS90) wiperStr = "PAUSED";

  String json = "{";
  json += "\"leftLdr\":"       + String(leftLDR) + ",";
  json += "\"rightLdr\":"      + String(rightLDR) + ",";
  json += "\"servo\":"         + String(currentAngle, 1) + ",";
  json += "\"temp\":";
  json += temperatureValid ? String(temperature, 2) : "null";
  json += ",";
  json += "\"voltage\":"          + String(readVoltage(), 2) + ",";
  json += "\"tempValid\":"     + String(temperatureValid ? "true" : "false") + ",";
  json += "\"pump\":"          + String(pumpOn ? "true" : "false") + ",";
  json += "\"pumpMode\":\""    + String(manualMode ? "manual" : "auto") + "\",";
  json += "\"wiper\":\""       + wiperStr + "\",";
  json += "\"wiperAngle\":"    + String((int)wiperCurrentAngle) + ",";
  json += "\"wiperPin\":32,";
  json += "\"cleanServoAngle\":" + String((int)cleanCurrentAngle) + ",";
  json += "\"cleanServoPin\":14,";
  json += "\"camConnected\":"  + String(camOnline ? "true" : "false") + ",";
  json += "\"camIp\":\""       + camIp + "\",";
  json += "\"camPins\":\"13,14\",";
  json += "\"connected\":true";
  json += "}";

  server.send(200, "application/json", json);
}

// =================================================
//                 PUMP CONTROL API
// =================================================
void handlePumpOn() {
  sendCORS();
  manualMode = true;
  setPump(true);
  server.send(200, "application/json", "{\"success\":true,\"pump\":true,\"mode\":\"manual\"}");
}

void handlePumpOff() {
  sendCORS();
  manualMode = true;
  setPump(false);
  server.send(200, "application/json", "{\"success\":true,\"pump\":false,\"mode\":\"manual\"}");
}

void handlePump() {
  sendCORS();
  if (server.hasArg("state")) {
    String val = server.arg("state");
    val.toLowerCase();
    if (val == "1" || val == "on" || val == "true") {
      handlePumpOn();
      return;
    } else if (val == "0" || val == "off" || val == "false") {
      handlePumpOff();
      return;
    }
  }
  handleStatus();
}

void handleMode() {
  sendCORS();
  if (server.hasArg("value")) {
    String m = server.arg("value");
    m.toLowerCase();
    if (m == "auto") {
      manualMode = false;
      automaticPumpControl();
      server.send(200, "application/json", "{\"success\":true,\"mode\":\"auto\"}");
      return;
    } else if (m == "manual") {
      manualMode = true;
      server.send(200, "application/json", "{\"success\":true,\"mode\":\"manual\"}");
      return;
    }
  }
  server.send(400, "application/json", "{\"error\":\"Use value=auto or value=manual\"}");
}

// =================================================
//             WIPER SERVO API (+/-90 DEG)
// =================================================
void handleWiperCycle() {
  sendCORS();
  triggerWiperFullCycle();
  server.send(200, "application/json", "{\"success\":true,\"wiper\":\"CYCLE_PLUS_MINUS_90_STARTED\",\"pin\":32}");
}

void handleWiperForward() {
  sendCORS();
  isAutoCleaningCycle = false;
  startWiperPlus90();
  server.send(200, "application/json", "{\"success\":true,\"wiper\":\"SWEEP_PLUS_90\",\"targetDeg\":180,\"pin\":32}");
}

void handleWiperBackward() {
  sendCORS();
  isAutoCleaningCycle = false;
  startWiperMinus90();
  server.send(200, "application/json", "{\"success\":true,\"wiper\":\"SWEEP_MINUS_90\",\"targetDeg\":0,\"pin\":32}");
}

void handleWiperCenter() {
  sendCORS();
  isAutoCleaningCycle = false;
  centerWiper();
  server.send(200, "application/json", "{\"success\":true,\"wiper\":\"CENTER_90\",\"targetDeg\":90,\"pin\":32}");
}

void handleWiperStop() {
  sendCORS();
  stopWiper();
  server.send(200, "application/json", "{\"success\":true,\"wiper\":\"STOPPED_CENTER_90\",\"targetDeg\":90,\"pin\":32}");
}

void handleWiperAngle() {
  sendCORS();
  if (server.hasArg("deg")) {
    int deg = server.arg("deg").toInt();
    setWiperServoAngle(deg);
    server.send(200, "application/json", "{\"success\":true,\"wiperAngle\":" + String(deg) + "}");
    return;
  }
  server.send(400, "application/json", "{\"error\":\"Missing deg parameter (0-180)\"}");
}

// =================================================
//            ESP32-CAM API (PINS 13 & 14)
// =================================================
void handleCamStatus() {
  sendCORS();
  String json = "{";
  json += "\"camConnected\":" + String(camOnline ? "true" : "false") + ",";
  json += "\"camIp\":\"" + camIp + "\",";
  json += "\"rxPin\":13,\"txPin\":14";
  json += "}";
  server.send(200, "application/json", json);
}

void handleCamCapture() {
  sendCORS();
  Serial2.println("CAPTURE");
  server.send(200, "application/json", "{\"success\":true,\"cmd\":\"CAPTURE\",\"camIp\":\"" + camIp + "\"}");
}

void handleCamFlash() {
  sendCORS();
  bool on = false;
  if (server.hasArg("state")) {
    String v = server.arg("state");
    v.toLowerCase();
    on = (v == "1" || v == "on" || v == "true");
  }
  Serial2.println(on ? "FLASH_ON" : "FLASH_OFF");
  server.send(200, "application/json", "{\"success\":true,\"flash\":" + String(on ? "true" : "false") + "}");
}

void handleCleanServo() {
  sendCORS();
  triggerCleanServo90();
  server.send(200, "application/json", "{\"success\":true,\"cleanServo\":\"ROTATE_90\",\"pin\":14}");
}

// =================================================
//               SERIAL COMMANDS
// =================================================
void handleSerialCommands() {
  while (Serial.available() > 0) {
    char cmd = Serial.read();

    // Pump commands
    if (cmd == '1') {
      manualMode = true;
      setPump(true);
      Serial.println("MANUAL MODE: PUMP ON");
    } else if (cmd == '0') {
      manualMode = true;
      setPump(false);
      Serial.println("MANUAL MODE: PUMP OFF");
    } else if (cmd == 'A' || cmd == 'a') {
      manualMode = false;
      Serial.println("AUTO MODE ENABLED");
      automaticPumpControl();
    }

    // Wiper servo +/-90 deg sweep commands
    else if (cmd == 'W' || cmd == 'w' || cmd == '2') {
      triggerWiperFullCycle();
      Serial.println("WIPER SERVO: Full +/-90 deg Sweep Cycle Triggered!");
    } else if (cmd == 'F' || cmd == 'f' || cmd == '+') {
      isAutoCleaningCycle = false;
      startWiperPlus90();
      Serial.println("WIPER SERVO: Sweeping +90 deg (180 deg)");
    } else if (cmd == 'B' || cmd == 'b' || cmd == '-') {
      isAutoCleaningCycle = false;
      startWiperMinus90();
      Serial.println("WIPER SERVO: Sweeping -90 deg (0 deg)");
    } else if (cmd == 'C' || cmd == 'c' || cmd == 'S' || cmd == 's') {
      centerWiper();
      Serial.println("WIPER SERVO: Centering to 90 deg");
    }

    // Cleaning Servo (Pin 14 - 90 deg)
    else if (cmd == 'K' || cmd == 'k') {
      triggerCleanServo90();
    } else if (cmd == 'M' || cmd == 'm') {
      setCleanServoManual(95);
    } else if (cmd == 'N' || cmd == 'n') {
      setCleanServoManual(0);
    } else if (cmd == 'X' || cmd == 'x') {
      int ang = Serial.parseInt();
      ang = constrain(ang, MIN_ANGLE, MAX_ANGLE);
      targetAngle = ang;
      currentAngle = ang;
      trackerServo.write(ang);
      Serial.print("TRACKER SERVO: Manual angle ");
      Serial.println(ang);
    }
  }
}

// =================================================
//                   ROOT WEB PAGE
// =================================================
void handleRoot() {
  sendCORS();

  String html = "<!DOCTYPE html><html><head><title>SolarFlow ESP32</title></head><body>";
  html += "<h1>SolarFlow ESP32 Controller</h1>";
  html += "<p>Water Pump: Pin 26 | Wiper Servo: Pin 27 (+/-90 deg) | Tracker Servo: Pin 18 | Voltage: Pin 33</p>";
  html += "<p><a href='/status'>Status JSON</a></p>";
  html += "<p><a href='/wiper/cycle'>Run Wiper +/-90 Sweep Cycle</a></p>";
  html += "<p><a href='/wiper/plus90'>Wiper +90 Deg</a> | <a href='/wiper/center'>Center 90 Deg</a> | <a href='/wiper/minus90'>Wiper -90 Deg</a></p>";
  html += "<p><a href='/pump/on'>Pump ON</a> | <a href='/pump/off'>Pump OFF</a></p>";
  html += "</body></html>";

  server.send(200, "text/html", html);
}

// =================================================
//                     SETUP
// =================================================
void setupWiFi() {
  WiFi.mode(WIFI_AP_STA);
  WiFi.softAP(AP_SSID, AP_PASSWORD);

  Serial.println();
  Serial.print("AP Started. SSID: ");
  Serial.print(AP_SSID);
  Serial.print(" | IP: ");
  Serial.println(WiFi.softAPIP());

  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  Serial.print("Connecting to Wi-Fi: ");
  Serial.println(WIFI_SSID);

  int tries = 0;
  while (WiFi.status() != WL_CONNECTED && tries < 15) {
    delay(500);
    Serial.print(".");
    tries++;
  }

  if (WiFi.status() == WL_CONNECTED) {
    Serial.println();
    Serial.print("WiFi Connected! STA IP: ");
    Serial.println(WiFi.localIP());
  } else {
    Serial.println("STA Connect timeout, using AP mode & Bridge.");
  }
}

void setup() {
  Serial.begin(115200);
  analogReadResolution(12);
  analogSetAttenuation(ADC_11db);

  // Allocate dedicated PWM timers for all 3 servos (Pin 18, Pin 32, Pin 14)
  ESP32PWM::allocateTimer(0);
  ESP32PWM::allocateTimer(1);
  ESP32PWM::allocateTimer(2);
  ESP32PWM::allocateTimer(3);

  pinMode(LEFT_LDR, INPUT);
  pinMode(RIGHT_LDR, INPUT);
  pinMode(VOLTAGE_PIN, INPUT);

  // Water Pump Relay (Pin 26)
  pinMode(RELAY_PIN, OUTPUT);
  digitalWrite(RELAY_PIN, RELAY_ACTIVE_LOW ? HIGH : LOW);
  pumpOn = false;

  // Visual Indicator LED
  pinMode(ONBOARD_LED, OUTPUT);
  digitalWrite(ONBOARD_LED, LOW);

  // Sun Tracker Servo (Pin 18 PWM)
  trackerServo.setPeriodHertz(50);
  trackerServo.attach(SERVO_PIN, 500, 2400);
  trackerServo.write(90);

  // Robotic Wiper Servo Motor (Pin 32 PWM - moves +/-90 degrees)
  wiperServo.setPeriodHertz(50);
  wiperServo.attach(WIPER_SERVO_PIN, 500, 2400);
  wiperServo.write(WIPER_CENTER_ANGLE);

  // Dedicated Cleaning Servo Motor (Pin 14 PWM - rotates 90 degrees)
  cleanServo.setPeriodHertz(50);
  cleanServo.attach(CLEAN_SERVO_PIN, 500, 2400);
  cleanServo.write(CLEAN_HOME_ANGLE);

  // DS18B20 Temp
  sensors.begin();
  sensors.setResolution(12);
  sensors.setWaitForConversion(false);

  // ESP32-CAM UART2 RX (GPIO 13 only; GPIO 14 is used by Clean Servo)
  Serial2.begin(115200, SERIAL_8N1, CAM_RX_PIN, -1);

  Serial.println();
  Serial.println("====================================================");
  Serial.println(" SolarFlow ESP32 Tracker + Pump + Robotic Wiper Servo");
  Serial.println("====================================================");
  Serial.println("Pins: Pump=26, WiperServo=32 (+/-90 deg), CleanServo=14 (90 deg), Servo=18, Temp=4, Volt=33");

  setupWiFi();

  // Web routes
  server.on("/",               HTTP_GET, handleRoot);
  server.on("/status",         HTTP_GET, handleStatus);
  server.on("/pump",           HTTP_GET, handlePump);
  server.on("/pump/on",        HTTP_GET, handlePumpOn);
  server.on("/pump/off",       HTTP_GET, handlePumpOff);
  server.on("/mode",           HTTP_GET, handleMode);
  server.on("/wiper/cycle",    HTTP_GET, handleWiperCycle);
  server.on("/wiper/forward",  HTTP_GET, handleWiperForward);
  server.on("/wiper/plus90",   HTTP_GET, handleWiperForward);
  server.on("/wiper/backward", HTTP_GET, handleWiperBackward);
  server.on("/wiper/minus90",  HTTP_GET, handleWiperBackward);
  server.on("/wiper/center",   HTTP_GET, handleWiperCenter);
  server.on("/wiper/stop",     HTTP_GET, handleWiperStop);
  server.on("/wiper/angle",    HTTP_GET, handleWiperAngle);
  server.on("/cam/status",     HTTP_GET, handleCamStatus);
  server.on("/cam/capture",    HTTP_GET, handleCamCapture);
  server.on("/cam/flash",      HTTP_GET, handleCamFlash);
  server.on("/clean/servo",    HTTP_GET, handleCleanServo);

  server.onNotFound([]() {
    sendCORS();
    if (server.method() == HTTP_OPTIONS) server.send(204);
    else server.send(404, "text/plain", "Not Found");
  });

  server.begin();
  Serial.println("HTTP Server active on port 80.");
}

// =================================================
//                   MAIN LOOP
// =================================================
void loop() {
  server.handleClient();
  trackSunlight();
  updateTemperature();
  automaticPumpControl();
  handleSerialCommands();
  updateCameraLink();    // Reads ESP32-CAM status/IP on Pin 13
  updateWiperMovement(); // Runs the +/-90 deg servo sweep smoothly
  updateCleanServoMovement(); // Runs the Pin 14 90-deg cleaning servo

  unsigned long now = millis();
  if (now - lastStatus >= 1000) {
    lastStatus = now;

    Serial.print("Left LDR: ");
    Serial.print(leftLDR);
    Serial.print(" | Right LDR: ");
    Serial.print(rightLDR);
    Serial.print(" | Servo: ");
    Serial.print(currentAngle, 1);
    Serial.print(" deg | Temperature: ");
    if (temperatureValid) {
      Serial.print(temperature, 2);
      Serial.print(" C");
    } else {
      Serial.print("Sensor Error");
    }
    Serial.print(" | Voltage: ");
    Serial.print(readVoltage(), 2);
    Serial.print(" V");
    Serial.print(" | Pump: ");
    Serial.print(pumpOn ? "ON" : "OFF");
    Serial.print(" | Mode: ");
    Serial.print(manualMode ? "MANUAL" : "AUTO");
    Serial.print(" | Cam: ");
    Serial.print(camOnline ? (camIp.length() > 0 ? camIp : "ONLINE") : "OFFLINE");
    Serial.print(" | Wiper: ");
    if (wiperState == WIPER_SWEEP_PLUS90)       Serial.println("SWEEP_+90");
    else if (wiperState == WIPER_SWEEP_MINUS90) Serial.println("SWEEP_-90");
    else if (wiperState == WIPER_RETURN_CENTER) Serial.println("RETURNING");
    else if (wiperState == WIPER_PAUSE_PLUS90 || wiperState == WIPER_PAUSE_MINUS90) Serial.println("PAUSED");
    else {
      Serial.print("CENTER_90 (");
      Serial.print((int)wiperCurrentAngle);
      Serial.println(" deg)");
    }
  }
}
