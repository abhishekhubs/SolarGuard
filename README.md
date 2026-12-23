
# ☀️ SolarGuard — Smart IoT Solar Panel Monitoring, Tracking & AI Cleaning System

**SolarGuard** is a full-stack IoT and AI-powered solar panel management platform built with **React Native (Expo)**, **ESP32**, **ESP32-CAM**, **Node.js**, and **YOLOv8n (Flask)**. It monitors a **12V / 12W** solar array in real time, tracks sunlight automatically using LDR sensors, detects surface defects (dust, bird droppings, snow, electrical damage) via live camera vision, and triggers automated or manual cleaning and cooling cycles.

---

## ✨ Key Features

- **Real-Time Hardware Telemetry**: Live voltage (`GPIO 33`), current, wattage (`W`), DS18B20 panel temperature (`GPIO 4`), LDR irradiance (`GPIO 34` & `35`), and servo angles synced over a local Node.js Serial-to-HTTP bridge (`port 5005`).
- **Automated Sun Tracking (`GPIO 18`)**: Smooth EMA-filtered LDR tracking with automatic Dual-LDR differential mode and Single-LDR proportional fallback.
- **AI Defect Detection (`ESP32-CAM` + `YOLOv8n`)**: Live `640×480` MJPEG stream processed by a custom-trained **YOLOv8n** model (`best.pt`) classifying `Clean`, `Dusty`, `Bird-drop`, `Electrical-damage`, and `Snow-Covered` panels in real time (`port 5000`).
- **Remote Flash LED Control (`GPIO 4`)**: Toggle the ESP32-CAM's onboard bright white Flash LED ON/OFF directly from the mobile app.
- **Automated & Manual Cleaning (`GPIO 14`, `GPIO 32`, `GPIO 26`)**:
  - Automatically triggers a cleaning cycle when **YOLOv8n detects `Dusty` (< 85% confidence)** or via manual app controls.
  - Water pump relay (`GPIO 26`) + slow `0°–95°` cleaning servo sweep (`GPIO 14` & `GPIO 32`).
- **Thermal Cooling & Analytics**: Automatic pump cooling above `30°C` (or manual override), interactive generation curves with touch inspection, and 7-day location-based weather & solar forecasts.

---

## 🏗️ System Architecture

```text
┌──────────────────────┐      Wi-Fi / HTTP (Port 5000)      ┌──────────────────────────────┐
│     ESP32-CAM        │ ─────────────────────────────────► │  YOLOv8n Flask Server        │
│  (AI-Thinker OV2640) │   MJPEG :81/stream & /flash        │  (esp32_cam_server.py)       │
└──────────────────────┘                                    └──────────────┬───────────────┘
                                                                           │ /api/status
                                                                           │ /last_frame.jpg
┌──────────────────────┐      USB Serial (115200 baud)      ┌──────────────▼───────────────┐
│  ESP32 Dev Module    │ ◄────────────────────────────────► │  Node.js Hardware Bridge     │
│  (Tracker + Relays)  │      COM Port (Auto-Detected)      │  (hardware_bridge.js :5005)  │
└──────────────────────┘                                    └──────────────┬───────────────┘
                                                                           │ /status, /pump/*
                                                                           │ /wiper/*, /clean/*
                                                                           ▼
                                                            ┌──────────────────────────────┐
                                                            │  SolarGuard Mobile App       │
                                                            │  (React Native / Expo Go)    │
                                                            └──────────────────────────────┘
```

---

## 📌 ESP32 Hardware Pinout

### Main ESP32 Controller (`hardware/esp32_solar_tracker.ino`)
| Component | ESP32 GPIO | Mode | Function |
| :--- | :---: | :--- | :--- |
| **Left LDR Sensor** | `GPIO 34` | Analog In (`ADC1`) | Primary sunlight intensity reading |
| **Right LDR Sensor** | `GPIO 35` | Analog In (`ADC1`) | Differential sun tracking |
| **Voltage Sensor (0–25V)** | `GPIO 33` | Analog In (`5:1` divider) | Live 12V solar panel voltage |
| **Sun Tracker Servo** | `GPIO 18` | PWM (`50 Hz`) | Smooth `0°–180°` panel positioning |
| **Water Pump Relay** | `GPIO 26` | Digital Out (Active LOW) | Spray / thermal cooling pump |
| **Wiper Servo** | `GPIO 32` | PWM (`50 Hz`) | Slow `0°–95°` cleaning sweep |
| **Cleaning Servo** | `GPIO 14` | PWM (`50 Hz`) | `0°–95°` auto/manual cleaning arm |
| **DS18B20 Temp Sensor** | `GPIO 4` | OneWire Bus | Real-time panel temperature (°C) |
| **Onboard Status LED** | `GPIO 2` | Digital Out | Pump active visual indicator |

