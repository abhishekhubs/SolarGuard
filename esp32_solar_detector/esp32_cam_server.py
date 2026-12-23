"""
Solar Panel Defect Detector — ESP32-CAM Live Detection Server
=============================================================
Runs your trained YOLOv8n model (trained_model/yolov8_solar/weights/best.pt)
and serves a live detection dashboard at http://localhost:5000.

Supports:
  - ESP32-CAM MJPEG stream (e.g. http://<ESP_IP>:81/stream)
  - ESP32-CAM JPEG capture (e.g. http://<ESP_IP>/capture)
  - Laptop webcam (source = "webcam")
  - Image upload / sample test image inference
"""

import argparse
import io
import os
import threading
import time
from collections import deque
from datetime import datetime
from pathlib import Path

import cv2
import numpy as np
import requests
from flask import Flask, Response, jsonify, render_template_string, request
from ultralytics import YOLO

BASE_DIR = Path(__file__).resolve().parent
DEFAULT_WEIGHTS = BASE_DIR / "weights" / "best.pt"
DETECTIONS_DIR = BASE_DIR / "detections"
DETECTIONS_DIR.mkdir(exist_ok=True)

# Color palette (BGR) per class
CLASS_COLORS = {
    "Clean": (46, 204, 113),             # Green
    "Dusty": (0, 191, 255),              # Amber/Orange
    "Bird-drop": (52, 152, 219),         # Blue
    "Electrical-damage": (60, 76, 231),  # Red
    "Snow-Covered": (241, 196, 15),      # Yellow/Cyan
}

app = Flask(__name__)


