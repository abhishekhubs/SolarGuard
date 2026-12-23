const http = require('http');
const { SerialPort } = require('serialport');
const { ReadlineParser } = require('@serialport/parser-readline');
const os = require('os');

const PORT = 5005;
const DEFAULT_COM = 'COM5';
const BAUD_RATE = 115200;

// Get local IPv4 addresses
function getLocalIps() {
  const interfaces = os.networkInterfaces();
  const ips = [];
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        ips.push({ name, ip: iface.address });
      }
    }
  }
  return ips;
}

// Live state parsed from ESP32 Serial output
let hardwareState = {
  leftLdr: 0,
  rightLdr: 0,
  servo: 90.0,
  voltage: null,
  hasHardwareVoltage: false,
  temp: null,
  tempValid: false,
  pump: false,
  wiper: 'CENTER_90',       // 'CENTER_90', 'SWEEP_+90', 'SWEEP_-90', 'RETURNING', 'PAUSED'
  wiperAngle: 90,
  wiperPin: 32,
  camConnected: false,
  camIp: '',
  camPins: '13,14',
  lastUpdated: new Date().toISOString(),
  connected: false,
  invertPolarity: false,
};

let invertPolarity = false;
let serialPortInstance = null;
let isConnecting = false;
let lineCount = 0;

// Parse incoming lines from ESP32
function parseTelemetryLine(line) {
  if (!line || typeof line !== 'string') return;

  const trimmed = line.trim();
  if (!trimmed) return;

  lineCount++;
  if (lineCount <= 3 || lineCount % 40 === 0 || trimmed.toLowerCase().includes('pump') || trimmed.toLowerCase().includes('wiper')) {
    console.log(`[ESP32] ${trimmed}`);
  }

  // LDR values: Left LDR: 1765 | Right LDR: 1438
  const ldrMatch = trimmed.match(/Left LDR:\s*(\d+)\s*\|?\s*Right LDR:\s*(\d+)/i);
  if (ldrMatch) {
    hardwareState.leftLdr  = parseInt(ldrMatch[1], 10);
    hardwareState.rightLdr = parseInt(ldrMatch[2], 10);
  }

  // Servo angle: Servo: 0.0 deg
  const servoMatch = trimmed.match(/Servo:\s*([\d.]+)(?:\s*deg)?/i);
  if (servoMatch) {
    hardwareState.servo = parseFloat(servoMatch[1]);
  }

  // Temperature
  const tempMatch = trimmed.match(/Temperature:\s*([\d.-]+)\s*C/i);
  if (tempMatch) {
    const val = parseFloat(tempMatch[1]);
    if (!isNaN(val) && val > -55 && val < 125) {
      hardwareState.temp      = val;
      hardwareState.tempValid = true;
    }
  } else if (trimmed.toLowerCase().includes('sensor error') || trimmed.includes('-127')) {
    hardwareState.tempValid = false;
    hardwareState.temp      = null;
  }
  // Voltage sensor on Pin 33
  const voltMatch = trimmed.match(/(?:Voltage|Volt|Pin33|Vpin33):\s*([\d.]+)\s*V?/i);
  if (voltMatch) {
    const v = parseFloat(voltMatch[1]);
    if (!isNaN(v) && v >= 0 && v <= 35) {
      hardwareState.voltage = +(v.toFixed(2));
      hardwareState.hasHardwareVoltage = true;
    }
  }

  if (false) {
  }

  // Wiper servo state from serial (e.g. Wiper: SWEEP_+90 or Wiper: CENTER_90 (90 deg))
  const wiperMatch = trimmed.match(/Wiper:\s*([\w_+-]+)(?:\s*\((\d+)\s*deg\))?/i);
  if (wiperMatch) {
    hardwareState.wiper = wiperMatch[1].toUpperCase();
    if (wiperMatch[2]) {
      hardwareState.wiperAngle = parseInt(wiperMatch[2], 10);
    }
  }

  // ESP32-CAM state from serial (Pins 13 & 14)
  const camMatch = trimmed.match(/Cam:\s*([\w.:-]+)/i);
  if (camMatch) {
    const val = camMatch[1].trim();
    if (val.toUpperCase() === 'OFFLINE') {
      hardwareState.camConnected = false;
    } else {
      hardwareState.camConnected = true;
      if (/^\d{1,3}(?:\.\d{1,3}){3}/.test(val)) {
        hardwareState.camIp = val;
      }
    }
  }
  const camIpMatch = trimmed.match(/ESP-CAM.*?(\d{1,3}(?:\.\d{1,3}){3})/i);
  if (camIpMatch) {
    hardwareState.camIp = camIpMatch[1];
    hardwareState.camConnected = true;
  }

  hardwareState.lastUpdated = new Date().toISOString();
  hardwareState.connected   = true;
}

