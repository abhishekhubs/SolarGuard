import React, { createContext, useState, useContext, useEffect, useCallback, useRef } from 'react';
import { NativeModules } from 'react-native';
import * as Location from 'expo-location';
import AsyncStorage from '@react-native-async-storage/async-storage';

// Safe in-memory + AsyncStorage fallback (prevents "Native module is null" warnings)
const memoryStore = {};
const safeStorage = {
  getItem: async (key) => {
    try {
      if (AsyncStorage && typeof AsyncStorage.getItem === 'function') {
        const val = await AsyncStorage.getItem(key);
        if (val !== undefined && val !== null) return val;
      }
    } catch (e) { }
    return memoryStore[key] || null;
  },
  setItem: async (key, val) => {
    memoryStore[key] = val;
    try {
      if (AsyncStorage && typeof AsyncStorage.setItem === 'function') {
        await AsyncStorage.setItem(key, String(val));
      }
    } catch (e) { }
  },
  removeItem: async (key) => {
    delete memoryStore[key];
    try {
      if (AsyncStorage && typeof AsyncStorage.removeItem === 'function') {
        await AsyncStorage.removeItem(key);
      }
    } catch (e) { }
  },
};

const AppContext = createContext();

const WEATHER_API_KEY = process.env.EXPO_PUBLIC_WEATHER_API_KEY || '';

const fetchWeatherByQuery = async (locationStr) => {
  const url = `https://api.openweathermap.org/data/2.5/weather?q=${encodeURIComponent(locationStr)}&appid=${WEATHER_API_KEY}&units=metric`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Weather API error: ${res.status}`);
  return res.json();
};

const fetchWeatherByCoords = async (latitude, longitude) => {
  const url = `https://api.openweathermap.org/data/2.5/weather?lat=${latitude}&lon=${longitude}&appid=${WEATHER_API_KEY}&units=metric`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Weather API error: ${res.status}`);
  return res.json();
};

const parseWeatherData = (data) => ({
  temp: Math.round(data.main.temp),
  condition: data.weather?.[0]?.main || 'Clear',
  description: (data.weather?.[0]?.description || '')
    .replace(/\b\w/g, (c) => c.toUpperCase()),
  humidity: data.main?.humidity ?? '--',
  windSpeed: Math.round((data.wind?.speed ?? 0) * 3.6), // m/s -> km/h
  feelsLike: Math.round(data.main?.feels_like ?? data.main?.temp),
  cityName: data.name ? `${data.name}${data.sys?.country ? ', ' + data.sys.country : ''}` : null,
  iconCode: data.weather?.[0]?.icon || '01d',
});

// Helper to extract the Expo dev server PC IP dynamically
const getDevHost = () => {
  try {
    const scriptURL = NativeModules?.SourceCode?.scriptURL;
    if (scriptURL) {
      const match = scriptURL.match(/^https?:\/\/([^:/]+)/);
      if (match && match[1] && match[1] !== 'localhost' && match[1] !== '127.0.0.1') {
        return match[1];
      }
    }
  } catch { }
  return null;
};