class DetectorState:
    """Thread-safe shared state for video capture, YOLO inference, and metrics."""

    def __init__(self, weights_path: Path, imgsz: int = 320, conf: float = 0.25):
        if not weights_path.exists():
            raise FileNotFoundError(f"Model weights not found: {weights_path}")

        self.model = YOLO(str(weights_path))
        self.imgsz = imgsz
        self.conf = conf

        # Warmup model on dummy frame so first real frame has zero delay
        dummy = np.zeros((imgsz, imgsz, 3), dtype=np.uint8)
        self.model.predict(source=dummy, imgsz=self.imgsz, conf=self.conf, verbose=False, max_det=10)

        self.lock = threading.Lock()
        self.frame_cond = threading.Condition()
        self.raw_cond = threading.Condition()
        self.pending_raw_jpeg = None
        self.source_mode = "idle"       # "idle", "esp_stream", "esp_capture", "webcam"
        self.esp_ip = ""
        self.source_url = ""
        self.connected = False
        self.status_message = "Ready — enter your ESP32-CAM IP or upload an image to test."

        self.latest_jpeg = None
        self.latest_detections = []
        self.fps = 0.0
        self.history = deque(maxlen=25)
        self.stop_event = threading.Event()
        self.worker_thread = None
        self.reader_thread = None

    def set_conf(self, conf: float):
        with self.lock:
            self.conf = max(0.05, min(0.95, float(conf)))

    def stop_stream(self):
        self.stop_event.set()
        with self.raw_cond:
            self.raw_cond.notify_all()
        with self.frame_cond:
            self.frame_cond.notify_all()
        if self.reader_thread and self.reader_thread.is_alive():
            self.reader_thread.join(timeout=2.0)
        if self.worker_thread and self.worker_thread.is_alive():
            self.worker_thread.join(timeout=2.0)
        self.stop_event.clear()
        with self.lock:
            self.connected = False
            self.pending_raw_jpeg = None
            self.latest_jpeg = None
            self.latest_detections = []
            self.fps = 0.0

    def start_source(self, mode: str, esp_ip: str = ""):
        self.stop_stream()
        esp_ip = esp_ip.strip().rstrip("/")
        if esp_ip.startswith("http://"):
            esp_ip = esp_ip[len("http://"):]
        if esp_ip.startswith("https://"):
            esp_ip = esp_ip[len("https://"):]

        with self.lock:
            self.source_mode = mode
            self.esp_ip = esp_ip
            if mode == "esp_stream":
                host = esp_ip.split("/")[0]
                if ":" in host:
                    self.source_url = f"http://{esp_ip}" if "/" in esp_ip else f"http://{host}/stream"
                else:
                    self.source_url = f"http://{host}:81/stream"
                self.status_message = f"Connecting to ESP32-CAM stream at {self.source_url} ..."
            elif mode == "esp_capture":
                host = esp_ip.split("/")[0]
                self.source_url = f"http://{esp_ip}" if "/" in esp_ip else f"http://{host}/capture"
                self.status_message = f"Polling ESP32-CAM capture at {self.source_url} ..."
            elif mode == "webcam":
                self.source_url = "webcam:0"
                self.status_message = "Starting local webcam (index 0) ..."
            else:
                self.source_url = ""
                self.status_message = "Stopped."
                return

        self.worker_thread = threading.Thread(target=self._capture_loop, daemon=True)
        self.worker_thread.start()

    def predict_frame(self, frame: np.ndarray):
        """Run YOLOv8n inference and draw clean bounding boxes + labels."""
        with self.lock:
            conf = self.conf

        results = self.model.predict(
            source=frame,
            imgsz=self.imgsz,
            conf=conf,
            max_det=10,
            verbose=False,
        )

        annotated = frame.copy()
        detections = []

        if results and len(results) > 0:
            r = results[0]
            names = r.names
            for box in r.boxes:
                cls_id = int(box.cls[0])
                label = names.get(cls_id, str(cls_id))
                score = float(box.conf[0])
                x1, y1, x2, y2 = map(int, box.xyxy[0].tolist())
                color = CLASS_COLORS.get(label, (255, 255, 255))

                cv2.rectangle(annotated, (x1, y1), (x2, y2), color, 2)
                text = f"{label} {score * 100:.1f}%"
                (tw, th), _ = cv2.getTextSize(text, cv2.FONT_HERSHEY_SIMPLEX, 0.65, 2)
                y_text = max(y1 - 8, th + 6)
                cv2.rectangle(
                    annotated,
                    (x1, y_text - th - 6),
                    (x1 + tw + 8, y_text + 4),
                    color,
                    -1,
                )
                cv2.putText(
                    annotated,
                    text,
                    (x1 + 4, y_text),
                    cv2.FONT_HERSHEY_SIMPLEX,
                    0.65,
                    (15, 15, 15),
                    2,
                    cv2.LINE_AA,
                )

                detections.append({
                    "label": label,
                    "confidence": round(score * 100, 1),
                    "is_defect": label != "Clean",
                    "bbox": [x1, y1, x2, y2],
                })

        return annotated, detections

    def _update_output(self, annotated: np.ndarray, detections: list, fps: float):
        ok, buf = cv2.imencode(".jpg", annotated, [int(cv2.IMWRITE_JPEG_QUALITY), 90])
        if not ok:
            return
        with self.lock:
            self.latest_jpeg = buf.tobytes()
            self.latest_detections = detections
            self.fps = round(fps, 1)
            self.connected = True
            if detections:
                top = max(detections, key=lambda d: d["confidence"])
                ts = datetime.now().strftime("%H:%M:%S")
                if not self.history or self.history[0]["label"] != top["label"]:
                    self.history.appendleft({
                        "time": ts,
                        "label": top["label"],
                        "confidence": top["confidence"],
                        "is_defect": top["is_defect"],
                    })
        with self.frame_cond:
            self.frame_cond.notify_all()

    def _capture_loop(self):
        with self.lock:
            mode = self.source_mode
            url = self.source_url

        if mode == "webcam":
            cap = cv2.VideoCapture(0)
            if not cap.isOpened():
                with self.lock:
                    self.status_message = "Could not open local webcam (index 0)."
                    self.connected = False
                return
            with self.lock:
                self.status_message = "Connected to local webcam."
            try:
                while not self.stop_event.is_set():
                    t0 = time.time()
                    ret, frame = cap.read()
                    if not ret:
                        time.sleep(0.05)
                        continue
                    annotated, dets = self.predict_frame(frame)
                    fps = 1.0 / max(time.time() - t0, 1e-3)
                    self._update_output(annotated, dets, fps)
            finally:
                cap.release()
            return

        if mode == "esp_capture":
            while not self.stop_event.is_set():
                t0 = time.time()
                try:
                    resp = requests.get(url, timeout=4)
                    resp.raise_for_status()
                    arr = np.frombuffer(resp.content, dtype=np.uint8)
                    frame = cv2.imdecode(arr, cv2.IMREAD_COLOR)
                    if frame is not None:
                        annotated, dets = self.predict_frame(frame)
                        fps = 1.0 / max(time.time() - t0, 1e-3)
                        with self.lock:
                            self.status_message = f"Live via ESP32-CAM capture ({url})"
                        self._update_output(annotated, dets, fps)
                except Exception as exc:
                    with self.lock:
                        self.connected = False
                        self.status_message = f"ESP32-CAM unreachable ({url}): {exc}"
                    time.sleep(1.5)
            return

        if mode == "esp_stream":
            # Decoupled reader thread drains TCP stream so inference never lags behind old frames
            def _stream_reader():
                while not self.stop_event.is_set():
                    try:
                        with requests.get(url, stream=True, timeout=5) as resp:
                            resp.raise_for_status()
                            with self.lock:
                                self.status_message = f"Live via ESP32-CAM stream ({url})"
                            raw_bytes = bytearray()
                            for chunk in resp.iter_content(chunk_size=16384):
                                if self.stop_event.is_set():
                                    break
                                if not chunk:
                                    continue
                                raw_bytes.extend(chunk)
                                # Keep only the latest complete JPEG in the buffer
                                last_end = raw_bytes.rfind(b"\xff\xd9")
                                if last_end != -1:
                                    last_start = raw_bytes.rfind(b"\xff\xd8", 0, last_end)
                                    if last_start != -1:
                                        jpg = bytes(raw_bytes[last_start : last_end + 2])
                                        del raw_bytes[: last_end + 2]
                                        with self.raw_cond:
                                            self.pending_raw_jpeg = jpg
                                            self.raw_cond.notify()
                                    else:
                                        del raw_bytes[: last_end + 2]
                    except Exception as exc:
                        with self.lock:
                            self.connected = False
                            self.status_message = f"Stream error ({url}): {exc}. Retrying..."
                        time.sleep(1.5)

            self.reader_thread = threading.Thread(target=_stream_reader, daemon=True)
            self.reader_thread.start()

            while not self.stop_event.is_set():
                with self.raw_cond:
                    while self.pending_raw_jpeg is None and not self.stop_event.is_set():
                        self.raw_cond.wait(timeout=0.5)
                    jpg = self.pending_raw_jpeg
                    self.pending_raw_jpeg = None
                if jpg is None or self.stop_event.is_set():
                    continue
                t0 = time.time()
                arr = np.frombuffer(jpg, dtype=np.uint8)
                frame = cv2.imdecode(arr, cv2.IMREAD_COLOR)
                if frame is not None:
                    annotated, dets = self.predict_frame(frame)
                    fps = 1.0 / max(time.time() - t0, 1e-3)
                    self._update_output(annotated, dets, fps)