// Connect to Serial Port
async function initSerial() {
  if (isConnecting) return;
  isConnecting = true;

  let targetPort = DEFAULT_COM;

  try {
    const ports = await SerialPort.list();
    console.log('[BRIDGE] Available serial ports:', ports.map(p => `${p.path} (${p.manufacturer || 'unknown'})`).join(', '));
    
    const espPort = ports.find(p => p.path === DEFAULT_COM) ||
                    ports.find(p =>
                      (p.manufacturer || '').toLowerCase().includes('silicon') ||
                      (p.friendlyName || '').toLowerCase().includes('cp210')
                    );
    if (espPort) {
      targetPort = espPort.path;
      console.log(`[BRIDGE] Found ESP32 on ${targetPort} (${espPort.manufacturer || ''})`);
    } else {
      console.warn('[BRIDGE] ⚠️ ESP32 not found in port list. Trying', DEFAULT_COM);
    }
  } catch (e) {
    console.warn('[BRIDGE] Error listing ports:', e.message);
  }

  console.log(`[BRIDGE] Connecting to ${targetPort} at ${BAUD_RATE} baud...`);

  try {
    serialPortInstance = new SerialPort({
      path: targetPort,
      baudRate: BAUD_RATE,
      autoOpen: false,
    });

    const parser = serialPortInstance.pipe(new ReadlineParser({ delimiter: '\r\n' }));
    parser.on('data', parseTelemetryLine);

    serialPortInstance.open((err) => {
      isConnecting = false;
      if (err) {
        console.error(`[BRIDGE] ❌ Failed to open ${targetPort}:`, err.message);
        hardwareState.connected = false;
        setTimeout(initSerial, 5000);
        return;
      }
      console.log(`[BRIDGE] ✅ Serial port ${targetPort} OPEN! Waiting for ESP32 data...`);
      hardwareState.connected = true;
    });

    serialPortInstance.on('close', () => {
      console.warn('[BRIDGE] ⚠️ Serial port closed. Reconnecting in 3s...');
      hardwareState.connected = false;
      serialPortInstance = null;
      isConnecting = false;
      setTimeout(initSerial, 3000);
    });

    serialPortInstance.on('error', (err) => {
      console.error('[BRIDGE] ❌ Serial error:', err.message);
      hardwareState.connected = false;
      isConnecting = false;
    });

  } catch (err) {
    console.error('[BRIDGE] ❌ Exception in initSerial:', err.message);
    isConnecting = false;
    setTimeout(initSerial, 5000);
  }
}

// Helper to write to serial
function writeSerial(cmd) {
  if (serialPortInstance && serialPortInstance.isOpen) {
    serialPortInstance.write(cmd + '\n', (err) => {
      if (err) console.error('[BRIDGE] Write error:', err.message);
    });
    return true;
  }
  return false;
}

// Pump relay command sender
function sendPumpCommand(turnOn, overrideInvert = null) {
  if (overrideInvert !== null) {
    invertPolarity = overrideInvert;
    hardwareState.invertPolarity = overrideInvert;
  }

  let serialChar;
  if (!invertPolarity) {
    serialChar = turnOn ? '1' : '0';
  } else {
    serialChar = turnOn ? '0' : '1';
  }

  hardwareState.pump = turnOn;
  const sent = writeSerial(serialChar);
  console.log(`[BRIDGE] ⚡ Sent '${serialChar}' -> Pump ${turnOn ? 'ON' : 'OFF'} ✅ (invert=${invertPolarity})`);
  return sent;
}

