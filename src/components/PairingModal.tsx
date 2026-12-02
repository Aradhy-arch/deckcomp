import {
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  KeyRound,
  QrCode,
  ShieldCheck,
  X,
} from 'lucide-react-native';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { ApiClient, formatErrorMessage } from '../api/client';
import { Palette } from '../constants/theme';
import { getLocalDeviceUuid } from '../storage/deviceStorage';
import { DeviceConfig } from '../types';
import {
  connectWithQrPayload,
  ParsedPairingQr,
  readClipboardPairingQr,
} from '../utils/qrParser';

interface PairingModalProps {
  visible: boolean;
  onClose: () => void;
  onPairSuccess: (device: DeviceConfig) => void;
  initialIp?: string;
}

export const PairingModal: React.FC<PairingModalProps> = ({
  visible,
  onClose,
  onPairSuccess,
  initialIp = '',
}) => {
  const [step, setStep] = useState<'discover' | 'code'>('discover');
  const [ip, setIp] = useState(initialIp);
  const [port, setPort] = useState('8088');
  const [detectedQr, setDetectedQr] = useState<ParsedPairingQr | null>(null);
  const [showManual, setShowManual] = useState(false);
  const [initiating, setInitiating] = useState(false);
  const [code, setCode] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [deviceUuid, setDeviceUuid] = useState('phone');
  const [hostname, setHostname] = useState<string | null>(null);

  const checkClipboardForQr = useCallback(async () => {
    const parsed = await readClipboardPairingQr();
    if (parsed && parsed.isExplicitQr) {
      setDetectedQr(parsed);
      setIp(parsed.ip);
      setPort(parsed.port.toString());
    }
  }, []);

  useEffect(() => {
    if (!visible) return;
    setStep('discover');
    setCode('');
    setErrorMsg(null);
    setDetectedQr(null);
    getLocalDeviceUuid().then(setDeviceUuid);
    checkClipboardForQr();

    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        checkClipboardForQr();
      }
    });
    return () => sub.remove();
  }, [visible, checkClipboardForQr]);

  const connectQrPayload = async (payload: ParsedPairingQr) => {
    setIp(payload.ip);
    setPort(payload.port.toString());
    setInitiating(true);
    setErrorMsg(null);
    try {
      const outcome = await connectWithQrPayload(payload, deviceUuid, 'Linux Host');
      setHostname(outcome.hostname);
      if (outcome.status === 'paired') {
        onPairSuccess(outcome.device);
        onClose();
      } else {
        setStep('code');
      }
    } catch (err: unknown) {
      setErrorMsg(
        formatErrorMessage(
          err,
          'Could not reach host. Verify deckcomp.service is running (run "deckcomp status").'
        )
      );
    } finally {
      setInitiating(false);
    }
  };

  const handlePasteQr = async () => {
    setErrorMsg(null);
    const parsed = await readClipboardPairingQr();
    if (!parsed) {
      setErrorMsg(
        'No DeckComp QR link found in clipboard. Scan the QR from "deckcomp pair" with your Phone Camera and tap Copy.'
      );
      return;
    }
    setDetectedQr(parsed);
    await connectQrPayload(parsed);
  };

  const handleInitiatePairing = async (targetIp?: string) => {
    const activeIp = (targetIp || ip).trim();
    const activePort = parseInt(port, 10) || 8088;
    if (!activeIp) {
      setErrorMsg('Please paste a scanned QR link or enter the host IP address.');
      return;
    }

    setInitiating(true);
    setErrorMsg(null);
    try {
      const client = new ApiClient({ hostIp: activeIp, hostPort: activePort });
      const health = await client.healthCheck();
      setHostname(health.hostname);

      await client.initiatePairing(deviceUuid, 'DeckComp Phone');
      setStep('code');
    } catch (err: unknown) {
      setErrorMsg(
        formatErrorMessage(
          err,
          'Could not reach host. Verify deckcomp.service is running on the host (run "deckcomp status").'
        )
      );
    } finally {
      setInitiating(false);
    }
  };

  const handleVerifyCode = async () => {
    const trimmedCode = code.trim();
    if (trimmedCode.length < 4) {
      setErrorMsg('Please enter the 6-digit code from your desktop notification.');
      return;
    }

    setVerifying(true);
    setErrorMsg(null);
    try {
      const activePort = parseInt(port, 10) || 8088;
      const client = new ApiClient({ hostIp: ip.trim(), hostPort: activePort });
      const res = await client.verifyPairing(deviceUuid, trimmedCode, 'DeckComp Phone');

      const pairedDevice: DeviceConfig = {
        id: `dev_${ip.trim()}_${activePort}`,
        name: hostname || res.device_name || 'Linux Host',
        hostIp: ip.trim(),
        hostPort: activePort,
        isPaired: true,
        authToken: res.token,
        lastConnected: new Date().toISOString(),
      };

      onPairSuccess(pairedDevice);
      onClose();
    } catch (err: unknown) {
      setErrorMsg(formatErrorMessage(err, 'Pairing verification failed'));
    } finally {
      setVerifying(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <TouchableOpacity
          style={StyleSheet.absoluteFill}
          activeOpacity={1}
          onPress={onClose}
        />
        <View style={styles.card}>
          <View style={styles.headerRow}>
            <View style={styles.titleRow}>
              {step === 'discover' ? (
                <QrCode size={20} color={Palette.mauve} />
              ) : (
                <KeyRound size={20} color={Palette.mauve} />
              )}
              <Text style={styles.title}>
                {step === 'discover' ? 'Pair via QR Code' : 'Enter Pairing Code'}
              </Text>
            </View>
            <TouchableOpacity onPress={onClose} activeOpacity={0.7}>
              <X size={20} color={Palette.subtext0} />
            </TouchableOpacity>
          </View>

          {errorMsg && (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{errorMsg}</Text>
            </View>
          )}

          {step === 'discover' ? (
            <ScrollView showsVerticalScrollIndicator={false}>
              {/* Auto-Detected Clipboard QR Banner */}
              {detectedQr && (
                <TouchableOpacity
                  style={styles.detectedQrCard}
                  onPress={() => connectQrPayload(detectedQr)}
                  disabled={initiating}
                  activeOpacity={0.8}
                >
                  <View style={styles.detectedQrLeft}>
                    <View style={styles.detectedQrIcon}>
                      <QrCode size={20} color={Palette.green} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.detectedQrTitle}>
                        QR Ready: {detectedQr.hostname || detectedQr.ip}
                      </Text>
                      <Text style={styles.detectedQrSub}>
                        {detectedQr.ip}:{detectedQr.port}
                        {detectedQr.pin ? ' • 1-Tap Verified' : ''}
                      </Text>
                    </View>
                  </View>
                  <View style={styles.connectBadge}>
                    {initiating ? (
                      <ActivityIndicator size="small" color={Palette.crust} />
                    ) : (
                      <Text style={styles.connectBadgeText}>Connect</Text>
                    )}
                  </View>
                </TouchableOpacity>
              )}

              {/* QR Guide Card */}
              <View style={styles.qrGuideCard}>
                <View style={styles.qrGuideHeader}>
                  <QrCode size={18} color={Palette.mauve} />
                  <Text style={styles.qrGuideTitle}>Scan with Phone Camera / Google Lens</Text>
                </View>

                <Text style={styles.qrStepText}>
                  1. Run <Text style={styles.codeInline}>deckcomp pair</Text> in your Linux terminal.
                </Text>
                <Text style={styles.qrStepText}>
                  2. Scan the terminal QR with your Camera app and tap <Text style={styles.boldInline}>Copy</Text> (or open link & tap Copy).
                </Text>
                <Text style={styles.qrStepText}>
                  3. Tap below to pair instantly — zero typing needed!
                </Text>

                <TouchableOpacity
                  style={styles.primaryBtn}
                  onPress={handlePasteQr}
                  disabled={initiating}
                  activeOpacity={0.75}
                >
                  {initiating ? (
                    <ActivityIndicator size="small" color={Palette.crust} />
                  ) : (
                    <View style={styles.btnContent}>
                      <ClipboardCheck size={16} color={Palette.crust} />
                      <Text style={styles.primaryBtnText}>Paste Scanned QR & Connect</Text>
                    </View>
                  )}
                </TouchableOpacity>
              </View>

              {/* Collapsible Manual IP Fallback */}
              <TouchableOpacity
                style={styles.manualToggleRow}
                onPress={() => setShowManual((v) => !v)}
                activeOpacity={0.7}
              >
                <Text style={styles.sectionLabel}>MANUAL IP CONFIGURATION</Text>
                {showManual ? (
                  <ChevronUp size={15} color={Palette.overlay0} />
                ) : (
                  <ChevronDown size={15} color={Palette.overlay0} />
                )}
              </TouchableOpacity>

              {showManual && (
                <View style={styles.manualContainer}>
                  <Text style={styles.inputLabel}>Host IP Address</Text>
                  <TextInput
                    style={styles.textInput}
                    value={ip}
                    onChangeText={(val) => {
                      setIp(val);
                      setErrorMsg(null);
                    }}
                    placeholder="e.g. 192.168.31.30"
                    placeholderTextColor={Palette.overlay0}
                    autoCapitalize="none"
                  />

                  <Text style={styles.inputLabel}>Port</Text>
                  <TextInput
                    style={styles.textInput}
                    value={port}
                    onChangeText={(val) => {
                      setPort(val);
                      setErrorMsg(null);
                    }}
                    placeholder="8088"
                    placeholderTextColor={Palette.overlay0}
                    keyboardType="numeric"
                  />

                  <TouchableOpacity
                    style={styles.secondaryBtn}
                    onPress={() => handleInitiatePairing()}
                    disabled={initiating}
                    activeOpacity={0.7}
                  >
                    {initiating ? (
                      <ActivityIndicator size="small" color={Palette.mauve} />
                    ) : (
                      <View style={styles.btnContent}>
                        <ShieldCheck size={15} color={Palette.mauve} />
                        <Text style={styles.secondaryBtnText}>Pair Manually via IP</Text>
                      </View>
                    )}
                  </TouchableOpacity>
                </View>
              )}
            </ScrollView>
          ) : (
            <View>
              <View style={styles.pinBanner}>
                <ShieldCheck size={28} color={Palette.green} />
                <Text style={styles.pinBannerTitle}>Desktop Notification Dispatched</Text>
                <Text style={styles.pinBannerSub}>
                  A critical notification with a 6-digit code has appeared on your Linux screen.
                </Text>
              </View>

              <Text style={styles.pinPromptLabel}>Enter 6-Digit Pairing Code:</Text>
              <TextInput
                style={styles.pinInput}
                value={code}
                onChangeText={(val) => {
                  setCode(val.replace(/\D/g, '').slice(0, 6));
                  setErrorMsg(null);
                }}
                placeholder="000000"
                placeholderTextColor={Palette.surface2}
                keyboardType="number-pad"
                maxLength={6}
                autoFocus
              />

              <View style={styles.pinBtnRow}>
                <TouchableOpacity
                  style={styles.backBtn}
                  onPress={() => setStep('discover')}
                >
                  <Text style={styles.backBtnText}>Back</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.verifyBtn}
                  onPress={handleVerifyCode}
                  disabled={verifying || code.trim().length < 4}
                  activeOpacity={0.7}
                >
                  {verifying ? (
                    <ActivityIndicator size="small" color={Palette.crust} />
                  ) : (
                    <View style={styles.btnContent}>
                      <Check size={16} color={Palette.crust} />
                      <Text style={styles.verifyBtnText}>Confirm Code</Text>
                    </View>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(17, 17, 27, 0.85)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  card: {
    width: '100%',
    maxHeight: '85%',
    backgroundColor: Palette.surface0,
    borderRadius: 14,
    padding: 20,
    borderWidth: 1,
    borderColor: Palette.surface2,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
    color: Palette.mauve,
  },
  sectionLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: Palette.overlay0,
    letterSpacing: 0.8,
  },
  detectedQrCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: 'rgba(166, 227, 161, 0.1)',
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(166, 227, 161, 0.45)',
    marginBottom: 12,
  },
  detectedQrLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
    marginRight: 8,
  },
  detectedQrIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(166, 227, 161, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  detectedQrTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: Palette.green,
  },
  detectedQrSub: {
    fontSize: 11,
    color: Palette.subtext0,
    fontFamily: 'monospace',
    marginTop: 2,
  },
  connectBadge: {
    backgroundColor: Palette.green,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
  },
  connectBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    color: Palette.crust,
  },
  qrGuideCard: {
    backgroundColor: Palette.mantle,
    padding: 14,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Palette.surface1,
    marginBottom: 12,
  },
  qrGuideHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  qrGuideTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: Palette.text,
  },
  qrStepText: {
    fontSize: 12,
    color: Palette.subtext0,
    lineHeight: 18,
    marginBottom: 5,
  },
  codeInline: {
    fontFamily: 'monospace',
    color: Palette.mauve,
    fontWeight: '700',
  },
  boldInline: {
    fontWeight: '700',
    color: Palette.text,
  },
  manualToggleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 8,
  },
  manualContainer: {
    marginTop: 2,
    marginBottom: 6,
  },
  secondaryBtn: {
    backgroundColor: Palette.surface1,
    borderRadius: 8,
    paddingVertical: 11,
    alignItems: 'center',
    marginTop: 12,
    borderWidth: 1,
    borderColor: Palette.surface2,
  },
  secondaryBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: Palette.mauve,
  },
  inputLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: Palette.subtext0,
    marginBottom: 4,
    marginTop: 8,
  },
  textInput: {
    backgroundColor: Palette.mantle,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 13,
    color: Palette.text,
    borderWidth: 1,
    borderColor: Palette.surface1,
    marginBottom: 6,
  },
  primaryBtn: {
    backgroundColor: Palette.mauve,
    borderRadius: 8,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: 14,
    marginBottom: 8,
  },
  btnContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  primaryBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: Palette.crust,
  },
  errorBox: {
    backgroundColor: Palette.crust,
    padding: 8,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: Palette.red,
    marginBottom: 10,
  },
  errorText: {
    color: Palette.red,
    fontSize: 12,
  },
  pinBanner: {
    backgroundColor: Palette.mantle,
    padding: 16,
    borderRadius: 10,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: Palette.surface1,
    marginBottom: 16,
  },
  pinBannerTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: Palette.text,
    marginTop: 8,
  },
  pinBannerSub: {
    fontSize: 11,
    color: Palette.subtext0,
    textAlign: 'center',
    marginTop: 4,
  },
  pinPromptLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: Palette.subtext0,
    textAlign: 'center',
    marginBottom: 10,
  },
  pinInput: {
    backgroundColor: Palette.mantle,
    borderRadius: 10,
    paddingVertical: 12,
    fontSize: 26,
    fontWeight: '800',
    fontFamily: 'monospace',
    color: Palette.mauve,
    textAlign: 'center',
    letterSpacing: 10,
    borderWidth: 1,
    borderColor: Palette.mauve,
    marginBottom: 20,
  },
  pinBtnRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 10,
  },
  backBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: Palette.mantle,
    alignItems: 'center',
  },
  backBtnText: {
    color: Palette.subtext0,
    fontSize: 13,
    fontWeight: '600',
  },
  verifyBtn: {
    flex: 2,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: Palette.mauve,
    alignItems: 'center',
  },
  verifyBtnText: {
    color: Palette.crust,
    fontSize: 13,
    fontWeight: '700',
  },
});