export const AppProvider = ({ children }) => {
  // ─── AUTHENTICATION STATE & SESSION PERSISTENCE ────────────────────────────
  const [isAuthenticated, setIsAuthenticatedState] = useState(false);
  const [isAuthLoading, setIsAuthLoading] = useState(true);
  const [user, setUserState] = useState({
    name: 'Abhishek Sharma',
    email: 'abhishek@solarguard.io',
    phone: '+91 98765 43210',
    role: 'Solar Plant Engineer',
    site: 'Rooftop Array 1 (12V / 12W)',
    avatar: null,
  });

  // Restore persistent login session from AsyncStorage on app launch
  useEffect(() => {
    const restoreSession = async () => {
      try {
        const storedAuth = await safeStorage.getItem('@solarguard_auth');
        const storedUser = await safeStorage.getItem('@solarguard_user');
        if (storedAuth === 'true') {
          setIsAuthenticatedState(true);
        }
        if (storedUser) {
          try {
            setUserState(JSON.parse(storedUser));
          } catch (e) { }
        }
      } catch (e) {
        console.warn('Failed to restore auth session:', e);
      } finally {
        setIsAuthLoading(false);
      }
    };
    restoreSession();
  }, []);

  const setIsAuthenticated = useCallback(async (value) => {
    setIsAuthenticatedState(value);
    try {
      if (value) {
        await safeStorage.setItem('@solarguard_auth', 'true');
      } else {
        await safeStorage.removeItem('@solarguard_auth');
      }
    } catch (e) {
      console.warn('Failed to persist auth status:', e);
    }
  }, []);

  const setUser = useCallback((newUserData) => {
    setUserState((prev) => {
      const updated = typeof newUserData === 'function' ? newUserData(prev) : { ...prev, ...newUserData };
      safeStorage.setItem('@solarguard_user', JSON.stringify(updated)).catch(() => { });
      return updated;
    });
  }, []);

  const logout = useCallback(async () => {
    setIsAuthenticatedState(false);
    try {
      await safeStorage.removeItem('@solarguard_auth');
    } catch (e) {
      console.warn('Failed to clear auth session:', e);
    }
  }, []);

  // ─── SYSTEM OPERATIONAL TELEMETRIES (12V / 12W KIT PHYSICS) ───────────────
  const [systemOnline, setSystemOnline] = useState(true);
  const [sunTrackingActive, setSunTrackingActive] = useState(true);
  const [panelAngle, setPanelAngle] = useState(0); // Real servo angle
  const [currentPower, setCurrentPower] = useState(10.4); // Watts
  const [todayEnergy, setTodayEnergy] = useState(64.8); // Wh
  const [totalEnergy, setTotalEnergy] = useState(4.85); // kWh
  const [efficiency, setEfficiency] = useState(92.4); // %
  const [batteryLevel, setBatteryLevel] = useState(82); // %
  const [panelVoltage, setPanelVoltage] = useState(12.4); // Volts
  const [panelCurrent, setPanelCurrent] = useState(0.84); // Amperes
  const [batteryVoltage, setBatteryVoltage] = useState(12.6); // Volts
  const [isCharging, setIsCharging] = useState(true);

  // Environmental Data
  const [temperature, setTemperature] = useState(26.5); // °C
  const [dustLevel, setDustLevel] = useState(24); // %
  const [waterLevel, setWaterLevel] = useState(65); // %
  const [location, setLocation] = useState('Bangalore, India');
  const [coords, setCoords] = useState(null);
  const [weather, setWeather] = useState({
    temp: '--',
    condition: 'Loading...',
    description: '',
    humidity: '--',
    windSpeed: '--',
    feelsLike: '--',
    iconCode: '01d',
  });
  const [weatherLoading, setWeatherLoading] = useState(false);
  const [weatherError, setWeatherError] = useState(null);

  // Fetch weather using either GPS coords or location query string
  const refreshWeather = useCallback(async () => {
    setWeatherLoading(true);
    setWeatherError(null);
    try {
      let data;
      if (coords && coords.latitude && coords.longitude) {
        data = await fetchWeatherByCoords(coords.latitude, coords.longitude);
      } else {
        data = await fetchWeatherByQuery(location);
      }
      const parsed = parseWeatherData(data);
      if (parsed.cityName && (!coords || !location)) {
        setLocation(parsed.cityName);
      }
      setWeather(parsed);
      setTemperature(parsed.temp);
    } catch (e) {
      setWeatherError('Unable to fetch weather');
    } finally {
      setWeatherLoading(false);
    }
  }, [coords, location]);

  // Detect GPS location from device and fetch real-time weather
  const detectDeviceLocationAndWeather = useCallback(async () => {
    setWeatherLoading(true);
    setWeatherError(null);
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        const data = await fetchWeatherByQuery(location);
        const parsed = parseWeatherData(data);
        setWeather(parsed);
        setTemperature(parsed.temp);
        setWeatherError('Location permission denied (using saved city)');
        return { success: false, reason: 'Permission denied' };
      }

      const position = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      const { latitude, longitude } = position.coords;
      setCoords({ latitude, longitude });

      const data = await fetchWeatherByCoords(latitude, longitude);
      const parsed = parseWeatherData(data);
      if (parsed.cityName) {
        setLocation(parsed.cityName);
      }
      setWeather(parsed);
      setTemperature(parsed.temp);
      return { success: true, cityName: parsed.cityName, temp: parsed.temp };
    } catch (err) {
      try {
        const data = await fetchWeatherByQuery(location);
        const parsed = parseWeatherData(data);
        setWeather(parsed);
        setTemperature(parsed.temp);
      } catch (fallbackErr) {
        setWeatherError('Unable to fetch weather');
      }
      return { success: false, reason: err.message };
    } finally {
      setWeatherLoading(false);
    }
  }, [location]);

  // Fetch weather for custom city entered by user
  const fetchWeatherForCity = useCallback(async (cityName) => {
    if (!cityName || !cityName.trim()) return;
    setWeatherLoading(true);
    setWeatherError(null);
    try {
      const data = await fetchWeatherByQuery(cityName.trim());
      const parsed = parseWeatherData(data);
      const resolvedName = parsed.cityName || cityName.trim();
      setCoords(null);
      setLocation(resolvedName);
      setWeather(parsed);
      setTemperature(parsed.temp);
      return { success: true, cityName: resolvedName, temp: parsed.temp };
    } catch (err) {
      setWeatherError(`Could not find weather for "${cityName}"`);
      return { success: false, reason: err.message };
    } finally {
      setWeatherLoading(false);
    }
  }, []);

  // On initial mount: attempt GPS detection, then schedule auto-refresh every 10 min
  useEffect(() => {
    detectDeviceLocationAndWeather();
    const interval = setInterval(refreshWeather, 10 * 60 * 1000);
    return () => clearInterval(interval);
  }, []);

  // ─── ESP32 HARDWARE INTEGRATION STATE ──────────────────────────────────────
  const [isCleaningActive, setIsCleaningActive] = useState(false);
  const [cleaningTimer, setCleaningTimer] = useState(0);
  const [cleaningProgress, setCleaningProgress] = useState(0);
  const [cleaningStatusText, setCleaningStatusText] = useState('Ready');
  const cleaningIntervalRef = useRef(null);

  const [pumpOn, setPumpOn] = useState(false);
  const [wiperStatus, setWiperStatus] = useState('IDLE');
  const [espConfig, setEspConfig] = useState({
    ip: '172.20.10.3:5005', // Active PC Wi-Fi bridge IP
    connected: false,
    lastSeen: null,
    leftLdr: 0,
    rightLdr: 0,
    servoAngle: 0,
    hardwareTemp: null,
    tempValid: false,
    wiperStatus: 'IDLE',
    powerWatts: 10.4,
    panelVoltage: 12.4,
    panelCurrent: 0.84,
    sunlightPct: 75,
    camConnected: false,
    camIp: '',
  });
  const [camIp, setCamIp] = useState('');
  const [camFlash, setCamFlash] = useState(false);

  // YOLOv8n ESP32-CAM Defect Detector (port 5000)
  const [detectorHost, setDetectorHost] = useState('172.20.10.3:5000');
  const [detectorStatus, setDetectorStatus] = useState({
    connected: false,
    source_mode: 'idle',
    source_url: '',
    status_message: 'Connecting to YOLOv8n Detector...',
    fps: 0,
    detections: [],
    history: [],
  });

  const [invertRelay, setInvertRelay] = useState(false);

  const toggleInvertRelay = useCallback((val) => {
    const nextVal = typeof val === 'boolean' ? val : !invertRelay;
    setInvertRelay(nextVal);
    try {
      const cleanHost = espConfig.ip.replace(/^https?:\/\//, '').trim();
      fetch(`http://${cleanHost}/relay/invert?state=${nextVal ? 1 : 0}`);
    } catch (e) { }
  }, [invertRelay, espConfig.ip]);

  // Method to send pump ON/OFF command to ESP32
  const setPumpState = useCallback(async (state) => {
    setPumpOn(state);
    try {
      const cleanHost = espConfig.ip.replace(/^https?:\/\//, '').trim();
      const endpoint = state ? '/pump/on' : '/pump/off';
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 2000);
      await fetch(`http://${cleanHost}${endpoint}`, { signal: controller.signal });
      clearTimeout(timeoutId);
    } catch (err) {
      console.log('Pump command error:', err);
    }
  }, [espConfig.ip]);

  const togglePump = useCallback(() => {
    setPumpState(!pumpOn);
  }, [pumpOn, setPumpState]);

  const updateEspIp = useCallback((newIp) => {
    if (newIp && newIp.trim()) {
      setEspConfig((prev) => ({ ...prev, ip: newIp.trim() }));
    }
  }, []);

  // ─── AUTOMATIC MULTI-HOST HARDWARE POLLER ──────────────────────────────────
  const syncHardwareStatus = useCallback(async () => {
    const devHost = getDevHost();
    const candidateHosts = [
      espConfig.ip,
      devHost ? `${devHost}:5005` : null,
      '172.20.10.3:5005',
      '10.83.27.210:5005',
      '192.168.194.44:5005',
      'localhost:5005',
    ].filter(Boolean);

    // Unique list of hosts to try
    const uniqueHosts = Array.from(
      new Set(candidateHosts.map((h) => h.replace(/^https?:\/\//, '').trim()))
    );

    for (const host of uniqueHosts) {
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 1500);
        const url = `http://${host}/status`;
        const res = await fetch(url, { signal: controller.signal });
        clearTimeout(timeoutId);

        if (res.ok) {
          const data = await res.json();

          // Sync pump state from physical relay
          if (typeof data.pump === 'boolean') {
            setPumpOn(data.pump);
          }
          // Sync wiper state from physical motor
          if (data.wiper) {
            setWiperStatus(data.wiper);
          }
          // Sync real servo angle from physical motor
          if (typeof data.servo === 'number') {
            setPanelAngle(Math.round(data.servo));
          }
          // Sync temperature if sensor is working
          if (data.tempValid && typeof data.temp === 'number') {
            setTemperature(+(data.temp.toFixed(1)));
          }
          // Sync real-time 12V / 12W power metrics
          if (typeof data.powerWatts === 'number') {
            setCurrentPower(data.powerWatts);
          }
          const voltVal = typeof data.panelVoltage === 'number'
            ? data.panelVoltage
            : (typeof data.voltage === 'number' ? data.voltage : (typeof data.sensorVoltage === 'number' ? data.sensorVoltage : null));
          if (voltVal !== null) {
            setPanelVoltage(voltVal);
          }
          if (typeof data.panelCurrent === 'number') {
            setPanelCurrent(data.panelCurrent);
          }

          setEspConfig((prev) => ({
            ...prev,
            ip: host,
            connected: true,
            lastSeen: new Date().toLocaleTimeString(),
            leftLdr: data.leftLdr ?? prev.leftLdr,
            rightLdr: data.rightLdr ?? prev.rightLdr,
            servoAngle: typeof data.servo === 'number' ? Math.round(data.servo) : prev.servoAngle,
            hardwareTemp: data.tempValid && typeof data.temp === 'number' ? +(data.temp.toFixed(1)) : null,
            tempValid: !!data.tempValid,
            wiperStatus: data.wiper ?? prev.wiperStatus,
            powerWatts: data.powerWatts ?? prev.powerWatts,
            panelVoltage: voltVal ?? prev.panelVoltage,
            panelCurrent: data.panelCurrent ?? prev.panelCurrent,
            sunlightPct: data.sunlightPct ?? prev.sunlightPct,
            camConnected: Boolean(data.camConnected),
            camIp: data.camIp || prev.camIp,
          }));
          if (data.camIp && !camIp) {
            setCamIp(data.camIp);
          }

          return; // Successfully updated from active host
        }
      } catch (err) {
        // Continue to try next candidate IP
      }
    }

    // If none responded
    setEspConfig((prev) => ({ ...prev, connected: false }));
  }, [espConfig.ip]);

  // Poll ESP32 hardware status every 2 seconds
  useEffect(() => {
    syncHardwareStatus();
    const interval = setInterval(syncHardwareStatus, 2000);
    return () => clearInterval(interval);
  }, [syncHardwareStatus]);

  // Poll YOLOv8n ESP32-CAM Detector (port 5000) every 1.5 seconds
  const syncDetectorStatus = useCallback(async () => {
    const devHost = getDevHost();
    const bridgeIpOnly = (espConfig.ip || '').replace(/^https?:\/\//, '').split(':')[0];
    const candidates = Array.from(new Set([
      detectorHost,
      bridgeIpOnly ? `${bridgeIpOnly}:5000` : null,
      devHost ? `${devHost}:5000` : null,
      '172.20.10.3:5000',
      'localhost:5000',
    ].filter(Boolean)));

    for (const host of candidates) {
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 1200);
        const res = await fetch(`http://${host}/api/status`, { signal: controller.signal });
        clearTimeout(timeoutId);
        if (res.ok) {
          const data = await res.json();
          setDetectorHost(host);
          setDetectorStatus({
            connected: Boolean(data.connected),
            source_mode: data.source_mode || 'idle',
            source_url: data.source_url || '',
            status_message: data.status_message || '',
            fps: data.fps || 0,
            detections: Array.isArray(data.detections) ? data.detections : [],
            history: Array.isArray(data.history) ? data.history : [],
          });
          return;
        }
      } catch (e) { }
    }
  }, [detectorHost, espConfig.ip]);

  useEffect(() => {
    syncDetectorStatus();
    const interval = setInterval(syncDetectorStatus, 1500);
    return () => clearInterval(interval);
  }, [syncDetectorStatus]);

  const connectDetectorCam = useCallback(async (mode = 'esp_stream', ip = '') => {
    try {
      await fetch(`http://${detectorHost}/api/connect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode, esp_ip: ip }),
      });
      syncDetectorStatus();
    } catch (e) { }
  }, [detectorHost, syncDetectorStatus]);

  const stopDetectorCam = useCallback(async () => {
    try {
      await fetch(`http://${detectorHost}/api/stop`, { method: 'POST' });
      syncDetectorStatus();
    } catch (e) { }
  }, [detectorHost, syncDetectorStatus]);

  const saveDetectorSnapshot = useCallback(async () => {
    try {
      const res = await fetch(`http://${detectorHost}/api/snapshot`, { method: 'POST' });
      return await res.json();
    } catch (e) {
      return { ok: false };
    }
  }, [detectorHost]);

  // Wiper Servo Commands (±90 degrees)
  const [wiperAngle, setWiperAngle] = useState(90);

  const triggerWiperCycle = useCallback(async () => {
    try {
      const cleanHost = espConfig.ip.replace(/^https?:\/\//, '').trim();
      await fetch(`http://${cleanHost}/wiper/cycle`);
      setWiperStatus('SWEEP_+90');
    } catch (e) { }
  }, [espConfig.ip]);

  const triggerWiperForward = useCallback(async () => {
    try {
      const cleanHost = espConfig.ip.replace(/^https?:\/\//, '').trim();
      await fetch(`http://${cleanHost}/wiper/forward`);
      setWiperStatus('SWEEP_+90');
      setWiperAngle(180);
    } catch (e) { }
  }, [espConfig.ip]);

  const triggerWiperBackward = useCallback(async () => {
    try {
      const cleanHost = espConfig.ip.replace(/^https?:\/\//, '').trim();
      await fetch(`http://${cleanHost}/wiper/backward`);
      setWiperStatus('SWEEP_-90');
      setWiperAngle(0);
    } catch (e) { }
  }, [espConfig.ip]);

  const triggerWiperStop = useCallback(async () => {
    try {
      const cleanHost = espConfig.ip.replace(/^https?:\/\//, '').trim();
      await fetch(`http://${cleanHost}/wiper/stop`);
      setWiperStatus('CENTER_90');
      setWiperAngle(90);
    } catch (e) { }
  }, [espConfig.ip]);

  // ESP32-CAM Controls (Pins 13 & 14)
  const updateCamIp = useCallback(async (newCamIp) => {
    const cleaned = (newCamIp || '').replace(/^https?:\/\//, '').replace(/\/+$/, '').trim();
    setCamIp(cleaned);
    setEspConfig((prev) => ({ ...prev, camIp: cleaned, camConnected: Boolean(cleaned) }));
    try {
      const cleanHost = espConfig.ip.replace(/^https?:\/\//, '').trim();
      await fetch(`http://${cleanHost}/cam/config?ip=${encodeURIComponent(cleaned)}`);
    } catch (e) { }
  }, [espConfig.ip]);

  const toggleCamFlash = useCallback(async (directIp = '') => {
    const nextFlash = !camFlash;
    setCamFlash(nextFlash);
    const val = nextFlash ? 1 : 0;
    const camHost = (typeof directIp === 'string' && directIp) ? directIp : (camIp || espConfig.camIp || '');
    const requests = [];
    if (detectorHost) {
      requests.push(fetch(`http://${detectorHost}/api/flash?state=${val}`).catch(() => { }));
    }
    if (espConfig.ip) {
      const cleanHost = espConfig.ip.replace(/^https?:\/\//, '').trim();
      requests.push(fetch(`http://${cleanHost}/cam/flash?state=${val}`).catch(() => { }));
    }
    if (camHost) {
      const cleanCam = camHost.replace(/^https?:\/\//, '').split('/')[0].split(':')[0];
      if (cleanCam) {
        requests.push(fetch(`http://${cleanCam}/flash?state=${val}`).catch(() => { }));
      }
    }
    await Promise.all(requests);
  }, [camFlash, camIp, detectorHost, espConfig.ip, espConfig.camIp]);

  // Dedicated Cleaning Servo (Pin 14 - 90° Sweep & Manual)
  const [cleanServoAngle, setCleanServoAngle] = useState(0);
  const lastDustCleanRef = useRef(0);
  const triggerCleanServo90 = useCallback(async () => {
    try {
      const cleanHost = espConfig.ip.replace(/^https?:\/\//, '').trim();
      await fetch(`http://${cleanHost}/clean/servo`);
    } catch (e) { }
  }, [espConfig.ip]);

  const setCleanServoManual = useCallback(async (deg) => {
    const target = deg > 0 ? 95 : 0;
    setCleanServoAngle(target);
    try {
      const cleanHost = espConfig.ip.replace(/^https?:\/\//, '').trim();
      await fetch(`http://${cleanHost}/clean/servo?angle=${target}`);
    } catch (e) { }
  }, [espConfig.ip]);

  // Cleaning Session
  const [cleaningHistory, setCleaningHistory] = useState([
    { id: '1', date: 'Yesterday, 08:30 PM', duration: '45s', waterUsed: '1.2 L', result: 'Completed' },
    { id: '2', date: '2 Nov, 09:15 AM', duration: '60s', waterUsed: '1.5 L', result: 'Completed' },
    { id: '3', date: '30 Oct, 07:00 PM', duration: '45s', waterUsed: '1.1 L', result: 'Completed' },
  ]);

  const startCleaning = useCallback(() => {
    if (isCleaningActive) return;
    setIsCleaningActive(true);
    setCleaningTimer(30);
    setCleaningProgress(0);
    setCleaningStatusText('Cleaning (Pin 14: 95° Sweep)...');
    setPumpState(true);
    setCleanServoAngle(95);
    setCleanServoManual(95);
    triggerWiperCycle();

    let timeLeft = 30;
    const interval = setInterval(() => {
      timeLeft -= 1;
      setCleaningTimer(timeLeft);
      setCleaningProgress((30 - timeLeft) / 30);

      if (timeLeft <= 0) {
        clearInterval(interval);
        setIsCleaningActive(false);
        setCleaningProgress(1);
        setCleaningStatusText('Complete');
        setPumpState(false);
        setCleanServoAngle(0);
        setCleanServoManual(0);
        triggerWiperStop();
        setDustLevel((prev) => Math.max(5, prev - 20));
        setWaterLevel((prev) => Math.max(0, prev - 5));
        setCleaningHistory((prev) => [
          {
            id: String(Date.now()),
            date: 'Just now',
            duration: '30s',
            waterUsed: '0.8 L',
            result: 'Completed',
          },
          ...prev,
        ]);
      }
    }, 1000);

    cleaningIntervalRef.current = interval;
  }, [isCleaningActive, setPumpState, triggerWiperCycle, triggerWiperStop, setCleanServoManual]);

  const stopCleaning = useCallback(() => {
    if (cleaningIntervalRef.current) {
      clearInterval(cleaningIntervalRef.current);
    }
    setIsCleaningActive(false);
    setCleaningStatusText('Aborted');
    setPumpState(false);
    setCleanServoAngle(0);
    setCleanServoManual(0);
    triggerWiperStop();
  }, [setPumpState, triggerWiperStop, setCleanServoManual]);

  // Auto-clean: if ESP32-CAM detects Dusty below 85%, rotate Pin 14 90° & run slow ±90° sweep
  useEffect(() => {
    if (isCleaningActive || !detectorStatus?.connected || !Array.isArray(detectorStatus.detections)) return;
    const dustBelow85 = detectorStatus.detections.find(
      (d) => (d.label || '').toLowerCase().includes('dust') && typeof d.confidence === 'number' && d.confidence < 85
    );
    if (dustBelow85) {
      const now = Date.now();
      if (now - lastDustCleanRef.current > 45000) {
        lastDustCleanRef.current = now;
        startCleaning();
      }
    }
  }, [detectorStatus, isCleaningActive, startCleaning]);

  const triggerCleaning = useCallback(() => {
    startCleaning();
  }, [startCleaning]);

  const refillWaterTank = useCallback(() => {
    setWaterLevel(100);
  }, []);

  // Cooling
  const [isCoolingActive, setIsCoolingActive] = useState(false);
  const [fanStatus, setFanStatus] = useState('Auto');

  const toggleCooling = useCallback(() => {
    setIsCoolingActive((prev) => {
      const next = !prev;
      setPumpState(next);
      return next;
    });
  }, [setPumpState]);

  // Schedules
  const [schedules, setSchedules] = useState([
    { id: '1', name: 'Morning Wash', time: '07:00 AM', days: ['Mon', 'Wed', 'Fri'], enabled: true, type: 'Cleaning' },
    { id: '2', name: 'Afternoon Cool-off', time: '01:30 PM', days: ['Daily'], enabled: true, type: 'Cooling' },
    { id: '3', name: 'Evening Rinse', time: '06:00 PM', days: ['Tue', 'Thu', 'Sat'], enabled: false, type: 'Cleaning' },
  ]);

  const toggleSchedule = useCallback((id) => {
    setSchedules((prev) =>
      prev.map((s) => (s.id === id ? { ...s, enabled: !s.enabled } : s))
    );
  }, []);

  const addSchedule = useCallback((newSched) => {
    setSchedules((prev) => [
      ...prev,
      { id: String(Date.now()), enabled: true, ...newSched },
    ]);
  }, []);

  // Faults
  const [faults] = useState([
    { id: '1', title: 'Low Water Pressure', severity: 'warning', component: 'Pump Relay (Pin 26)', time: '2 hours ago', resolved: false },
    { id: '2', title: 'Dust Buildup Warning', severity: 'info', component: 'Optical LDR Sensor', time: 'Yesterday', resolved: false },
    { id: '3', title: 'Tracker Wiper Obstruction', severity: 'error', component: 'Wiper Servo (Pin 32)', time: '3 days ago', resolved: true },
  ]);

  // Notifications
  const [notifications, setNotifications] = useState([
    { id: '1', title: 'Cleaning Complete', message: 'Wiper completed ±90° servo sweep cycle. 0.8L water used.', time: '10 min ago', unread: true },
    { id: '2', title: 'Peak Solar Tracking', message: 'Servo locked onto peak irradiance angle.', time: '1 hour ago', unread: true },
    { id: '3', title: 'Scheduled Cool-off Ready', message: 'Panel temperature reaching 31°C threshold.', time: '3 hours ago', unread: false },
  ]);

  const unreadNotificationsCount = notifications.filter((n) => n.unread).length;

  const markAllNotificationsRead = useCallback(() => {
    setNotifications((prev) => prev.map((n) => ({ ...n, unread: false })));
  }, []);

  // Settings
  const [settings, setSettings] = useState({
    autoCleanEnabled: true,
    autoCoolingEnabled: true,
    notificationsEnabled: true,
    ecoMode: false,
    hardwareRelayInvert: false,
    wiperStrokeSeconds: 3.5,
  });

  const updateSetting = useCallback((key, value) => {
    setSettings((prev) => ({ ...prev, [key]: value }));
  }, []);

  return (
    <AppContext.Provider
      value={{
        isAuthenticated,
        setIsAuthenticated,
        isAuthLoading,
        setUser,
        logout,
        user,
        systemOnline,
        setSystemOnline,
        sunTrackingActive,
        setSunTrackingActive,
        panelAngle,
        currentPower,
        todayEnergy,
        totalEnergy,
        efficiency,
        batteryLevel,
        panelVoltage,
        panelCurrent,
        batteryVoltage,
        isCharging,
        temperature,
        dustLevel,
        setDustLevel,
        waterLevel,
        setWaterLevel,
        location,
        setLocation,
        coords,
        weather,
        weatherLoading,
        weatherError,
        refreshWeather,
        detectDeviceLocationAndWeather,
        fetchWeatherForCity,
        isCleaningActive,
        cleaningTimer,
        cleaningProgress,
        cleaningStatusText,
        cleaningHistory,
        startCleaning,
        stopCleaning,
        triggerCleaning,
        refillWaterTank,
        isCoolingActive,
        toggleCooling,
        fanStatus,
        schedules,
        toggleSchedule,
        addSchedule,
        faults,
        notifications,
        unreadNotificationsCount,
        markAllNotificationsRead,
        pumpOn,
        setPumpState,
        togglePump,
        wiperStatus,
        wiperAngle,
        setWiperAngle,
        triggerWiperCycle,
        triggerWiperForward,
        triggerWiperBackward,
        triggerWiperStop,
        triggerCleanServo90,
        cleanServoAngle,
        setCleanServoManual,
        espConfig,
        updateEspIp,
        camIp,
        camFlash,
        updateCamIp,
        toggleCamFlash,
        detectorHost,
        detectorStatus,
        connectDetectorCam,
        stopDetectorCam,
        saveDetectorSnapshot,
        syncHardwareStatus,
        invertRelay,
        toggleInvertRelay,
        settings,
        updateSetting,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => useContext(AppContext);
