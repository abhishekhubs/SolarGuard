import React from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons, Feather, MaterialCommunityIcons } from '@expo/vector-icons';
import Svg, { Rect, Path, Circle, Defs, LinearGradient, Stop } from 'react-native-svg';
import { HeaderBar } from '../components/HeaderBar';
import { StatusBadge } from '../components/StatusBadge';
import { Colors } from '../theme/colors';
import { useApp } from '../context/AppContext';

export const LivePanelStatusScreen = ({ navigation }) => {
  const {
    systemOnline,
    sunTrackingActive,
    panelAngle,
    currentPower,
    panelVoltage,
    panelCurrent,
    isCoolingActive,
    isCleaningActive,
    pumpOn,
    togglePump,
    espConfig,
    temperature,
  } = useApp();

  const currentServoAngle = espConfig?.servoAngle !== undefined ? espConfig.servoAngle : panelAngle;
  const isOnline = espConfig?.connected;

  return (
    <SafeAreaView style={styles.container}>
      <HeaderBar title="Live Panel Status" navigation={navigation} />

      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {/* Connection Header */}
        <View style={styles.connectionCard}>
          <View style={styles.connectionLeft}>
            <View style={[styles.onlineDot, { backgroundColor: isOnline ? '#16A34A' : Colors.warning }]} />
            <Text style={styles.connectionText}>
              ESP32 Tracker <Text style={{ fontWeight: '700' }}>{isOnline ? `Online (${espConfig.ip})` : 'Connecting (Port 5005)...'}</Text>
            </Text>
          </View>
          <Feather name="wifi" size={18} color={isOnline ? '#16A34A' : Colors.warning} />
        </View>

        {/* Solar Panel Live View Hero Card */}
        <View style={styles.heroCard}>
          <Svg width="100%" height={220} viewBox="0 0 320 220">
            <Defs>
              <LinearGradient id="skyGrad" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0%" stopColor="#1E3A8A" />
                <Stop offset="100%" stopColor="#3B82F6" />
              </LinearGradient>
              <LinearGradient id="solarGlass" x1="0" y1="0" x2="1" y2="1">
                <Stop offset="0%" stopColor="#1E293B" />
                <Stop offset="100%" stopColor="#0F172A" />
              </LinearGradient>
            </Defs>

            {/* Sky Background */}
            <Rect x="0" y="0" width="320" height="220" rx="16" fill="url(#skyGrad)" />

            {/* Sun Rays */}
            <Circle cx="260" cy="50" r="30" fill="#FBBF24" opacity="0.9" />
            <Circle cx="260" cy="50" r="50" fill="#FDE047" opacity="0.3" />

            {/* Solar Tracker Mechanical Support Frame */}
            <Path d="M 150 140 L 170 210 L 180 210 L 160 140 Z" fill="#64748B" />
            <Path d="M 120 190 L 200 190 L 195 200 L 125 200 Z" fill="#475569" />

            {/* Angled Solar Array Surface (synced to currentServoAngle) */}
            <Path d="M 40 130 L 270 70 L 285 140 L 55 200 Z" fill="url(#solarGlass)" stroke="#60A5FA" strokeWidth="2" />

            {/* Array Grid Lines */}
            <Path d="M 155 100 L 170 170" stroke="#3B82F6" strokeWidth="1.5" />
            <Path d="M 95 115 L 110 185" stroke="#3B82F6" strokeWidth="1.5" />
            <Path d="M 215 85 L 230 155" stroke="#3B82F6" strokeWidth="1.5" />
            <Path d="M 50 148 L 278 88" stroke="#3B82F6" strokeWidth="1.5" />
            <Path d="M 46 175 L 282 115" stroke="#3B82F6" strokeWidth="1.5" />
          </Svg>

          {/* Sun Tracking Badge Overlay */}
          <View style={styles.overlayBadge}>
            <Ionicons name="sunny-outline" size={16} color="#FFF" />
            <Text style={styles.overlayBadgeText}>Servo Motor Angle: {currentServoAngle}°</Text>
            <StatusBadge type={isOnline ? 'Active' : 'Idle'} label={isOnline ? 'Live Synced' : 'Standby'} style={{ marginLeft: 6 }} />
          </View>
        </View>

        {/* Telemetry Metric Cards List */}
        <View style={styles.metricsList}>
          {/* Panel Angle (Servo Motor Angle) */}
          <View style={styles.metricRow}>
            <View style={styles.metricLeft}>
              <View style={[styles.iconBox, { backgroundColor: '#E0F2FE' }]}>
                <MaterialCommunityIcons name="angle-acute" size={20} color={Colors.info} />
              </View>
              <View>
                <Text style={styles.metricLabel}>Panel Angle</Text>
                <Text style={styles.metricSub}>Servo Motor (Pin 18 PWM)</Text>
              </View>
            </View>
            <Text style={styles.metricValue}>{currentServoAngle}°</Text>
          </View>

          {/* Left LDR (Pin 34 ADC) */}
          <View style={styles.metricRow}>
            <View style={styles.metricLeft}>
              <View style={[styles.iconBox, { backgroundColor: '#FEF3C7' }]}>
                <Ionicons name="sunny" size={20} color="#D97706" />
              </View>
              <View>
                <Text style={styles.metricLabel}>Left LDR Light Sensor</Text>
                <Text style={styles.metricSub}>Pin 34 (ADC Reading)</Text>
              </View>
            </View>
            <Text style={[styles.metricValue, { color: '#D97706' }]}>{espConfig?.leftLdr ?? 0}</Text>
          </View>

          {/* Right LDR (Pin 35 ADC) */}
          <View style={styles.metricRow}>
            <View style={styles.metricLeft}>
              <View style={[styles.iconBox, { backgroundColor: '#FEF3C7' }]}>
                <Ionicons name="sunny" size={20} color="#D97706" />
              </View>
              <View>
                <Text style={styles.metricLabel}>Right LDR Light Sensor</Text>
                <Text style={styles.metricSub}>Pin 35 (ADC Reading)</Text>
              </View>
            </View>
            <Text style={[styles.metricValue, { color: '#D97706' }]}>{espConfig?.rightLdr ?? 0}</Text>
          </View>

          {/* Voltage Sensor (Pin 33 ADC) */}
          <View style={styles.metricRow}>
            <View style={styles.metricLeft}>
              <View style={[styles.iconBox, { backgroundColor: '#E0F2FE' }]}>
                <Ionicons name="flash-outline" size={20} color="#0284C7" />
              </View>
              <View>
                <Text style={styles.metricLabel}>Voltage Sensor (Pin 33)</Text>
                <Text style={styles.metricSub}>GPIO 33 ADC • 12V Solar Panel Voltage</Text>
              </View>
            </View>
            <Text style={[styles.metricValue, { color: '#0284C7' }]}>
              {espConfig?.panelVoltage !== undefined && espConfig?.panelVoltage !== null ? espConfig.panelVoltage : (panelVoltage || 12.4)} V
            </Text>
          </View>

          {/* 12V / 12W PV Output */}
          <View style={styles.metricRow}>
            <View style={styles.metricLeft}>
              <View style={[styles.iconBox, { backgroundColor: '#DCFCE7' }]}>
                <Ionicons name="flash" size={20} color="#16A34A" />
              </View>
              <View>
                <Text style={styles.metricLabel}>12V/12W PV Output</Text>
                <Text style={styles.metricSub}>{espConfig?.panelVoltage || panelVoltage || 12.4}V • {espConfig?.panelCurrent || panelCurrent || 0.84}A</Text>
              </View>
            </View>
            <Text style={[styles.metricValue, { color: '#16A34A' }]}>{espConfig?.powerWatts || currentPower || 10.4} W</Text>
          </View>

          {/* Cleaning Status */}
          <TouchableOpacity
            style={styles.metricRow}
            onPress={() => navigation.navigate('Cleaning')}
            activeOpacity={0.7}
          >
            <View style={styles.metricLeft}>
              <View style={[styles.iconBox, { backgroundColor: '#F1F5F9' }]}>
                <Ionicons name="sparkles-outline" size={20} color={Colors.warning} />
              </View>
              <View>
                <Text style={styles.metricLabel}>Cleaning Status</Text>
                <Text style={styles.metricSub}>Robotic Wiper Servo (Pin 32 PWM • ±90°)</Text>
              </View>
            </View>
            <StatusBadge
              type={isCleaningActive ? 'Active' : 'Idle'}
              label={isCleaningActive ? 'On' : 'Off'}
            />
          </TouchableOpacity>

          {/* Cooling Status */}
          <TouchableOpacity
            style={styles.metricRow}
            onPress={() => navigation.navigate('Cooling')}
            activeOpacity={0.7}
          >
            <View style={styles.metricLeft}>
              <View style={[styles.iconBox, { backgroundColor: '#E6F4EA' }]}>
                <Ionicons name="thermometer-outline" size={20} color={Colors.success} />
              </View>
              <Text style={styles.metricLabel}>Cooling Status</Text>
            </View>
            <StatusBadge
              type={isCoolingActive ? 'Active' : 'Idle'}
              label={isCoolingActive ? 'On' : 'Off'}
            />
          </TouchableOpacity>

          {/* Water Pump Relay (Pin 26) - Interactive Toggle */}
          <TouchableOpacity
            style={[styles.metricRow, pumpOn && styles.metricRowActive]}
            onPress={togglePump}
            activeOpacity={0.75}
          >
            <View style={styles.metricLeft}>
              <View style={[styles.iconBox, { backgroundColor: pumpOn ? '#DCFCE7' : '#F1F5F9' }]}>
                <Ionicons name="water" size={20} color={pumpOn ? '#16A34A' : Colors.textMuted} />
              </View>
              <View>
                <Text style={styles.metricLabel}>Water Pump</Text>
                <Text style={styles.metricSub}>{pumpOn ? 'Tap to turn off' : 'Tap to turn on'}</Text>
              </View>
            </View>
            <View style={[styles.pumpBadge, { backgroundColor: pumpOn ? '#16A34A' : '#94A3B8' }]}>
              <Text style={styles.pumpBadgeText}>{pumpOn ? 'ON' : 'OFF'}</Text>
            </View>
          </TouchableOpacity>

          {/* DS18B20 Temperature Sensor */}
          <View style={styles.metricRow}>
            <View style={styles.metricLeft}>
              <View style={[styles.iconBox, { backgroundColor: '#FEE2E2' }]}>
                <Ionicons name="hardware-chip-outline" size={20} color="#DC2626" />
              </View>
              <View>
                <Text style={styles.metricLabel}>DS18B20 Temp</Text>
                <Text style={styles.metricSub}>Pin 4 OneWire Bus</Text>
              </View>
            </View>
            <Text style={[styles.metricValue, { color: espConfig?.tempValid ? '#0F172A' : '#94A3B8' }]}>
              {espConfig?.tempValid && espConfig?.hardwareTemp ? `${espConfig.hardwareTemp}°C` : 'Sensor Offline'}
            </Text>
          </View>
        </View>
      </ScrollView>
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
  connectionCard: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    padding: 14,
    borderRadius: 14,
    marginVertical: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  connectionLeft: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  onlineDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginRight: 8,
  },
  connectionText: {
    fontSize: 13,
    color: Colors.textDark,
  },
  heroCard: {
    position: 'relative',
    borderRadius: 20,
    overflow: 'hidden',
    marginBottom: 16,
    elevation: 4,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.1,
    shadowRadius: 6,
  },
  overlayBadge: {
    position: 'absolute',
    bottom: 12,
    left: 12,
    right: 12,
    backgroundColor: 'rgba(15, 23, 42, 0.85)',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  overlayBadgeText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
    flex: 1,
    marginLeft: 8,
  },
  metricsList: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 6,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  metricRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  metricRowActive: {
    backgroundColor: 'rgba(34, 197, 94, 0.05)',
  },
  metricLeft: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  iconBox: {
    width: 36,
    height: 36,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  metricLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.primaryDark,
  },
  metricSub: {
    fontSize: 11,
    color: Colors.textMuted,
    marginTop: 1,
  },
  metricValue: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.primaryDark,
  },
  pumpBadge: {
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 8,
  },
  pumpBadgeText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
});
