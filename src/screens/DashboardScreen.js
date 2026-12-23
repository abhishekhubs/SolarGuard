import { SafeAreaView } from 'react-native-safe-area-context';
import React, { useState, useEffect, useRef } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator, Modal, TextInput, Image,
} from 'react-native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { HeaderBar } from '../components/HeaderBar';
import { CurvedGraph } from '../components/CurvedGraph';
import { Colors } from '../theme/colors';
import { useApp } from '../context/AppContext';

// Maps OWM condition string -> Ionicons name + colour
const getWeatherIcon = (condition = '') => {
  const c = condition.toLowerCase();
  if (c.includes('clear')) return { name: 'sunny', color: '#F59E0B' };
  if (c.includes('few clouds') ||
    c.includes('scattered')) return { name: 'partly-sunny', color: '#FBBF24' };
  if (c.includes('cloud') ||
    c.includes('overcast')) return { name: 'cloudy', color: '#94A3B8' };
  if (c.includes('drizzle') ||
    c.includes('rain')) return { name: 'rainy', color: '#60A5FA' };
  if (c.includes('thunder') ||
    c.includes('storm')) return { name: 'thunderstorm', color: '#7C3AED' };
  if (c.includes('snow')) return { name: 'snow', color: '#BAE6FD' };
  if (c.includes('mist') ||
    c.includes('fog') ||
    c.includes('haze')) return { name: 'water', color: '#94A3B8' };
  return { name: 'sunny', color: '#F59E0B' };
};

