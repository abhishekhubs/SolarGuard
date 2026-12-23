# ESP32-CAM Solar Panel Defect Detector (Portable Bundle)

Copy this entire `esp32_solar_detector` folder into your `solar_app` project folder.

## Files Included
- `esp32_cam_server.py` — Flask + YOLOv8n live detection server (`http://localhost:5000`)
- `weights/best.pt` — Trained YOLOv8n solar panel defect model (5 classes: `Bird-drop`, `Clean`, `Dusty`, `Electrical-damage`, `Snow-Covered`)
- `esp32_cam_firmware/esp32_cam_firmware.ino` — AI-Thinker ESP32-CAM Arduino firmware (WiFi: `abhishek`)
- `esp32_cam_firmware/platformio.ini` — PlatformIO config for `esp32cam`
- `requirements.txt` — Python dependencies (`torch==2.5.1`, `torchvision==0.20.1`, `ultralytics`, `flask`, `opencv-python`, `requests`)
- `START_ESP32_CAM_DETECTOR.bat` — One-click launcher

## How to Run
1. Double-click `START_ESP32_CAM_DETECTOR.bat` (or run from terminal).
2. Open **http://localhost:5000** in your browser.

## Endpoints for Your Solar App Integration
- `GET http://localhost:5000/video_feed` — Live MJPEG stream with bounding boxes
- `GET http://localhost:5000/api/status` — JSON with `connected`, `fps`, `detections`, and `history`
- `POST http://localhost:5000/api/connect` — JSON `{ "mode": "esp_stream", "esp_ip": "172.20.10.4" }`
- `POST http://localhost:5000/api/snapshot` — Saves current annotated frame to `detections/`