state: DetectorState = None


def make_placeholder_jpeg(message: str) -> bytes:
    img = np.zeros((480, 640, 3), dtype=np.uint8)
    img[:] = (22, 27, 34)
    cv2.putText(
        img,
        "ESP32-CAM Solar Panel Defect Detector",
        (65, 210),
        cv2.FONT_HERSHEY_SIMPLEX,
        0.75,
        (88, 166, 255),
        2,
        cv2.LINE_AA,
    )
    cv2.putText(
        img,
        message[:58],
        (65, 260),
        cv2.FONT_HERSHEY_SIMPLEX,
        0.55,
        (200, 210, 220),
        1,
        cv2.LINE_AA,
    )
    _, buf = cv2.imencode(".jpg", img)
    return buf.tobytes()


HTML_PAGE = """<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>ESP32-CAM Solar Panel Defect Detector</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: #0d1117; color: #e6edf3; padding: 20px;
    }
    .container { max-width: 1200px; margin: 0 auto; }
    header {
      display: flex; justify-content: space-between; align-items: center;
      margin-bottom: 18px; padding-bottom: 12px; border-bottom: 1px solid #30363d;
    }
    h1 { font-size: 1.4rem; color: #58a6ff; }
    .badge {
      padding: 5px 12px; border-radius: 999px; font-size: 0.85rem; font-weight: 600;
      background: #21262d; border: 1px solid #30363d;
    }
    .badge.ok { background: #132e21; color: #3fb950; border-color: #238636; }
    .badge.warn { background: #3b1c1c; color: #f85149; border-color: #da3633; }
    .grid { display: grid; grid-template-columns: 2fr 1fr; gap: 18px; }
    @media (max-width: 900px) { .grid { grid-template-columns: 1fr; } }
    .card {
      background: #161b22; border: 1px solid #30363d; border-radius: 10px; padding: 16px;
    }
    .card h2 { font-size: 1rem; margin-bottom: 12px; color: #c9d1d9; }
    .video-wrap {
      width: 100%; background: #010409; border-radius: 8px; overflow: hidden;
      border: 1px solid #30363d; aspect-ratio: 4/3; display: flex; align-items: center; justify-content: center;
    }
    .video-wrap img { width: 100%; height: 100%; object-fit: contain; }
    .controls { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
    input[type="text"], select {
      background: #0d1117; color: #e6edf3; border: 1px solid #30363d;
      border-radius: 6px; padding: 8px 10px; font-size: 0.9rem; flex: 1; min-width: 180px;
    }
    button {
      background: #238636; color: #fff; border: none; border-radius: 6px;
      padding: 8px 14px; font-size: 0.9rem; font-weight: 600; cursor: pointer;
    }
    button:hover { background: #2ea043; }
    button.secondary { background: #21262d; border: 1px solid #30363d; color: #c9d1d9; }
    button.secondary:hover { background: #30363d; }
    button.danger { background: #da3633; }
    .status-line { margin-top: 10px; font-size: 0.85rem; color: #8b949e; }
    .det-item {
      display: flex; justify-content: space-between; align-items: center;
      padding: 8px 10px; border-radius: 6px; margin-bottom: 8px;
      background: #0d1117; border: 1px solid #30363d;
    }
    .det-item.defect { border-left: 4px solid #f85149; }
    .det-item.clean { border-left: 4px solid #3fb950; }
    .slider-row { display: flex; align-items: center; gap: 10px; margin: 10px 0; font-size: 0.85rem; }
    .history { max-height: 220px; overflow-y: auto; font-size: 0.82rem; }
    .hist-row {
      display: flex; justify-content: space-between; padding: 5px 0;
      border-bottom: 1px solid #21262d; color: #8b949e;
    }
    .upload-box { margin-top: 12px; padding-top: 12px; border-top: 1px solid #30363d; }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <h1>Solar Panel Defect Detector &mdash; ESP32-CAM</h1>
      <div id="healthBadge" class="badge">Waiting for source</div>
    </header>

    <div class="grid">
      <div class="card">
        <h2>Live Detection Output</h2>
        <div class="video-wrap">
          <img id="feedImg" src="/video_feed" alt="Live Detection Stream" />
        </div>

        <div class="controls">
          <input type="text" id="espIp" placeholder="ESP32-CAM IP (e.g. 192.168.1.50)" />
          <select id="espMode" style="max-width: 170px;">
            <option value="esp_stream">MJPEG Stream (:81/stream)</option>
            <option value="esp_capture">JPEG Snapshot (/capture)</option>
            <option value="webcam">Local Webcam (0)</option>
          </select>
          <button onclick="connectEsp()">Connect</button>
          <button class="secondary" onclick="saveSnapshot()">Save Snapshot</button>
          <button class="danger" onclick="stopFeed()">Stop</button>
        </div>

        <div class="slider-row">
          <label for="confRange">Confidence Threshold: <strong id="confVal">0.25</strong></label>
          <input type="range" id="confRange" min="0.10" max="0.90" step="0.05" value="0.25" onchange="updateConf(this.value)" />
        </div>

        <div id="statusLine" class="status-line">Ready.</div>
      </div>

      <div class="card">
        <h2>Current Detections <span id="fpsText" style="float:right;color:#8b949e;font-size:0.85rem;">0 FPS</span></h2>
        <div id="detList"><p style="color:#8b949e;font-size:0.88rem;">No detections yet.</p></div>

        <div class="upload-box">
          <h2>Test With an Image File</h2>
          <div class="controls">
            <input type="file" id="imgFile" accept="image/*" style="font-size:0.82rem;" />
            <button class="secondary" onclick="uploadTestImage()">Detect Image</button>
          </div>
        </div>

        <div class="upload-box">
          <h2>Recent Detection Log</h2>
          <div id="historyList" class="history"></div>
        </div>
      </div>
    </div>
  </div>

  <script>
    async function connectEsp() {
      const ip = document.getElementById("espIp").value.trim();
      const mode = document.getElementById("espMode").value;
      if (mode !== "webcam" && !ip) {
        alert("Please enter your ESP32-CAM IP address (e.g. 192.168.1.50)");
        return;
      }
      await fetch("/api/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode, esp_ip: ip })
      });
      document.getElementById("feedImg").src = "/video_feed?t=" + Date.now();
    }

    async function stopFeed() {
      await fetch("/api/stop", { method: "POST" });
    }

    async function updateConf(val) {
      document.getElementById("confVal").textContent = val;
      await fetch("/api/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conf: parseFloat(val) })
      });
    }

    async function saveSnapshot() {
      const res = await fetch("/api/snapshot", { method: "POST" });
      const data = await res.json();
      document.getElementById("statusLine").textContent = data.message || "Snapshot saved.";
    }

    async function uploadTestImage() {
      const input = document.getElementById("imgFile");
      if (!input.files.length) { alert("Select an image first."); return; }
      const fd = new FormData();
      fd.append("image", input.files[0]);
      const res = await fetch("/api/predict_image", { method: "POST", body: fd });
      const data = await res.json();
      if (data.ok) {
        document.getElementById("feedImg").src = "/last_frame.jpg?t=" + Date.now();
        document.getElementById("statusLine").textContent = "Predicted uploaded image.";
      }
    }

    async function pollStatus() {
      try {
        const res = await fetch("/api/status");
        const data = await res.json();
        document.getElementById("statusLine").textContent = data.status_message;
        document.getElementById("fpsText").textContent = data.fps + " FPS";

        const badge = document.getElementById("healthBadge");
        const dets = data.detections || [];
        const hasDefect = dets.some(d => d.is_defect);
        if (dets.length === 0) {
          badge.className = "badge";
          badge.textContent = data.connected ? "Connected — Scanning" : "Idle";
        } else if (hasDefect) {
          badge.className = "badge warn";
          badge.textContent = "Defect Detected";
        } else {
          badge.className = "badge ok";
          badge.textContent = "Panel Clean";
        }

        const detList = document.getElementById("detList");
        if (dets.length === 0) {
          detList.innerHTML = '<p style="color:#8b949e;font-size:0.88rem;">No objects detected above threshold.</p>';
        } else {
          detList.innerHTML = dets.map(d => `
            <div class="det-item ${d.is_defect ? 'defect' : 'clean'}">
              <strong>${d.label}</strong>
              <span>${d.confidence}%</span>
            </div>
          `).join("");
        }

        const hist = data.history || [];
        document.getElementById("historyList").innerHTML = hist.map(h => `
          <div class="hist-row">
            <span>${h.time} &mdash; <strong style="color:${h.is_defect ? '#f85149' : '#3fb950'}">${h.label}</strong></span>
            <span>${h.confidence}%</span>
          </div>
        `).join("");
      } catch (e) {}
    }

    setInterval(pollStatus, 800);
  </script>
</body>
</html>
"""