### ESP32-CAM Module (`esp32_solar_detector/esp32_cam_firmware/esp32_cam_firmware.ino`)
- **Board**: AI-Thinker ESP32-CAM (`OV2640` at `640×480` VGA, `CAMERA_GRAB_LATEST`)
- **Flash LED**: `GPIO 4` controlled via `GET /flash?state=1|0`
- **Endpoints**: `http://<CAM_IP>:81/stream` (MJPEG) and `http://<CAM_IP>/capture` (JPEG)

---

## 📁 Project Structure

```text
solar_app/
├── App.js                              # Root navigation & AppProvider
├── hardware_bridge.js                  # Node.js Serial-to-HTTP bridge (port 5005)
├── START_ESP32_BRIDGE.bat              # One-click bridge launcher
├── OPEN_FIREWALL_PORT.bat              # Windows firewall rule helper (5000 / 5005)
├── hardware/
│   ├── esp32_solar_tracker.ino         # Main ESP32 Arduino sketch
│   └── esp32_solar_tracker/            # PlatformIO project for ESP32 tracker
├── esp32_solar_detector/
│   ├── esp32_cam_server.py             # Flask + YOLOv8n live detection server (port 5000)
│   ├── START_ESP32_CAM_DETECTOR.bat    # One-click YOLOv8n detector launcher
│   ├── weights/best.pt                 # Trained YOLOv8n solar defect weights
│   └── esp32_cam_firmware/             # PlatformIO / Arduino sketch for ESP32-CAM
└── src/
    ├── context/AppContext.js           # Global state, hardware polling & auto-clean logic
    ├── components/CurvedGraph.js       # Interactive power generation curve
    └── screens/
        ├── DashboardScreen.js          # Home telemetry, weather, power graph & live CAM feed
        ├── LivePanelStatusScreen.js    # Live sensor & actuator status
        ├── CleaningScreen.js           # Auto/manual cleaning & 0°–95° servo controls
        ├── CoolingScreen.js            # Thermal management & pump control
        ├── EnergyAnalyticsScreen.js    # Hourly/Daily/Weekly energy analytics
        ├── WeatherForecastScreen.js    # 7-day weather & solar irradiance forecast
        ├── AIInsightsScreen.js         # AI optimization recommendations
        ├── FaultsMaintenanceScreen.js  # Diagnostics & fault logs
        ├── SchedulingScreen.js         # Automated cleaning schedules
        └── SettingsScreen.js           # Hardware IP & system preferences
```

---

## 🚀 Getting Started

### 1. Mobile App (React Native / Expo)
```bash
npm install
npx expo start
```
Create a `.env` file if using a custom OpenWeatherMap key:
```env
EXPO_PUBLIC_WEATHER_API_KEY=your_openweathermap_api_key
```

### 2. ESP32 Hardware Bridge (`port 5005`)
Connect your ESP32 via USB and run:
```bash
npm run bridge
```
*(Or double-click `START_ESP32_BRIDGE.bat` on Windows.)*

### 3. YOLOv8n ESP32-CAM Detector (`port 5000`)
```bash
cd esp32_solar_detector
START_ESP32_CAM_DETECTOR.bat
```
Or run manually with Python:
```bash
python esp32_cam_server.py --esp-ip <ESP32_CAM_IP> --mode esp_stream --imgsz 320
```

### 4. Flashing Firmware (PlatformIO)
```bash
# Main ESP32 Tracker
cd hardware/esp32_solar_tracker
pio run -t upload

# ESP32-CAM
cd esp32_solar_detector/esp32_cam_firmware
pio run -t upload
```

---

## 🔌 API Endpoints

### Hardware Bridge (`http://<PC_IP>:5005`)
| Endpoint | Description |
| :--- | :--- |
| `GET /status` | Live JSON telemetry (`leftLdr`, `rightLdr`, `servo`, `voltage`, `temp`, `pump`, `wiper`, `powerWatts`) |
| `GET /pump/on` \| `GET /pump/off` | Turn water pump relay ON or OFF |
| `GET /clean/servo` | Trigger `0° → 95° → 0°` cleaning sweep |
| `GET /clean/servo?angle=0\|95` | Manually position cleaning servo to `0°` or `95°` |
| `GET /wiper/cycle` \| `/wiper/stop` | Start or stop continuous wiper sweep |
| `GET /servo?angle=<0-180>` | Manually set tracker servo angle |

### YOLOv8n Detector Server (`http://<PC_IP>:5000`)
| Endpoint | Description |
| :--- | :--- |
| `GET /video_feed` | Live annotated MJPEG stream |
| `GET /last_frame.jpg` | Latest annotated JPEG frame |
| `GET /api/status` | JSON detections, confidence %, FPS, and detection history |
| `GET /api/flash?state=1\|0` | Toggle ESP32-CAM onboard Flash LED |
| `POST /api/connect` | Connect to `esp_stream`, `esp_capture`, or `webcam` |
| `POST /api/snapshot` | Save annotated frame to `esp32_solar_detector/detections/` |

---

## 📄 License
This project is licensed under the terms of the [LICENSE](LICENSE) file.