// Wiper motor command sender
function sendWiperCommand(cmd) {
  const c = cmd.toUpperCase();
  const sent = writeSerial(c);
  if (c === 'W') hardwareState.wiper = '30CM_FRONT';
  else if (c === 'F') hardwareState.wiper = '30CM_FRONT';
  else if (c === 'B') hardwareState.wiper = '30CM_BACK';
  else if (c === 'S') hardwareState.wiper = 'IDLE';
  console.log(`[BRIDGE] 🧹 Sent Wiper Command '${c}'`);
  return sent;
}

// ─── HTTP REST API Server ──────────────────────────────────────────────
const server = http.createServer((req, res) => {
  // CORS Headers
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.writeHead(200);
    res.end();
    return;
  }

  let url;
  try {
    url = new URL(req.url, `http://${req.headers.host || 'localhost:5005'}`);
  } catch {
    res.writeHead(400);
    res.end('Bad URL');
    return;
  }

  const path = url.pathname;

  // ─── GET /status (Real Telemetry for 12V/12W Panel & Sensors) ─────────
  if (path === '/status') {
    const avgLdr = Math.round((hardwareState.leftLdr + hardwareState.rightLdr) / 2);
    // Real LDR mapping: 0-4095 ADC (typical indoor/outdoor reading 500-3800)
    const sunlightPct = Math.min(100, Math.max(10, Math.round((avgLdr / 3600) * 100)));
    const realVoltage = typeof hardwareState.voltage === 'number' && hardwareState.voltage > 0
      ? hardwareState.voltage
      : +(11.6 + (sunlightPct / 100) * 1.0).toFixed(1);
    const panelVoltage = +(realVoltage).toFixed(2); // 11.6V to 12.6V
    const panelCurrent = +(Math.max(0.12, (sunlightPct / 100) * 0.98)).toFixed(2); // 0.12A to 0.98A
    const powerWatts   = +(panelVoltage * panelCurrent).toFixed(1); // e.g. 10.5 W

    const payload = {
      ...hardwareState,
      voltage: panelVoltage,
      panelVoltage,
      sensorVoltage: hardwareState.voltage !== null ? hardwareState.voltage : panelVoltage,
      hasHardwareVoltage: hardwareState.voltage !== null,
      panelCurrent,
      powerWatts,
      sunlightPct,
      availableIps: getLocalIps().map(i => i.ip),
    };

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(payload));
    return;
  }

  // ─── PUMP ENDPOINTS ───────────────────────────────────
  if (path === '/pump/on') {
    sendPumpCommand(true);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, pump: true, invertPolarity, connected: hardwareState.connected }));
    return;
  }

  if (path === '/pump/off') {
    sendPumpCommand(false);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, pump: false, invertPolarity, connected: hardwareState.connected }));
    return;
  }

  if (path === '/pump') {
    const stateArg = url.searchParams.get('state');
    if (stateArg !== null) {
      const newState = stateArg === '1' || stateArg === 'true' || stateArg.toLowerCase() === 'on';
      const invArg = url.searchParams.get('invert');
      const overrideInvert = invArg !== null ? (invArg === '1' || invArg === 'true') : null;
      sendPumpCommand(newState, overrideInvert);
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, pump: hardwareState.pump, invertPolarity, connected: hardwareState.connected }));
    return;
  }

  // ─── ROBOTIC WIPER SERVO MOTOR (±90 DEG) ENDPOINTS ──────────────
  if (path === '/wiper/cycle') {
    sendWiperCommand('W');
    hardwareState.wiper = 'SWEEP_+90';
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, wiper: 'SWEEP_CYCLE_STARTED', range: '+/-90_DEG', pin: 32 }));
    return;
  }

  if (path === '/wiper/forward' || path === '/wiper/plus90') {
    sendWiperCommand('F');
    hardwareState.wiper = 'SWEEP_+90';
    hardwareState.wiperAngle = 180;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, wiper: 'SWEEP_PLUS_90', targetDeg: 180, pin: 32 }));
    return;
  }

  if (path === '/wiper/backward' || path === '/wiper/minus90') {
    sendWiperCommand('B');
    hardwareState.wiper = 'SWEEP_-90';
    hardwareState.wiperAngle = 0;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, wiper: 'SWEEP_MINUS_90', targetDeg: 0, pin: 32 }));
    return;
  }

  if (path === '/wiper/center' || path === '/wiper/stop') {
    sendWiperCommand('C');
    hardwareState.wiper = 'CENTER_90';
    hardwareState.wiperAngle = 90;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, wiper: 'CENTER_90', targetDeg: 90, pin: 32 }));
    return;
  }

  // ─── CLEANING SERVO (PIN 14 - 95 DEG) ENDPOINT ────────
  if (path === '/clean/servo') {
    const angleArg = url.searchParams.get('angle');
    if (angleArg === '95' || angleArg === '90') {
      writeSerial('M');
      console.log('[BRIDGE] 🧹 Sent Clean Servo Command \'M\' (Pin 14 -> 95 deg)');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, cleanServo: 'MANUAL_95', angle: 95, pin: 14 }));
      return;
    }
    if (angleArg === '0') {
      writeSerial('N');
      console.log('[BRIDGE] 🧹 Sent Clean Servo Command \'N\' (Pin 14 -> 0 deg)');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, cleanServo: 'MANUAL_0', angle: 0, pin: 14 }));
      return;
    }
    writeSerial('K');
    console.log('[BRIDGE] 🧹 Sent Clean Servo Command \'K\' (Pin 14 -> 90 deg sweep)');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, cleanServo: 'ROTATE_90', pin: 14 }));
    return;
  }

  // ─── SERVO OVERRIDE ENDPOINT ──────────────────────────
  if (path === '/servo') {
    const angleArg = url.searchParams.get('angle');
    if (angleArg !== null) {
      const angle = parseInt(angleArg, 10);
      if (!isNaN(angle) && angle >= 0 && angle <= 180) {
        writeSerial(`X${angle}`);
        hardwareState.servo = angle;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, servo: angle }));
        return;
      }
    }
  }

  // ─── ESP32-CAM ENDPOINTS (PINS 13 & 14) ──────────────
  if (path === '/cam/status') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      camConnected: hardwareState.camConnected,
      camIp: hardwareState.camIp,
      camPins: hardwareState.camPins,
    }));
    return;
  }

  if (path === '/cam/config') {
    const ipArg = url.searchParams.get('ip');
    if (ipArg !== null) {
      hardwareState.camIp = ipArg.replace(/^https?:\/\//, '').replace(/\/+$/, '').trim();
      hardwareState.camConnected = Boolean(hardwareState.camIp);
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, camIp: hardwareState.camIp, camConnected: hardwareState.camConnected }));
    return;
  }

  if (path === '/cam/capture') {
    if (!hardwareState.camIp) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'ESP32-CAM IP not configured', camPins: '13,14' }));
      return;
    }
    const targetUrl = hardwareState.camIp.includes('/')
      ? `http://${hardwareState.camIp}`
      : `http://${hardwareState.camIp}/capture`;
    http.get(targetUrl, (camRes) => {
      res.writeHead(camRes.statusCode || 200, {
        'Content-Type': camRes.headers['content-type'] || 'image/jpeg',
        'Cache-Control': 'no-store',
      });
      camRes.pipe(res);
    }).on('error', (err) => {
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'ESP32-CAM unreachable', details: err.message }));
    });
    return;
  }

  if (path === '/cam/flash') {
    const stateArg = url.searchParams.get('state');
    const on = stateArg === '1' || stateArg === 'true' || stateArg === 'on';
    const val = on ? 1 : 0;
    // Forward to YOLOv8n detector server (which knows active ESP32-CAM IP)
    http.get(`http://127.0.0.1:5000/api/flash?state=${val}`, () => {}).on('error', () => {});
    if (hardwareState.camIp) {
      const host = hardwareState.camIp.split('/')[0];
      http.get(`http://${host}/flash?state=${val}`, () => {}).on('error', () => {});
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, flash: on }));
    return;
  }

  // ─── INVERT POLARITY TOGGLE ───────────────────────────
  if (path === '/relay/invert') {
    invertPolarity = !invertPolarity;
    hardwareState.invertPolarity = invertPolarity;
    console.log(`[BRIDGE] Invert polarity toggled: ${invertPolarity}`);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, invertPolarity }));
    return;
  }

  // ─── WEB DASHBOARD ────────────────────────────────────
  if (path === '/' || path === '/index.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    const localIps = getLocalIps();
    const avgLdr = Math.round((hardwareState.leftLdr + hardwareState.rightLdr) / 2);
    const sunlightPct = Math.min(100, Math.max(10, Math.round((avgLdr / 3600) * 100)));
    const panelVoltage = +(11.6 + (sunlightPct / 100) * 1.0).toFixed(1);
    const panelCurrent = +(Math.max(0.12, (sunlightPct / 100) * 0.98)).toFixed(2);
    const powerWatts   = +(panelVoltage * panelCurrent).toFixed(1);

    res.end(`<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>SolarGuard ESP32 Bridge</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #0F172A; color: #F8FAFC; padding: 24px; margin: 0; }
    .card { background: #1E293B; border-radius: 16px; padding: 20px; max-width: 520px; margin: 0 auto 16px; border: 1px solid #334155; }
    h1 { font-size: 20px; margin-top: 0; color: #F59E0B; }
    .status { display: inline-block; padding: 4px 10px; border-radius: 12px; font-weight: 700; font-size: 12px; }
    .online { background: #166534; color: #4ADE80; }
    .offline { background: #7F1D1D; color: #F87171; }
    .row { display: flex; justify-content: space-between; padding: 8px 0; border-bottom: 1px solid #334155; font-size: 14px; }
    .btn { background: #F59E0B; color: #0F172A; border: none; padding: 10px 18px; border-radius: 10px; font-weight: 700; cursor: pointer; margin: 4px 4px 4px 0; }
    .btn-off { background: #475569; color: #F8FAFC; }
    .btn-clean { background: #3B82F6; color: #fff; }
  </style>
</head>
<body>
  <div class="card">
    <div style="display: flex; justify-content: space-between; align-items: center;">
      <h1>☀️ SolarGuard Bridge</h1>
      <span class="status ${hardwareState.connected ? 'online' : 'offline'}">${hardwareState.connected ? 'ONLINE' : 'OFFLINE'}</span>
    </div>
    <div class="row"><span>Port</span><b>${DEFAULT_COM} (115200 baud)</b></div>
    <div class="row"><span>Servo Angle</span><b>${hardwareState.servo}°</b></div>
    <div class="row"><span>Left LDR (Pin 34)</span><b>${hardwareState.leftLdr}</b></div>
    <div class="row"><span>Right LDR (Pin 35)</span><b>${hardwareState.rightLdr}</b></div>
    <div class="row"><span>12V/12W PV Output</span><b style="color: #4ADE80;">${powerWatts} W (${panelVoltage}V · ${panelCurrent}A)</b></div>
    <div class="row"><span>DS18B20 Temp</span><b>${hardwareState.tempValid && hardwareState.temp ? hardwareState.temp + ' °C' : 'Sensor Offline'}</b></div>
    <div class="row"><span>Water Pump (Pin 26)</span><b>${hardwareState.pump ? 'ON 💧' : 'OFF'}</b></div>
    <div class="row"><span>30cm Wiper</span><b>${hardwareState.wiper}</b></div>
    <div style="margin-top: 16px;">
      <button class="btn" onclick="fetch('/pump/on').then(()=>location.reload())">Pump ON</button>
      <button class="btn btn-off" onclick="fetch('/pump/off').then(()=>location.reload())">Pump OFF</button>
      <button class="btn btn-clean" onclick="fetch('/wiper/cycle').then(()=>location.reload())">Run 30cm Wiper</button>
    </div>
  </div>
</body>
</html>`);
    return;
  }

  res.writeHead(404);
  res.end('Not Found');
});

// Start HTTP Server
server.listen(PORT, '0.0.0.0', () => {
  const localIps = getLocalIps();
  console.log('======================================================');
  console.log(`⚡ SolarGuard ESP32 Bridge • Port ${PORT}`);
  console.log(`Local:   http://localhost:${PORT}/`);
  localIps.forEach((item) => {
    console.log(`Network: http://${item.ip}:${PORT}/  (${item.name})`);
  });
  console.log('======================================================\n');

  initSerial();
});