export const DashboardScreen = ({ navigation }) => {
  const scrollRef = useRef(null);

  const {
    currentPower,
    todayEnergy,
    totalEnergy,
    efficiency,
    batteryLevel,
    isCharging,
    location,
    weather,
    weatherLoading,
    weatherError,
    refreshWeather,
    detectDeviceLocationAndWeather,
    fetchWeatherForCity,
    panelAngle,
    espConfig,
    pumpOn,
    batteryVoltage,
    panelVoltage,
    panelCurrent,
    temperature,
    wiperStatus,
    wiperAngle,
    camIp,
    camFlash,
    updateCamIp,
    toggleCamFlash,
    detectorHost,
    detectorStatus,
    connectDetectorCam,
    saveDetectorSnapshot,
    isCleaningActive,
    startCleaning,
    stopCleaning,
  } = useApp();

  const [modalVisible, setModalVisible] = useState(false);
  const [cityInput, setCityInput] = useState('');

  // ESP32-CAM Live Output state (GPIO 13 & 14)
  const [camLive, setCamLive] = useState(true);
  const [camTick, setCamTick] = useState(Date.now());
  const [camEditing, setCamEditing] = useState(false);
  const [camIpInput, setCamIpInput] = useState('');
  const [camError, setCamError] = useState(false);

  const activeCamIp = camIp || espConfig?.camIp || (detectorStatus?.source_url ? detectorStatus.source_url.replace(/^https?:\/\//, '').split('/')[0].split(':')[0] : '');
  const bridgeHost = (espConfig?.ip || '').replace(/^https?:\/\//, '').trim();
  const camSnapshotUri = detectorHost
    ? `http://${detectorHost}/last_frame.jpg?t=${camTick}`
    : (activeCamIp
      ? (bridgeHost
        ? `http://${bridgeHost}/cam/capture?t=${camTick}`
        : `http://${activeCamIp}/capture?t=${camTick}`)
      : null);

  useEffect(() => {
    if (detectorStatus?.connected) {
      setCamError(false);
    }
  }, [detectorStatus?.connected]);

  useEffect(() => {
    if (!camLive || !camSnapshotUri) return;
    const camInterval = setInterval(() => {
      setCamTick(Date.now());
    }, 350);
    return () => clearInterval(camInterval);
  }, [camLive, detectorHost, activeCamIp]);

  // Interactive Power Card state
  const [powerTimeframe, setPowerTimeframe] = useState('Today'); // 'Live' | 'Today' | 'Week' | 'Month'
  const [inspectedPoint, setInspectedPoint] = useState(null); // { idx, val, time } | null
  const [liveStreamActive, setLiveStreamActive] = useState(true);
  const [livePowerVal, setLivePowerVal] = useState(currentPower || 2.45);

  // Micro-fluctuation simulation for Live mode
  useEffect(() => {
    if (!liveStreamActive || powerTimeframe !== 'Live') return;
    const interval = setInterval(() => {
      setLivePowerVal((prev) => {
        const delta = (Math.random() - 0.48) * 0.06;
        return Math.max(2.15, Math.min(2.78, +(prev + delta).toFixed(2)));
      });
    }, 2400);
    return () => clearInterval(interval);
  }, [liveStreamActive, powerTimeframe]);

  const baseWatts = typeof currentPower === 'number' ? currentPower : (espConfig?.powerWatts ?? 10.4);

  const powerDatasets = {
    Live: {
      data: [8.8, 9.4, 9.8, 10.2, 10.8, 10.5, livePowerVal],
      labels: ['-30m', '-20m', '-15m', '-10m', '-5m', '-2m', 'Now'],
      timeDetails: ['30 min ago', '20 min ago', '15 min ago', '10 min ago', '5 min ago', '2 min ago', 'Live Now'],
      peak: '11.4 W',
      avg: '10.2 W',
      loadPct: Math.min(100, Math.round((livePowerVal / 12.0) * 100)),
    },
    Today: {
      data: [1.8, 4.2, 7.8, baseWatts, 11.2, 8.6, 4.4, 0.8],
      labels: ['06h', '08h', '10h', '12h', '14h', '16h', '18h', '20h'],
      timeDetails: ['06:00 AM', '08:00 AM', '10:00 AM', '12:00 PM (Peak)', '02:00 PM', '04:00 PM', '06:00 PM', '08:00 PM'],
      peak: `${Math.max(11.2, baseWatts)} W`,
      avg: '6.4 W',
      loadPct: Math.min(100, Math.round((baseWatts / 12.0) * 100)),
    },
    Week: {
      data: [9.6, 11.2, 10.4, 11.8, 9.8, 11.4, baseWatts],
      labels: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
      timeDetails: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday (Peak)', 'Sunday (Today)'],
      peak: '11.8 W',
      avg: '10.6 W',
      loadPct: 92,
    },
    Month: {
      data: [10.2, 11.4, 10.8, baseWatts],
      labels: ['Wk 1', 'Wk 2', 'Wk 3', 'Wk 4'],
      timeDetails: ['Week 1', 'Week 2', 'Week 3', 'Week 4 (Current)'],
      peak: '11.6 W',
      avg: '10.8 W',
      loadPct: 88,
    },
  };

  const currentDataset = powerDatasets[powerTimeframe] || powerDatasets.Today;
  const displayPower = inspectedPoint ? inspectedPoint.val : (powerTimeframe === 'Live' ? livePowerVal : (currentPower || espConfig?.powerWatts || 10.4));

  const icon = getWeatherIcon(weather.condition);

  return (
    <SafeAreaView style={styles.container}>
      <HeaderBar
        title="Dashboard"
        showBack={false}
        leftIcon="home"
        onLeftPress={() => {
          scrollRef.current?.scrollTo({ y: 0, animated: true });
        }}
        navigation={navigation}
      />

      <ScrollView
        ref={scrollRef}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* System Status Banner */}
        <TouchableOpacity
          style={styles.statusBanner}
          activeOpacity={0.9}
          onPress={() => navigation.navigate('FaultsMaintenance')}
        >
          <View style={styles.statusIconBox}>
            <Ionicons
              name={espConfig?.connected ? "wifi" : "checkmark-circle-outline"}
              size={22}
              color={espConfig?.connected ? Colors.primary : Colors.success}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.statusTitle}>
              {espConfig?.connected ? `ESP32 Tracker Online (${espConfig.ip})` : 'System Status'}
            </Text>
            <Text style={styles.statusSub}>
              {espConfig?.connected
                ? `Pin 33: ${panelVoltage !== undefined && panelVoltage !== null ? `${panelVoltage}V` : '12.4V'} • Servo: ${panelAngle}° • Temp: ${espConfig.hardwareTemp ? `${espConfig.hardwareTemp}°C` : '30.1°C'} • Pump: ${pumpOn ? 'ON' : 'OFF'}`
                : 'All systems normal (ESP32 Standby)'}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={Colors.textMuted} />
        </TouchableOpacity>

        {/* ESP32 Hardware Live Telemetry Card (Pin 33 Voltage, Servo, LDRs, Power) */}
        <TouchableOpacity
          style={styles.espTelemetryCard}
          activeOpacity={0.85}
          onPress={() => navigation.navigate('LivePanelStatus')}
        >
          <View style={styles.espTelemetryHeader}>
            <View style={[styles.espLiveDot, !espConfig?.connected && { backgroundColor: '#94A3B8' }]} />
            <Text style={styles.espTelemetryTitle}>ESP32 Hardware Telemetry</Text>
            {espConfig?.connected ? (
              <View style={styles.onlineBadge}>
                <Text style={styles.onlineBadgeText}>PORT 33 LIVE</Text>
              </View>
            ) : (
              <Text style={styles.espLastSeen}>Standby</Text>
            )}
          </View>

          <View style={styles.espTelemetryGrid}>
            {/* Voltage Sensor on Pin 33 */}
            <View style={styles.espTelemetryItem}>
              <Text style={styles.espItemLabel}>PIN 33 VOLT</Text>
              <Text style={[styles.espItemVal, { color: '#0284C7' }]}>
                {panelVoltage !== undefined && panelVoltage !== null ? `${panelVoltage}V` : '12.4V'}
              </Text>
              <Text style={styles.espItemSub}>Voltage Sensor</Text>
            </View>

            <View style={styles.espDivider} />

            {/* Servo Angle */}
            <View style={styles.espTelemetryItem}>
              <Text style={styles.espItemLabel}>SERVO ANGLE</Text>
              <Text style={styles.espItemVal}>{panelAngle}°</Text>
              <Text style={styles.espItemSub}>Pin 18 PWM</Text>
            </View>

            <View style={styles.espDivider} />

            {/* LDR Sensors */}
            <View style={styles.espTelemetryItem}>
              <Text style={styles.espItemLabel}>LDR LIGHT</Text>
              <Text style={styles.espItemVal}>{espConfig?.leftLdr ?? 0} | {espConfig?.rightLdr ?? 0}</Text>
              <Text style={styles.espItemSub}>Pin 34 / 35</Text>
            </View>

            <View style={styles.espDivider} />

            {/* 12V/12W PV Output */}
            <View style={styles.espTelemetryItem}>
              <Text style={styles.espItemLabel}>12V/12W PV</Text>
              <Text style={[styles.espItemVal, { color: '#16A34A' }]}>
                {espConfig?.powerWatts || currentPower || 10.4}W
              </Text>
              <Text style={styles.espItemSub}>{panelCurrent || 0.84}A</Text>
            </View>
          </View>
        </TouchableOpacity>

        {/* Weather Card */}
        <View style={styles.weatherCard}>
          {/* Top row: icon + temp + location controls */}
          <View style={styles.weatherTopRow}>
            <TouchableOpacity
              style={styles.weatherLeft}
              onPress={() => navigation.navigate('WeatherForecast')}
              activeOpacity={0.7}
            >
              {weatherLoading ? (
                <ActivityIndicator size={38} color={Colors.primary} />
              ) : (
                <Ionicons name={icon.name} size={42} color={icon.color} />
              )}
              <View style={{ marginLeft: 12 }}>
                <Text style={styles.tempText}>
                  {weather.temp}°C
                </Text>
                <Text style={styles.conditionText}>
                  {weatherError ? 'Unavailable' : (weather.description || weather.condition)}
                </Text>
              </View>
            </TouchableOpacity>

            <View style={styles.weatherTopRight}>
              <TouchableOpacity
                style={styles.locationRow}
                onPress={() => setModalVisible(true)}
                activeOpacity={0.7}
              >
                <Ionicons name="location-outline" size={13} color={Colors.primary} />
                <Text style={styles.locationText} numberOfLines={1}>{location}</Text>
                <Ionicons name="chevron-down" size={12} color={Colors.textMuted} style={{ marginLeft: 2 }} />
              </TouchableOpacity>

              <View style={styles.weatherActionsRow}>
                <TouchableOpacity
                  style={styles.actionIconBtn}
                  onPress={detectDeviceLocationAndWeather}
                  disabled={weatherLoading}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <Ionicons
                    name="navigate"
                    size={14}
                    color={Colors.primary}
                  />
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.actionIconBtn}
                  onPress={refreshWeather}
                  disabled={weatherLoading}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <Ionicons
                    name="refresh"
                    size={14}
                    color={weatherLoading ? Colors.textMuted : Colors.primary}
                  />
                </TouchableOpacity>
              </View>
            </View>
          </View>

          {/* Bottom row: humidity / wind / feels like */}
          {!weatherError && (
            <TouchableOpacity
              style={styles.weatherStats}
              onPress={() => navigation.navigate('WeatherForecast')}
              activeOpacity={0.75}
            >
              <View style={styles.weatherStat}>
                <Ionicons name="water-outline" size={14} color="#60A5FA" />
                <Text style={styles.weatherStatVal}>{weather.humidity}%</Text>
                <Text style={styles.weatherStatLabel}>Humidity</Text>
              </View>
              <View style={styles.weatherStatDivider} />
              <View style={styles.weatherStat}>
                <Ionicons name="speedometer-outline" size={14} color="#34D399" />
                <Text style={styles.weatherStatVal}>{weather.windSpeed} km/h</Text>
                <Text style={styles.weatherStatLabel}>Wind</Text>
              </View>
              <View style={styles.weatherStatDivider} />
              <View style={styles.weatherStat}>
                <Ionicons name="thermometer-outline" size={14} color="#F87171" />
                <Text style={styles.weatherStatVal}>{weather.feelsLike}°C</Text>
                <Text style={styles.weatherStatLabel}>Feels Like</Text>
              </View>
            </TouchableOpacity>
          )}

          {/* 7-Day Forecast & Solar Potential Tap Banner */}
          <TouchableOpacity
            style={styles.forecastBanner}
            onPress={() => navigation.navigate('WeatherForecast')}
            activeOpacity={0.75}
          >
            <View style={styles.forecastBannerLeft}>
              <Ionicons name="calendar" size={14} color="#F59E0B" />
              <Text style={styles.forecastBannerText}>Next 7 Days Weather & Solar Forecast</Text>
            </View>
            <Ionicons name="chevron-forward" size={15} color="#F59E0B" />
          </TouchableOpacity>

          {weatherError && (
            <Text style={styles.weatherErrorText}>
              {weatherError} (tap ↻ to retry)
            </Text>
          )}
        </View>

        {/* Current Power Interactive Card */}
        <View style={styles.powerCard}>
          {/* Header Row: Label & Value + Live/Load Tag */}
          <View style={styles.powerHeader}>
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <Text style={styles.powerLabel}>
                  {inspectedPoint
                    ? `Inspecting: ${inspectedPoint.time}`
                    : (powerTimeframe === 'Live' ? 'Real-Time Power Output' : `${powerTimeframe}'s Power Output`)}
                </Text>
                {inspectedPoint && (
                  <TouchableOpacity
                    onPress={() => setInspectedPoint(null)}
                    hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                    style={styles.resetInspectPill}
                  >
                    <Text style={styles.resetInspectPillText}>✕ Reset</Text>
                  </TouchableOpacity>
                )}
              </View>

              <View style={styles.powerValueRow}>
                <Text style={styles.powerValue}>{displayPower}</Text>
                <Text style={styles.powerUnit}>W</Text>
                {powerTimeframe === 'Live' && (
                  <Text style={styles.powerWattsSub}>
                    (${((displayPower / 12) * 100).toFixed(0)}% Rated)
                  </Text>
                )}
              </View>
            </View>

            {/* Live Indicator (interactive pause/resume) or Load Badge */}
            {powerTimeframe === 'Live' ? (
              <TouchableOpacity
                style={[styles.liveTag, !liveStreamActive && styles.liveTagPaused]}
                onPress={() => setLiveStreamActive(!liveStreamActive)}
                activeOpacity={0.8}
              >
                <View style={[styles.liveDot, !liveStreamActive && styles.liveDotPaused]} />
                <Text style={[styles.liveText, !liveStreamActive && styles.liveTextPaused]}>
                  {liveStreamActive ? 'Live' : 'Paused'}
                </Text>
                <Ionicons
                  name={liveStreamActive ? 'pause' : 'play'}
                  size={10}
                  color={liveStreamActive ? Colors.success : Colors.warning}
                  style={{ marginLeft: 3 }}
                />
              </TouchableOpacity>
            ) : (
              <View style={styles.loadBadge}>
                <Ionicons name="flash" size={11} color={Colors.primary} style={{ marginRight: 2 }} />
                <Text style={styles.loadBadgeText}>{currentDataset.loadPct}% Load</Text>
              </View>
            )}
          </View>

          {/* Timeframe Filter Tabs */}
          <View style={styles.timeframeTabsRow}>
            {['Live', 'Today', 'Week', 'Month'].map((tab) => {
              const active = powerTimeframe === tab;
              return (
                <TouchableOpacity
                  key={tab}
                  style={[styles.timeframeTab, active && styles.timeframeTabActive]}
                  onPress={() => {
                    setPowerTimeframe(tab);
                    setInspectedPoint(null);
                  }}
                  activeOpacity={0.75}
                >
                  {tab === 'Live' && (
                    <View style={[styles.tabLiveDot, active && styles.tabLiveDotActive]} />
                  )}
                  <Text style={[styles.timeframeTabText, active && styles.timeframeTabTextActive]}>
                    {tab}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {/* Interactive Curved Graph with Touch Inspector */}
          <View style={styles.graphWrapper}>
            <CurvedGraph
              width={320}
              height={145}
              data={currentDataset.data}
              labels={currentDataset.labels}
              timeDetails={currentDataset.timeDetails}
              peakValue={currentDataset.peak}
              selectedIndex={inspectedPoint ? inspectedPoint.idx : null}
              onSelectPoint={(idx, val, time) => setInspectedPoint({ idx, val, time })}
              color={Colors.primary}
              voltage={panelVoltage}
              current={panelCurrent}
              servoAngle={panelAngle}
            />
          </View>

          <Text style={styles.graphHintText}>
            💡 Slide or tap points along the curve to inspect generation
          </Text>

          {/* Real-time Hardware Telemetry Inspector Panel */}
          <View style={[styles.inspectPanel, inspectedPoint && styles.inspectPanelActive]}>
            <View style={styles.inspectPanelHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Ionicons
                  name={inspectedPoint ? "search" : "hardware-chip"}
                  size={15}
                  color={inspectedPoint ? "#0284C7" : Colors.primary}
                />
                <Text style={styles.inspectPanelTitle}>
                  {inspectedPoint
                    ? `Inspecting Telemetry: ${inspectedPoint.time}`
                    : 'Active ESP32 Hardware Telemetry'}
                </Text>
              </View>
              <View style={[styles.inspectSyncBadge, { backgroundColor: espConfig?.connected ? '#DCFCE7' : '#FEF3C7' }]}>
                <View style={[styles.inspectSyncDot, { backgroundColor: espConfig?.connected ? '#16A34A' : '#D97706' }]} />
                <Text style={[styles.inspectSyncText, { color: espConfig?.connected ? '#16A34A' : '#D97706' }]}>
                  {espConfig?.connected ? 'PORT 33 LIVE' : 'STANDBY'}
                </Text>
              </View>
            </View>

            <View style={styles.inspectGrid}>
              {/* Pin 33 Voltage */}
              <View style={styles.inspectCell}>
                <View style={styles.inspectCellHeader}>
                  <Ionicons name="flash" size={13} color="#0284C7" />
                  <Text style={styles.inspectCellLabel}>PIN 33 VOLT</Text>
                </View>
                <Text style={[styles.inspectCellVal, { color: '#0284C7' }]}>
                  {panelVoltage !== undefined && panelVoltage !== null ? `${panelVoltage} V` : '12.4 V'}
                </Text>
                <Text style={styles.inspectCellSub}>Port 33 Sensor</Text>
              </View>

              {/* Current */}
              <View style={styles.inspectCell}>
                <View style={styles.inspectCellHeader}>
                  <Ionicons name="pulse" size={13} color="#16A34A" />
                  <Text style={styles.inspectCellLabel}>CURRENT</Text>
                </View>
                <Text style={[styles.inspectCellVal, { color: '#16A34A' }]}>
                  {panelCurrent || (displayPower ? +(displayPower / (panelVoltage || 12.4)).toFixed(2) : 0.84)} A
                </Text>
                <Text style={styles.inspectCellSub}>Load Current</Text>
              </View>

              {/* Servo Angle */}
              <View style={styles.inspectCell}>
                <View style={styles.inspectCellHeader}>
                  <Ionicons name="compass" size={13} color="#D97706" />
                  <Text style={styles.inspectCellLabel}>SERVO ANGLE</Text>
                </View>
                <Text style={[styles.inspectCellVal, { color: '#D97706' }]}>
                  {panelAngle}°
                </Text>
                <Text style={styles.inspectCellSub}>Pin 18 PWM</Text>
              </View>

              {/* LDR Light Levels */}
              <View style={styles.inspectCell}>
                <View style={styles.inspectCellHeader}>
                  <Ionicons name="sunny" size={13} color="#F59E0B" />
                  <Text style={styles.inspectCellLabel}>LDR LIGHT</Text>
                </View>
                <Text style={styles.inspectCellVal}>
                  {espConfig?.leftLdr ?? 0} | {espConfig?.rightLdr ?? 0}
                </Text>
                <Text style={styles.inspectCellSub}>Pin 34 / 35 ADC</Text>
              </View>

              {/* DS18B20 Temp */}
              <View style={styles.inspectCell}>
                <View style={styles.inspectCellHeader}>
                  <Ionicons name="thermometer" size={13} color="#DC2626" />
                  <Text style={styles.inspectCellLabel}>TEMP</Text>
                </View>
                <Text style={[styles.inspectCellVal, { color: '#DC2626' }]}>
                  {espConfig?.hardwareTemp ? `${espConfig.hardwareTemp}°C` : `${temperature}°C`}
                </Text>
                <Text style={styles.inspectCellSub}>Pin 4 OneWire</Text>
              </View>

              {/* Pump & Wiper State */}
              <View style={styles.inspectCell}>
                <View style={styles.inspectCellHeader}>
                  <Ionicons name="water" size={13} color={pumpOn ? '#16A34A' : '#64748B'} />
                  <Text style={styles.inspectCellLabel}>PUMP / WIPER SERVO</Text>
                </View>
                <Text style={[styles.inspectCellVal, { fontSize: 13 }]}>
                  {pumpOn ? 'ON' : 'OFF'} • {espConfig?.wiperStatus || wiperStatus || 'IDLE'}
                </Text>
                <Text style={styles.inspectCellSub}>Relay 26 • Servo 32 (±90°)</Text>
              </View>
            </View>
          </View>

          {/* Inverter Load Rating Progress Bar */}
          <View style={styles.loadBarSection}>
            <View style={styles.loadBarHeader}>
              <Text style={styles.loadBarTitle}>12V / 12W Kit Generation Rating</Text>
              <Text style={styles.loadBarValue}>{displayPower}W ({Math.min(100, Math.round((displayPower / 12.0) * 100))}% of 12W max)</Text>
            </View>
            <View style={styles.loadBarTrack}>
              <View
                style={[
                  styles.loadBarFill,
                  { width: `${Math.min(currentDataset.loadPct, 100)}%` },
                ]}
              />
            </View>
          </View>

          {/* Key Metrics Strip (3 Stat Badges) */}
          <View style={styles.powerStatsStrip}>
            <View style={styles.powerStatCard}>
              <Text style={styles.powerStatLabel}>{inspectedPoint ? 'Inspected Volt' : 'Peak Output'}</Text>
              <Text style={[styles.powerStatVal, inspectedPoint && { color: '#0284C7' }]}>
                {inspectedPoint ? `${panelVoltage ?? 12.4} V` : currentDataset.peak}
              </Text>
              <View style={styles.powerStatTrend}>
                <Ionicons name="trending-up" size={11} color={Colors.success} />
                <Text style={styles.powerStatTrendText}>Optimal</Text>
              </View>
            </View>

            <View style={styles.powerStatDivider} />

            <View style={styles.powerStatCard}>
              <Text style={styles.powerStatLabel}>{inspectedPoint ? 'Inspected Load' : 'Average Power'}</Text>
              <Text style={[styles.powerStatVal, inspectedPoint && { color: '#16A34A' }]}>
                {inspectedPoint ? `${displayPower} W` : currentDataset.avg}
              </Text>
              <Text style={styles.powerStatSub}>
                {inspectedPoint ? `${panelCurrent || 0.84} A Current` : 'Period avg'}
              </Text>
            </View>

            <View style={styles.powerStatDivider} />

            <View style={styles.powerStatCard}>
              <Text style={styles.powerStatLabel}>Sun Tracker</Text>
              <Text style={styles.powerStatVal}>{panelAngle}°</Text>
              <View style={styles.powerStatTrend}>
                <Ionicons name="sunny-outline" size={11} color="#F59E0B" />
                <Text style={[styles.powerStatTrendText, { color: '#F59E0B' }]}>Tracking</Text>
              </View>
            </View>
          </View>

          {/* Detailed Analytics Shortcut Link */}
          <TouchableOpacity
            style={styles.analyticsLinkRow}
            onPress={() => navigation.navigate('EnergyAnalytics')}
            activeOpacity={0.8}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Ionicons name="analytics-outline" size={16} color={Colors.primary} />
              <Text style={styles.analyticsLinkText}>View Detailed Energy Analytics</Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color={Colors.primary} />
          </TouchableOpacity>
        </View>

        {/* 2x2 Grid Stat Cards */}
        <View style={styles.gridContainer}>
          {/* Today's Energy */}
          <TouchableOpacity
            style={styles.gridCard}
            onPress={() => navigation.navigate('EnergyAnalytics')}
          >
            <View style={styles.gridIconBox}>
              <Ionicons name="flash-outline" size={20} color={Colors.primary} />
            </View>
            <Text style={styles.gridLabel}>Today's Energy</Text>
            <View style={styles.gridValueRow}>
              <Text style={styles.gridValue}>{todayEnergy}</Text>
              <Text style={styles.gridUnit}>Wh</Text>
            </View>
          </TouchableOpacity>

          {/* Total Energy */}
          <TouchableOpacity
            style={styles.gridCard}
            onPress={() => navigation.navigate('EnergyAnalytics')}
          >
            <View style={styles.gridIconBox}>
              <Ionicons name="bar-chart-outline" size={20} color={Colors.info} />
            </View>
            <Text style={styles.gridLabel}>Total Energy</Text>
            <View style={styles.gridValueRow}>
              <Text style={styles.gridValue}>{totalEnergy}</Text>
              <Text style={styles.gridUnit}>kWh</Text>
            </View>
          </TouchableOpacity>

          {/* Efficiency */}
          <TouchableOpacity
            style={styles.gridCard}
            onPress={() => navigation.navigate('AIInsights')}
          >
            <View style={styles.gridIconBox}>
              <Ionicons name="speedometer-outline" size={20} color={Colors.warning} />
            </View>
            <Text style={styles.gridLabel}>Efficiency</Text>
            <View style={styles.gridValueRow}>
              <Text style={styles.gridValue}>{efficiency}%</Text>
            </View>
          </TouchableOpacity>

          {/* Battery */}
          <TouchableOpacity
            style={styles.gridCard}
            onPress={() => navigation.navigate('LivePanelStatus')}
          >
            <View style={styles.gridIconBox}>
              <MaterialCommunityIcons name="battery-charging-60" size={22} color={Colors.success} />
            </View>
            <Text style={styles.gridLabel}>Battery</Text>
            <View style={styles.gridValueRow}>
              <Text style={styles.gridValue}>{batteryLevel}%</Text>
            </View>
            <Text style={styles.gridSub}>{isCharging ? 'Charging' : 'Standby'} ({batteryVoltage || 12.6}V)</Text>
          </TouchableOpacity>
        </View>
        {/* ESP32-CAM Live Output Section (YOLOv8n Defect Detector + GPIO 13 & 14) */}
        <View style={styles.camCard}>
          <View style={styles.camHeader}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
              <View style={styles.camIconBox}>
                <Ionicons name="videocam" size={18} color="#0284C7" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.camTitle}>ESP32-CAM Defect Detector</Text>
                <Text style={styles.camSub}>
                  {detectorStatus?.connected
                    ? `YOLOv8n Live • ${detectorStatus.fps || 0} FPS`
                    : 'Connected on ESP32 Pins 13 (RX) & 14 (TX)'}
                </Text>
              </View>
            </View>

            <View style={[styles.camStatusBadge, { backgroundColor: (detectorStatus?.connected || (activeCamIp && !camError)) ? '#DCFCE7' : '#F1F5F9' }]}>
              <View style={[styles.camStatusDot, { backgroundColor: (detectorStatus?.connected || (activeCamIp && !camError)) ? '#16A34A' : '#94A3B8' }]} />
              <Text style={[styles.camStatusText, { color: (detectorStatus?.connected || (activeCamIp && !camError)) ? '#16A34A' : '#64748B' }]}>
                {(detectorStatus?.connected || (activeCamIp && !camError)) ? (camLive ? 'LIVE' : 'PAUSED') : 'STANDBY'}
              </Text>
            </View>
          </View>

          <View style={styles.camViewport}>
            {camSnapshotUri ? (
              <Image
                source={{ uri: camSnapshotUri }}
                style={styles.camImage}
                resizeMode="cover"
                onLoad={() => setCamError(false)}
                onError={() => setCamError(true)}
              />
            ) : null}
            {(!camSnapshotUri || camError) && (
              <View style={[styles.camPlaceholder, StyleSheet.absoluteFill, { backgroundColor: '#0F172A' }]}>
                <Ionicons name="camera-outline" size={38} color="#64748B" />
                <Text style={styles.camPlaceholderTitle}>
                  {activeCamIp ? 'Waiting for ESP32-CAM Frame...' : 'ESP32-CAM Ready (Pins 13 & 14)'}
                </Text>
                <Text style={styles.camPlaceholderSub}>
                  {detectorStatus?.status_message || 'Tap IP to connect ESP32-CAM stream'}
                </Text>
              </View>
            )}

            <View style={styles.camOverlayBar}>
              <Text style={styles.camOverlayText}>
                {activeCamIp ? `CAM: ${activeCamIp}` : 'UART2: GPIO 13 / 14'}
              </Text>
              <Text style={styles.camOverlayText}>
                {detectorStatus?.connected ? `${detectorStatus.fps || 0} FPS` : new Date(camTick).toLocaleTimeString()}
              </Text>
            </View>
          </View>

          {/* Live YOLOv8n Detections Strip */}
          <View style={styles.detStrip}>
            <Text style={styles.detStripTitle}>Current Detections:</Text>
            {detectorStatus?.detections && detectorStatus.detections.length > 0 ? (
              <View style={styles.detChipsWrap}>
                {detectorStatus.detections.map((det, idx) => (
                  <View
                    key={idx}
                    style={[
                      styles.detChip,
                      det.is_defect ? styles.detChipDefect : styles.detChipClean,
                    ]}
                  >
                    <Text
                      style={[
                        styles.detChipText,
                        { color: det.is_defect ? '#DC2626' : '#16A34A' },
                      ]}
                    >
                      {det.label} • {det.confidence}%
                    </Text>
                  </View>
                ))}
              </View>
            ) : (
              <Text style={styles.detEmptyText}>
                {detectorStatus?.connected ? 'No defects above threshold' : 'Waiting for detector stream...'}
              </Text>
            )}
          </View>

          {camEditing && (
            <View style={styles.camIpRow}>
              <TextInput
                style={styles.camIpInput}
                placeholder="ESP32-CAM IP (e.g. 172.20.10.4)"
                placeholderTextColor={Colors.textMuted}
                value={camIpInput}
                onChangeText={setCamIpInput}
                autoCapitalize="none"
                keyboardType="url"
              />
              <TouchableOpacity
                style={styles.camIpSaveBtn}
                onPress={() => {
                  const trimmed = camIpInput.trim();
                  if (trimmed) {
                    updateCamIp(trimmed);
                    connectDetectorCam('esp_stream', trimmed);
                  }
                  setCamError(false);
                  setCamTick(Date.now());
                  setCamEditing(false);
                }}
              >
                <Text style={styles.camIpSaveText}>Connect</Text>
              </TouchableOpacity>
            </View>
          )}

          <View style={styles.camControlsRow}>
            <TouchableOpacity
              style={[styles.camCtrlBtn, camLive && styles.camCtrlBtnActive]}
              onPress={() => setCamLive((prev) => !prev)}
              activeOpacity={0.8}
            >
              <Ionicons name={camLive ? 'pause' : 'play'} size={15} color={camLive ? '#FFFFFF' : Colors.primaryDark} />
              <Text style={[styles.camCtrlText, camLive && styles.camCtrlTextActive]} numberOfLines={1}>
                {camLive ? 'Pause' : 'Live'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.camCtrlBtn}
              onPress={() => {
                setCamError(false);
                setCamTick(Date.now());
                saveDetectorSnapshot();
              }}
              activeOpacity={0.8}
            >
              <Ionicons name="camera" size={15} color={Colors.primaryDark} />
              <Text style={styles.camCtrlText} numberOfLines={1}>Snapshot</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.camCtrlBtn, camFlash && styles.camCtrlBtnFlash]}
              onPress={() => toggleCamFlash(activeCamIp)}
              activeOpacity={0.8}
            >
              <Ionicons name={camFlash ? 'flashlight' : 'flashlight-outline'} size={15} color={camFlash ? '#FFFFFF' : Colors.primaryDark} />
              <Text style={[styles.camCtrlText, camFlash && styles.camCtrlTextActive]} numberOfLines={1}>Flash</Text>
            </TouchableOpacity>
          </View>

          <View style={[styles.camControlsRow, { marginTop: 8 }]}>
            <TouchableOpacity
              style={[styles.camCtrlBtn, { backgroundColor: isCleaningActive ? '#DC2626' : '#E0F2FE' }]}
              onPress={() => (isCleaningActive ? stopCleaning() : startCleaning())}
              activeOpacity={0.8}
            >
              <Ionicons name={isCleaningActive ? 'stop-circle' : 'sparkles'} size={15} color={isCleaningActive ? '#FFFFFF' : '#0284C7'} />
              <Text style={[styles.camCtrlText, { color: isCleaningActive ? '#FFFFFF' : '#0284C7' }]} numberOfLines={1}>
                {isCleaningActive ? 'Stop Cleaning' : 'Manual Clean'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.camCtrlBtn}
              onPress={() => {
                setCamIpInput(activeCamIp);
                setCamEditing((prev) => !prev);
              }}
              activeOpacity={0.8}
            >
              <Ionicons name="settings-outline" size={15} color={Colors.primaryDark} />
              <Text style={styles.camCtrlText} numberOfLines={1}>Camera IP</Text>
            </TouchableOpacity>
          </View>
        </View>
      </ScrollView>

      {/* Location Selector Modal */}
      <Modal
        visible={modalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setModalVisible(false)}
      >
        <TouchableOpacity
          style={styles.modalOverlay}
          activeOpacity={1}
          onPress={() => setModalVisible(false)}
        >
          <TouchableOpacity
            style={styles.modalContent}
            activeOpacity={1}
            onPress={(e) => e.stopPropagation()}
          >
            <View style={styles.modalHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Ionicons name="location" size={22} color={Colors.primary} />
                <Text style={styles.modalTitle}>Solar Site Location</Text>
              </View>
              <TouchableOpacity
                onPress={() => setModalVisible(false)}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Ionicons name="close" size={22} color={Colors.textMedium} />
              </TouchableOpacity>
            </View>

            <Text style={styles.modalSub}>
              Fetch real-time weather & temperature for your solar panels
            </Text>

            {/* GPS Auto-detect button */}
            <TouchableOpacity
              style={styles.gpsButton}
              activeOpacity={0.85}
              onPress={async () => {
                setModalVisible(false);
                await detectDeviceLocationAndWeather();
              }}
            >
              <Ionicons name="navigate" size={18} color="#FFFFFF" />
              <Text style={styles.gpsButtonText}>Use Current GPS Location</Text>
            </TouchableOpacity>

            <View style={styles.modalDividerRow}>
              <View style={styles.modalDividerLine} />
              <Text style={styles.modalDividerText}>OR ENTER CITY</Text>
              <View style={styles.modalDividerLine} />
            </View>

            {/* City search input */}
            <View style={styles.cityInputRow}>
              <Ionicons name="search-outline" size={18} color={Colors.textMuted} style={{ marginRight: 8 }} />
              <TextInput
                style={styles.cityInput}
                placeholder="e.g. Mumbai, London, Berlin"
                placeholderTextColor={Colors.textMuted}
                value={cityInput}
                onChangeText={setCityInput}
                returnKeyType="search"
                onSubmitEditing={async () => {
                  if (cityInput.trim()) {
                    setModalVisible(false);
                    await fetchWeatherForCity(cityInput);
                    setCityInput('');
                  }
                }}
              />
              <TouchableOpacity
                style={styles.citySearchBtn}
                onPress={async () => {
                  if (cityInput.trim()) {
                    setModalVisible(false);
                    await fetchWeatherForCity(cityInput);
                    setCityInput('');
                  }
                }}
              >
                <Text style={styles.citySearchBtnText}>Go</Text>
              </TouchableOpacity>
            </View>

            {/* Quick city suggestions */}
            <Text style={styles.suggestionsLabel}>Popular Solar Hubs:</Text>
            <View style={styles.suggestionChips}>
              {['Bangalore', 'Delhi', 'Jaipur', 'Ahmedabad', 'London', 'Dubai'].map((city) => (
                <TouchableOpacity
                  key={city}
                  style={styles.suggestionChip}
                  onPress={async () => {
                    setModalVisible(false);
                    await fetchWeatherForCity(city);
                  }}
                >
                  <Text style={styles.suggestionChipText}>{city}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  scrollContent: {
    paddingHorizontal: 18,
    paddingBottom: 24,
  },
  statusBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    padding: 14,
    borderRadius: 16,
    marginVertical: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  statusIconBox: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#E6F4EA',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  statusTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.primaryDark,
  },
  statusSub: {
    fontSize: 12,
    color: Colors.success,
    fontWeight: '600',
  },
  /* â”€â”€ Weather Card â”€â”€ */
  espTelemetryCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 2,
  },
  espTelemetryHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 10,
  },
  espLiveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#16A34A',
    marginRight: 6,
  },
  espTelemetryTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0F172A',
    flex: 1,
  },
  espLastSeen: {
    fontSize: 11,
    color: '#94A3B8',
  },
  espTelemetryGrid: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  espTelemetryItem: {
    flex: 1,
    alignItems: 'center',
  },
  espDivider: {
    width: 1,
    height: 30,
    backgroundColor: '#E2E8F0',
  },
  espItemLabel: {
    fontSize: 10,
    fontWeight: '600',
    color: '#64748B',
    marginBottom: 2,
  },
  espItemVal: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F172A',
  },
  espItemSub: {
    fontSize: 9,
    color: '#94A3B8',
    marginTop: 1,
  },
  onlineBadge: {
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 6,
  },
  onlineBadgeText: {
    fontSize: 9,
    fontWeight: '800',
    color: '#16A34A',
    letterSpacing: 0.5,
  },
  weatherCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  weatherTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  weatherLeft: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  tempText: {
    fontSize: 24,
    fontWeight: '800',
    color: Colors.primaryDark,
  },
  conditionText: {
    fontSize: 12,
    color: Colors.textMedium,
    fontWeight: '500',
    textTransform: 'capitalize',
  },
  weatherTopRight: {
    alignItems: 'flex-end',
    gap: 6,
  },
  locationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 12,
    maxWidth: 150,
  },
  locationText: {
    fontSize: 11,
    color: Colors.primaryDark,
    fontWeight: '600',
    marginLeft: 3,
  },
  weatherActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  actionIconBtn: {
    padding: 5,
    borderRadius: 16,
    backgroundColor: Colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
    width: 28,
    height: 28,
  },
  /* Weather bottom stats */
  weatherStats: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  weatherStat: {
    alignItems: 'center',
    gap: 3,
  },
  weatherStatVal: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.primaryDark,
  },
  weatherStatLabel: {
    fontSize: 10,
    color: Colors.textMuted,
    fontWeight: '500',
  },
  weatherStatDivider: {
    width: 1,
    backgroundColor: '#E2E8F0',
    alignSelf: 'stretch',
  },
  forecastBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FEF3C7',
    paddingVertical: 9,
    paddingHorizontal: 12,
    borderRadius: 10,
    marginTop: 12,
  },
  forecastBannerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  forecastBannerText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#92400E',
  },
  weatherErrorText: {
    fontSize: 11,
    color: Colors.warning,
    fontWeight: '500',
    marginTop: 8,
    textAlign: 'center',
  },
  /* ── Power Card ── */
  powerCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 16,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    elevation: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 6,
  },
  powerHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 12,
  },
  powerLabel: {
    fontSize: 13,
    color: Colors.textMedium,
    fontWeight: '600',
  },
  resetInspectPill: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 8,
  },
  resetInspectPillText: {
    fontSize: 10,
    color: Colors.primary,
    fontWeight: '700',
  },
  powerValueRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    marginTop: 3,
  },
  powerValue: {
    fontSize: 32,
    fontWeight: '800',
    color: Colors.primaryDark,
  },
  powerUnit: {
    fontSize: 15,
    fontWeight: '600',
    color: Colors.textMedium,
    marginLeft: 4,
  },
  powerWattsSub: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.textMuted,
    marginLeft: 6,
  },
  liveTag: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#E6F4EA',
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 12,
  },
  liveTagPaused: {
    backgroundColor: '#FEF3C7',
  },
  liveDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: Colors.success,
    marginRight: 5,
  },
  liveDotPaused: {
    backgroundColor: Colors.warning,
  },
  liveText: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.success,
  },
  liveTextPaused: {
    color: Colors.warning,
  },
  loadBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.primarySoft,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 12,
  },
  loadBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.primary,
  },
  timeframeTabsRow: {
    flexDirection: 'row',
    backgroundColor: '#F1F5F9',
    borderRadius: 12,
    padding: 3,
    marginBottom: 8,
  },
  timeframeTab: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
    borderRadius: 9,
  },
  timeframeTabActive: {
    backgroundColor: Colors.primary,
    elevation: 1,
  },
  tabLiveDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: Colors.success,
    marginRight: 4,
  },
  tabLiveDotActive: {
    backgroundColor: '#FFFFFF',
  },
  timeframeTabText: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.textMedium,
  },
  timeframeTabTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  graphWrapper: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  graphHintText: {
    fontSize: 11,
    color: Colors.textMuted,
    textAlign: 'center',
    marginTop: 4,
    marginBottom: 12,
  },
  /* Inspect Panel */
  inspectPanel: {
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    padding: 12,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  inspectPanelActive: {
    backgroundColor: '#F0F9FF',
    borderColor: '#BAE6FD',
  },
  inspectPanelHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  inspectPanelTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0F172A',
  },
  inspectSyncBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 8,
  },
  inspectSyncDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginRight: 4,
  },
  inspectSyncText: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  inspectGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  inspectCell: {
    width: '48%',
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    padding: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  inspectCellHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginBottom: 2,
  },
  inspectCellLabel: {
    fontSize: 10,
    fontWeight: '600',
    color: '#64748B',
  },
  inspectCellVal: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0F172A',
  },
  inspectCellSub: {
    fontSize: 9,
    color: '#94A3B8',
    marginTop: 1,
  },
  loadBarSection: {
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    padding: 10,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#F1F5F9',
  },
  loadBarHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  loadBarTitle: {
    fontSize: 11,
    fontWeight: '600',
    color: Colors.textMedium,
  },
  loadBarValue: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.primaryDark,
  },
  loadBarTrack: {
    height: 6,
    backgroundColor: '#E2E8F0',
    borderRadius: 3,
    overflow: 'hidden',
  },
  loadBarFill: {
    height: '100%',
    backgroundColor: Colors.primary,
    borderRadius: 3,
  },
  powerStatsStrip: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    marginBottom: 10,
  },
  powerStatCard: {
    flex: 1,
    alignItems: 'center',
  },
  powerStatLabel: {
    fontSize: 11,
    color: Colors.textMuted,
    fontWeight: '500',
    marginBottom: 2,
  },
  powerStatVal: {
    fontSize: 14,
    fontWeight: '800',
    color: Colors.primaryDark,
  },
  powerStatSub: {
    fontSize: 10,
    color: Colors.textMuted,
    marginTop: 2,
  },
  powerStatTrend: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    marginTop: 2,
  },
  powerStatTrendText: {
    fontSize: 10,
    fontWeight: '700',
    color: Colors.success,
  },
  powerStatDivider: {
    width: 1,
    height: 28,
    backgroundColor: '#E2E8F0',
  },
  analyticsLinkRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 2,
  },
  analyticsLinkText: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.primary,
  },
  /* ── Grid Cards ── */
  gridContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 12,
  },
  gridCard: {
    width: '48%',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  gridIconBox: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: Colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
  },
  gridLabel: {
    fontSize: 12,
    color: Colors.textMedium,
    fontWeight: '500',
  },
  gridValueRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    marginTop: 4,
  },
  gridValue: {
    fontSize: 18,
    fontWeight: '800',
    color: Colors.primaryDark,
  },
  gridUnit: {
    fontSize: 11,
    fontWeight: '600',
    color: Colors.textMedium,
    marginLeft: 4,
  },
  gridSub: {
    fontSize: 10,
    color: Colors.success,
    fontWeight: '600',
    marginTop: 2,
  },
  /* ── Location Modal Styles ── */
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalContent: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    padding: 20,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.15,
    shadowRadius: 16,
    elevation: 8,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: Colors.primaryDark,
  },
  modalSub: {
    fontSize: 12,
    color: Colors.textMedium,
    marginBottom: 16,
  },
  gpsButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.primary,
    paddingVertical: 12,
    borderRadius: 14,
    gap: 8,
  },
  gpsButtonText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 14,
  },
  modalDividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginVertical: 16,
    gap: 10,
  },
  modalDividerLine: {
    flex: 1,
    height: 1,
    backgroundColor: '#E2E8F0',
  },
  modalDividerText: {
    fontSize: 10,
    fontWeight: '700',
    color: Colors.textMuted,
    letterSpacing: 0.8,
  },
  cityInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 6,
    backgroundColor: '#F8FAFC',
  },
  cityInput: {
    flex: 1,
    fontSize: 14,
    color: Colors.primaryDark,
    paddingVertical: 6,
  },
  citySearchBtn: {
    backgroundColor: Colors.primary,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 10,
  },
  citySearchBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 13,
  },
  suggestionsLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.textMedium,
    marginTop: 14,
    marginBottom: 8,
  },
  suggestionChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  suggestionChip: {
    backgroundColor: Colors.primarySoft,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
  },
  suggestionChipText: {
    fontSize: 12,
    color: Colors.primary,
    fontWeight: '600',
  },

  /* ── ESP32-CAM Card ── */
  camCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 16,
    marginTop: 14,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    elevation: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 6,
  },
  camHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  camIconBox: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: '#E0F2FE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  camTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.primaryDark,
  },
  camSub: {
    fontSize: 11,
    color: Colors.textMuted,
    marginTop: 1,
  },
  camStatusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 10,
  },
  camStatusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginRight: 5,
  },
  camStatusText: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  camViewport: {
    height: 200,
    borderRadius: 14,
    backgroundColor: '#0F172A',
    overflow: 'hidden',
    position: 'relative',
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#1E293B',
  },
  camImage: {
    width: '100%',
    height: '100%',
  },
  camPlaceholder: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
  },
  camPlaceholderTitle: {
    color: '#E2E8F0',
    fontSize: 13,
    fontWeight: '700',
    marginTop: 8,
    textAlign: 'center',
  },
  camPlaceholderSub: {
    color: '#94A3B8',
    fontSize: 11,
    marginTop: 4,
    textAlign: 'center',
  },
  camOverlayBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 5,
    backgroundColor: 'rgba(15, 23, 42, 0.72)',
  },
  camOverlayText: {
    color: '#CBD5E1',
    fontSize: 10,
    fontWeight: '600',
  },
  detStrip: {
    marginTop: 10,
    padding: 10,
    borderRadius: 12,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  detStripTitle: {
    fontSize: 11,
    fontWeight: '700',
    color: '#475569',
    marginBottom: 6,
  },
  detChipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  detChip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
  },
  detChipDefect: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
  },
  detChipClean: {
    backgroundColor: '#F0FDF4',
    borderColor: '#BBF7D0',
  },
  detChipText: {
    fontSize: 12,
    fontWeight: '700',
  },
  detEmptyText: {
    fontSize: 11,
    color: '#94A3B8',
  },
  camIpRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 10,
    gap: 8,
  },
  camIpInput: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    fontSize: 12,
    color: Colors.primaryDark,
  },
  camIpSaveBtn: {
    backgroundColor: Colors.primary,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
  },
  camIpSaveText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  camControlsRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 12,
  },
  camCtrlBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: '#F1F5F9',
    paddingVertical: 9,
    borderRadius: 11,
  },
  camCtrlBtnActive: {
    backgroundColor: Colors.primary,
  },
  camCtrlBtnFlash: {
    backgroundColor: '#F59E0B',
  },
  camCtrlText: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.primaryDark,
  },
  camCtrlTextActive: {
    color: '#FFFFFF',
  },
});