@app.route("/")
def index():
    return render_template_string(HTML_PAGE)


@app.route("/video_feed")
def video_feed():
    def generate():
        while True:
            with state.frame_cond:
                state.frame_cond.wait(timeout=0.4)
            with state.lock:
                frame = state.latest_jpeg
                msg = state.status_message
            if frame is None:
                frame = make_placeholder_jpeg(msg)
            yield (
                b"--frame\r\n"
                b"Content-Type: image/jpeg\r\n\r\n" + frame + b"\r\n"
            )

    return Response(generate(), mimetype="multipart/x-mixed-replace; boundary=frame")


@app.route("/last_frame.jpg")
def last_frame():
    with state.lock:
        frame = state.latest_jpeg or make_placeholder_jpeg(state.status_message)
    return Response(frame, mimetype="image/jpeg")


@app.route("/api/connect", methods=["POST"])
def api_connect():
    data = request.get_json(force=True)
    mode = data.get("mode", "esp_stream")
    esp_ip = (data.get("esp_ip") or "").strip()
    if mode in ("esp_stream", "esp_capture") and not esp_ip:
        return jsonify({"ok": False, "error": "ESP32-CAM IP is required"}), 400
    state.start_source(mode, esp_ip)
    return jsonify({"ok": True})


@app.route("/api/stop", methods=["POST"])
def api_stop():
    state.start_source("idle")
    return jsonify({"ok": True})


@app.route("/api/config", methods=["POST"])
def api_config():
    data = request.get_json(force=True)
    if "conf" in data:
        state.set_conf(data["conf"])
    return jsonify({"ok": True, "conf": state.conf})


@app.route("/api/snapshot", methods=["POST"])
def api_snapshot():
    with state.lock:
        frame = state.latest_jpeg
    if frame is None:
        return jsonify({"ok": False, "message": "No frame available to save."})
    fname = DETECTIONS_DIR / f"solar_{datetime.now().strftime('%Y%m%d_%H%M%S')}.jpg"
    fname.write_bytes(frame)
    return jsonify({"ok": True, "message": f"Saved snapshot to {fname.name}"})


@app.route("/api/flash", methods=["GET", "POST"])
def api_flash():
    state_val = request.args.get("state")
    if state_val is None and request.is_json:
        state_val = str((request.get_json(silent=True) or {}).get("state", "0"))
    on = str(state_val).lower() in ("1", "true", "on")
    with state.lock:
        esp_ip = state.esp_ip
    if not esp_ip:
        return jsonify({"ok": False, "error": "ESP32-CAM IP not connected"}), 400
    host = esp_ip.split("/")[0].split(":")[0]
    try:
        r = requests.get(f"http://{host}/flash?state={1 if on else 0}", timeout=2.5)
        return jsonify({"ok": r.ok, "flash": on, "esp_ip": host, "status_code": r.status_code})
    except Exception as exc:
        return jsonify({"ok": False, "flash": on, "error": str(exc)}), 502


@app.route("/api/predict_image", methods=["POST"])
def api_predict_image():
    if "image" not in request.files:
        return jsonify({"ok": False, "error": "No image uploaded"}), 400
    state.stop_stream()
    raw = request.files["image"].read()
    arr = np.frombuffer(raw, dtype=np.uint8)
    frame = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if frame is None:
        return jsonify({"ok": False, "error": "Invalid image file"}), 400
    annotated, dets = state.predict_frame(frame)
    state._update_output(annotated, dets, 0.0)
    return jsonify({"ok": True, "detections": dets})


@app.route("/api/status")
def api_status():
    with state.lock:
        return jsonify({
            "connected": state.connected,
            "source_mode": state.source_mode,
            "source_url": state.source_url,
            "status_message": state.status_message,
            "fps": state.fps,
            "detections": state.latest_detections,
            "history": list(state.history),
        })


def main():
    global state
    parser = argparse.ArgumentParser(description="ESP32-CAM Solar Panel Defect Detection Server")
    parser.add_argument("--weights", type=str, default=str(DEFAULT_WEIGHTS), help="Path to YOLOv8 .pt weights")
    parser.add_argument("--esp-ip", type=str, default="", help="Optional ESP32-CAM IP to connect on startup")
    parser.add_argument("--mode", type=str, default="esp_stream", choices=["esp_stream", "esp_capture", "webcam"])
    parser.add_argument("--port", type=int, default=5000, help="Localhost port (default: 5000)")
    parser.add_argument("--imgsz", type=int, default=320, help="YOLO input size (320=fast, 640=accurate)")
    parser.add_argument("--conf", type=float, default=0.25, help="Confidence threshold")
    args = parser.parse_args()

    state = DetectorState(Path(args.weights), imgsz=args.imgsz, conf=args.conf)
    if args.esp_ip or args.mode == "webcam":
        state.start_source(args.mode, args.esp_ip)

    print("=" * 60)
    print("  ESP32-CAM Solar Panel Defect Detector")
    print(f"  Model   : {args.weights}")
    print(f"  Open    : http://localhost:{args.port}")
    print("=" * 60)
    app.run(host="0.0.0.0", port=args.port, debug=False, threaded=True)


if __name__ == "__main__":
    main()
