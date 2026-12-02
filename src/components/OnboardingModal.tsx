import {
  AlertTriangle,
  Bell,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ClipboardCheck,
  ClipboardCopy,
  FolderUp,
  KeyRound,
  QrCode,
  Radio,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Terminal,
  Zap,
} from 'lucide-react-native';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  BackHandler,
  Image,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ApiClient, formatErrorMessage } from '../api/client';
import { Palette } from '../constants/theme';
import {
  getLocalDeviceUuid,
  getUserDistro,
  setOnboardingCompleted,
  setUserDistro,
} from '../storage/deviceStorage';
import { DeviceConfig } from '../types';
import {
  connectWithQrPayload,
  ParsedPairingQr,
  readClipboardPairingQr,
} from '../utils/qrParser';
import { ConfirmModal } from './ConfirmModal';

const DISTRO_PRESETS = [
  'Arch Linux',
  'Fedora',
  'Ubuntu',
  'Debian',
  'NixOS',
  'Void Linux',
  'openSUSE',
  'Gentoo',
];

interface OnboardingModalProps {
  visible: boolean;
  onComplete: (pairedDevice?: DeviceConfig) => void;
}

export const OnboardingModal: React.FC<OnboardingModalProps> = ({ visible, onComplete }) => {
  const insets = useSafeAreaInsets();
  const [currentStep, setCurrentStep] = useState<
    'welcome' | 'distro' | 'pair' | 'code' | 'done'
  >('welcome');
  const [distro, setDistro] = useState('Arch Linux');
  const [customDistroInput, setCustomDistroInput] = useState('');
  const [showEasterEgg, setShowEasterEgg] = useState(false);
  const [repentStep, setRepentStep] = useState<'roast' | 'pledge'>('roast');
  const [pledgeText, setPledgeText] = useState('');
  const [pledgeError, setPledgeError] = useState<string | null>(null);
  const [showExitConfirm, setShowExitConfirm] = useState(false);

  const [ip, setIp] = useState('');
  const [port, setPort] = useState('8088');
  const [detectedQr, setDetectedQr] = useState<ParsedPairingQr | null>(null);
  const [showManual, setShowManual] = useState(false);
  const [initiating, setInitiating] = useState(false);
  const [pinCode, setPinCode] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [deviceUuid, setDeviceUuid] = useState('phone');
  const [pairedDevice, setPairedDevice] = useState<DeviceConfig | null>(null);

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
    setCurrentStep('welcome');
    setPinCode('');
    setErrorMsg(null);
    setDetectedQr(null);
    setShowEasterEgg(false);
    getUserDistro().then((saved) => {
      if (saved) setDistro(saved);
    });
    getLocalDeviceUuid().then(setDeviceUuid);
  }, [visible]);

  useEffect(() => {
    if (!visible || currentStep !== 'pair') return;
    checkClipboardForQr();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        checkClipboardForQr();
      }
    });
    return () => sub.remove();
  }, [visible, currentStep, checkClipboardForQr]);

  const handleOpenEasterEgg = () => {
    setRepentStep('roast');
    setPledgeText('');
    setPledgeError(null);
    setShowExitConfirm(false);
    setShowEasterEgg(true);
  };

  const handleDismissEasterEgg = () => {
    if (repentStep === 'pledge') {
      setShowExitConfirm(true);
    } else {
      setCustomDistroInput('');
      setShowEasterEgg(false);
      setRepentStep('roast');
    }
  };

  const handleVerifyPledge = () => {
    const normalized = pledgeText.trim().replace(/[’‘`]/g, "'");
    const target = "I'll Install Linux 🐧";
    const targetAlt = "I'll Install Linux";

    if (
      normalized.toLowerCase() === target.toLowerCase() ||
      normalized.toLowerCase() === targetAlt.toLowerCase()
    ) {
      setCustomDistroInput('');
      setDistro('Arch Linux');
      setShowEasterEgg(false);
      setRepentStep('roast');
      setPledgeText('');
      setPledgeError(null);
    } else {
      setPledgeError('Incorrect pledge! Type: "I\'ll Install Linux 🐧"');
    }
  };

  const handleDistroInputChange = (val: string) => {
    setCustomDistroInput(val);
    if (/windows/i.test(val)) {
      handleOpenEasterEgg();
    } else if (val.trim()) {
      setDistro(val.trim());
    }
  };

  const handleSelectChip = (d: string) => {
    if (/windows/i.test(d)) {
      handleOpenEasterEgg();
      return;
    }
    setDistro(d);
    setCustomDistroInput(d);
  };

  const handleProceedToPairing = async () => {
    const chosen = (customDistroInput.trim() || distro || 'Linux').trim();
    if (/windows/i.test(chosen)) {
      handleOpenEasterEgg();
      return;
    }
    await setUserDistro(chosen);
    setDistro(chosen);
    setCurrentStep('pair');
  };

  const handleStartPairing = () => {
    setCurrentStep('distro');
  };

  const connectQrPayload = async (payload: ParsedPairingQr) => {
    setIp(payload.ip);
    setPort(payload.port.toString());
    setInitiating(true);
    setErrorMsg(null);
    try {
      const outcome = await connectWithQrPayload(
        payload,
        deviceUuid,
        `${distro || 'Linux'} Host`
      );
      if (outcome.status === 'paired') {
        setPairedDevice(outcome.device);
        setCurrentStep('done');
      } else {
        setCurrentStep('code');
      }
    } catch (err: unknown) {
      setErrorMsg(
        formatErrorMessage(
          err,
          'Could not contact host. Check that deckcomp.service is running (run "deckcomp status").'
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
        'No DeckComp QR link found in clipboard. Run "deckcomp pair" on your PC, scan with Camera, and tap Copy.'
      );
      return;
    }
    setDetectedQr(parsed);
    await connectQrPayload(parsed);
  };

  const requestPairingCode = async (targetIp?: string) => {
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
      await client.healthCheck();
      await client.initiatePairing(deviceUuid, 'DeckComp Phone');
      setCurrentStep('code');
    } catch (err: unknown) {
      setErrorMsg(
        formatErrorMessage(
          err,
          'Could not contact host. Check that deckcomp.service is running (run "deckcomp status").'
        )
      );
    } finally {
      setInitiating(false);
    }
  };

  const verifyPinCode = async () => {
    const trimmed = pinCode.trim();
    if (trimmed.length < 4) {
      setErrorMsg('Please enter the 6-digit code shown on your computer screen.');
      return;
    }

    setVerifying(true);
    setErrorMsg(null);
    try {
      const activePort = parseInt(port, 10) || 8088;
      const client = new ApiClient({ hostIp: ip.trim(), hostPort: activePort });
      const res = await client.verifyPairing(deviceUuid, trimmed, 'DeckComp Phone');

      const dev: DeviceConfig = {
        id: `dev_${ip.trim()}_${activePort}`,
        name: res.device_name || `${distro || 'Linux'} Host`,
        hostIp: ip.trim(),
        hostPort: activePort,
        isPaired: true,
        authToken: res.token,
        lastConnected: new Date().toISOString(),
      };

      setPairedDevice(dev);
      setCurrentStep('done');
    } catch (err: unknown) {
      setErrorMsg(formatErrorMessage(err, 'Invalid pairing code.'));
    } finally {
      setVerifying(false);
    }
  };

  const handleFinish = async () => {
    await setOnboardingCompleted(true);
    onComplete(pairedDevice || undefined);
  };

  return (
    <Modal visible={visible} animationType="slide" transparent={false} statusBarTranslucent={true}>
      <View style={styles.container}>
        {/* Step 1: Welcome & Overview */}
        {currentStep === 'welcome' && (
          <ScrollView
            contentContainerStyle={[
              styles.scrollContent,
              {
                paddingTop: Math.max(insets.top + 16, 44),
                paddingBottom: Math.max(insets.bottom + 24, 32),
              },
            ]}
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.heroSection}>
              <Image
                source={require('../../assets/icon.png')}
                style={styles.heroLogo}
                resizeMode="cover"
              />
              <Text style={styles.brandTitle}>DeckComp</Text>
              <Text style={styles.brandSub}>
                Zero-bloat Linux companion ecosystem on Wayland.
              </Text>
            </View>

            <View style={styles.featureList}>
              <View style={styles.featureItem}>
                <View style={[styles.featureIcon, { backgroundColor: Palette.surface1 }]}>
                  <Radio size={18} color={Palette.mauve} />
                </View>
                <View style={styles.featureText}>
                  <Text style={styles.featureTitle}>Instant Wi-Fi Pairing</Text>
                  <Text style={styles.featureDesc}>
                    Like KDE Connect, pair automatically with a simple 6-digit desktop code.
                  </Text>
                </View>
              </View>

              <View style={styles.featureItem}>
                <View style={[styles.featureIcon, { backgroundColor: Palette.surface1 }]}>
                  <ClipboardCopy size={18} color={Palette.blue} />
                </View>
                <View style={styles.featureText}>
                  <Text style={styles.featureTitle}>Two-Way Clipboard</Text>
                  <Text style={styles.featureDesc}>
                    Sync text between phone and desktop effortlessly with status bar actions.
                  </Text>
                </View>
              </View>

              <View style={styles.featureItem}>
                <View style={[styles.featureIcon, { backgroundColor: Palette.surface1 }]}>
                  <FolderUp size={18} color={Palette.teal} />
                </View>
                <View style={styles.featureText}>
                  <Text style={styles.featureTitle}>Bidirectional File Drops</Text>
                  <Text style={styles.featureDesc}>
                    Send photos to ~/Downloads, or run 'deck-send &lt;file&gt;' on your PC to receive them here.
                  </Text>
                </View>
              </View>

              <View style={styles.featureItem}>
                <View style={[styles.featureIcon, { backgroundColor: Palette.surface1 }]}>
                  <Terminal size={18} color={Palette.mauve} />
                </View>
                <View style={styles.featureText}>
                  <Text style={styles.featureTitle}>Terminal &amp; Launchers</Text>
                  <Text style={styles.featureDesc}>
                    Run remote commands, system tools, and visualizers like lavat.
                  </Text>
                </View>
              </View>
            </View>

            <TouchableOpacity
              style={styles.actionBtn}
              onPress={handleStartPairing}
              activeOpacity={0.7}
            >
              <Text style={styles.actionBtnText}>Connect My Workstation</Text>
              <ChevronRight size={18} color={Palette.crust} />
            </TouchableOpacity>

            <TouchableOpacity style={styles.skipBtn} onPress={handleFinish}>
              <Text style={styles.skipBtnText}>Skip and configure manually later</Text>
            </TouchableOpacity>
          </ScrollView>
        )}

        {/* Step 1.5: Linux Distribution Selection */}
        {currentStep === 'distro' && (
          <ScrollView
            contentContainerStyle={[
              styles.scrollContent,
              {
                paddingTop: Math.max(insets.top + 16, 44),
                paddingBottom: Math.max(insets.bottom + 24, 32),
              },
            ]}
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.stepHeader}>
              <Text style={styles.stepTitle}>Select Your Distribution</Text>
              <Text style={styles.stepDesc}>
                Choose your Linux distribution to configure desktop integrations.
              </Text>
            </View>

            <View style={styles.distroGrid}>
              {DISTRO_PRESETS.map((name) => {
                const isSelected =
                  (distro.toLowerCase() === name.toLowerCase() &&
                    !customDistroInput) ||
                  customDistroInput.toLowerCase() === name.toLowerCase();
                return (
                  <TouchableOpacity
                    key={name}
                    style={[styles.distroTile, isSelected && styles.distroTileActive]}
                    onPress={() => handleSelectChip(name)}
                    activeOpacity={0.7}
                  >
                    <Text
                      style={[
                        styles.distroTileName,
                        isSelected && styles.distroTileNameActive,
                      ]}
                      numberOfLines={1}
                    >
                      {name}
                    </Text>
                    {isSelected && (
                      <Check size={16} color={Palette.mauve} />
                    )}
                  </TouchableOpacity>
                );
              })}
            </View>

            <TextInput
              style={styles.manualInput}
              value={customDistroInput}
              onChangeText={handleDistroInputChange}
              placeholder="Other distribution (e.g. Alpine, Void)"
              placeholderTextColor={Palette.overlay0}
              autoCapitalize="words"
              autoCorrect={false}
            />

            <TouchableOpacity
              style={styles.actionBtn}
              onPress={handleProceedToPairing}
              activeOpacity={0.7}
            >
              <Text style={styles.actionBtnText}>Continue</Text>
              <ChevronRight size={18} color={Palette.crust} />
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.skipBtn}
              onPress={() => setCurrentStep('welcome')}
              activeOpacity={0.7}
            >
              <Text style={styles.skipBtnText}>Back</Text>
            </TouchableOpacity>
          </ScrollView>
        )}

        {/* Step 2: QR Code Pairing */}
        {currentStep === 'pair' && (
          <ScrollView
            contentContainerStyle={[
              styles.scrollContent,
              {
                paddingTop: Math.max(insets.top + 16, 44),
                paddingBottom: Math.max(insets.bottom + 24, 32),
              },
            ]}
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.stepHeader}>
              <Text style={styles.stepTitle}>Pair Your {distro || 'Linux'} Host</Text>
              <Text style={styles.stepDesc}>
                Scan the QR code from your computer with your phone camera (on the same Wi-Fi).
              </Text>
            </View>

            {errorMsg && (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>{errorMsg}</Text>
              </View>
            )}

            {detectedQr && (
              <TouchableOpacity
                style={styles.detectedQrCard}
                onPress={() => connectQrPayload(detectedQr)}
                disabled={initiating}
                activeOpacity={0.8}
              >
                <View style={styles.hostCardLeft}>
                  <QrCode size={22} color={Palette.green} />
                  <View>
                    <Text style={styles.detectedQrTitle}>
                      QR Ready: {detectedQr.hostname || detectedQr.ip}
                    </Text>
                    <Text style={styles.hostIp}>
                      {detectedQr.ip}:{detectedQr.port}
                      {detectedQr.pin ? ' • 1-Tap Verified' : ''}
                    </Text>
                  </View>
                </View>
                <View style={styles.connectTag}>
                  {initiating ? (
                    <ActivityIndicator size="small" color={Palette.crust} />
                  ) : (
                    <Text style={styles.pairTagText}>Connect</Text>
                  )}
                </View>
              </TouchableOpacity>
            )}

            <View style={styles.qrGuideCard}>
              <View style={styles.qrGuideHeader}>
                <QrCode size={18} color={Palette.mauve} />
                <Text style={styles.qrGuideTitle}>QR Code Setup</Text>
              </View>
              <Text style={styles.qrStepText}>
                1. Run <Text style={styles.codeInline}>deckcomp pair</Text> in your {distro || 'Linux'} terminal.
              </Text>
              <Text style={styles.qrStepText}>
                2. Scan the QR code using Phone Camera / Google Lens and tap <Text style={styles.boldInline}>Copy</Text>.
              </Text>
              <Text style={styles.qrStepText}>
                3. Switch back here or tap the button below to pair instantly!
              </Text>
            </View>

            <TouchableOpacity
              style={styles.actionBtn}
              onPress={handlePasteQr}
              disabled={initiating}
              activeOpacity={0.75}
            >
              {initiating ? (
                <ActivityIndicator size="small" color={Palette.crust} />
              ) : (
                <>
                  <ClipboardCheck size={18} color={Palette.crust} />
                  <Text style={styles.actionBtnText}>Paste Scanned QR & Connect</Text>
                </>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.manualToggleRow}
              onPress={() => setShowManual((v) => !v)}
              activeOpacity={0.7}
            >
              <Text style={styles.scanLabel}>OR ENTER HOST IP MANUALLY</Text>
              {showManual ? (
                <ChevronUp size={15} color={Palette.overlay0} />
              ) : (
                <ChevronDown size={15} color={Palette.overlay0} />
              )}
            </TouchableOpacity>

            {showManual && (
              <View style={{ marginBottom: 8 }}>
                <TextInput
                  style={styles.manualInput}
                  value={ip}
                  onChangeText={(val) => {
                    setIp(val);
                    setErrorMsg(null);
                  }}
                  placeholder="e.g. 192.168.31.30"
                  placeholderTextColor={Palette.overlay0}
                  autoCapitalize="none"
                />

                <TouchableOpacity
                  style={styles.secondaryActionBtn}
                  onPress={() => requestPairingCode()}
                  disabled={initiating}
                  activeOpacity={0.7}
                >
                  {initiating ? (
                    <ActivityIndicator size="small" color={Palette.mauve} />
                  ) : (
                    <Text style={styles.secondaryActionBtnText}>Request Pairing Code</Text>
                  )}
                </TouchableOpacity>
              </View>
            )}

            <TouchableOpacity style={styles.skipBtn} onPress={handleFinish}>
              <Text style={styles.skipBtnText}>Skip for now</Text>
            </TouchableOpacity>
          </ScrollView>
        )}

        {/* Step 3: Enter 6-digit Code */}
        {currentStep === 'code' && (
          <View
            style={[
              styles.codeContainer,
              {
                paddingTop: Math.max(insets.top + 16, 44),
                paddingBottom: Math.max(insets.bottom + 24, 32),
              },
            ]}
          >
            <View style={styles.pinIconCircle}>
              <KeyRound size={36} color={Palette.mauve} />
            </View>

            <Text style={styles.stepTitle}>Enter Pairing Code</Text>
            <Text style={styles.codeInstructions}>
              A critical notification has appeared on your {distro || 'Linux'} screen. Enter the 6-digit code shown there:
            </Text>

            {errorMsg && (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>{errorMsg}</Text>
              </View>
            )}

            <TextInput
              style={styles.pinInput}
              value={pinCode}
              onChangeText={(val) => {
                setPinCode(val.replace(/\D/g, '').slice(0, 6));
                setErrorMsg(null);
              }}
              placeholder="000000"
              placeholderTextColor={Palette.surface2}
              keyboardType="number-pad"
              maxLength={6}
              autoFocus
            />

            <TouchableOpacity
              style={styles.actionBtn}
              onPress={verifyPinCode}
              disabled={verifying || pinCode.trim().length < 4}
              activeOpacity={0.7}
            >
              {verifying ? (
                <ActivityIndicator size="small" color={Palette.crust} />
              ) : (
                <Text style={styles.actionBtnText}>Confirm & Link Workstation</Text>
              )}
            </TouchableOpacity>

            <TouchableOpacity style={styles.skipBtn} onPress={() => setCurrentStep('pair')}>
              <Text style={styles.skipBtnText}>Back to host selection</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Step 4: Finished & All Set */}
        {currentStep === 'done' && (
          <View
            style={[
              styles.codeContainer,
              {
                paddingTop: Math.max(insets.top + 16, 44),
                paddingBottom: Math.max(insets.bottom + 24, 32),
              },
            ]}
          >
            <View style={[styles.pinIconCircle, { backgroundColor: Palette.surface1 }]}>
              <ShieldCheck size={40} color={Palette.green} />
            </View>

            <Text style={styles.stepTitle}>Workstation Linked!</Text>
            <Text style={styles.codeInstructions}>
              Successfully paired with {pairedDevice?.name || `${distro || 'Linux'} computer`}.
            </Text>

            <View style={styles.notifHintCard}>
              <Bell size={20} color={Palette.mauve} />
              <View style={styles.notifHintText}>
                <Text style={styles.notifHintTitle}>Continuous Silent Notification</Text>
                <Text style={styles.notifHintDesc}>
                  DeckComp maintains a silent background notification with quick 'Pull Clip' and 'Push Clip' buttons.
                </Text>
              </View>
            </View>

            <TouchableOpacity
              style={styles.actionBtn}
              onPress={handleFinish}
              activeOpacity={0.7}
            >
              <Text style={styles.actionBtnText}>Launch DeckComp</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Easter Egg Modal when Windows is typed anywhere */}
        <Modal
          visible={showEasterEgg}
          transparent={true}
          animationType="fade"
          onRequestClose={handleDismissEasterEgg}
        >
          <View style={styles.easterEggBackdrop}>
            <TouchableOpacity
              style={StyleSheet.absoluteFill}
              activeOpacity={1}
              onPress={handleDismissEasterEgg}
            />
            <View style={styles.easterEggCard}>
              {repentStep === 'roast' ? (
                <>
                  <View style={styles.hazardIconOuter}>
                    <View style={styles.hazardIconInner}>
                      <AlertTriangle size={38} color={Palette.peach} />
                    </View>
                  </View>

                  <Text style={styles.easterEggTitle}>DeckComp - Setup Aborted</Text>

                  <View style={styles.roastBadge}>
                    <Text style={styles.roastBadgeText}>🚫 MICROSLOP &amp; WINDOWS DETECTED 🚫</Text>
                  </View>

                  <Text style={styles.easterEggBody}>
                    <Text style={styles.boldKindly}>Kindly</Text> uninstall this app an go on with your miserable life,as we don't want to touch your dirty system and uninstall it Ourselves...
                  </Text>

                  <Text style={styles.easterEggRoastSub}>
                    DeckComp is handcrafted exclusively for clean, zero-bloat Linux workstations on Wayland. We refuse to connect to proprietary telemetry, forced restarts, and Edge spyware.
                  </Text>

                  <View style={styles.easterEggBtnCol}>
                    <TouchableOpacity
                      style={styles.repentBtn}
                      onPress={() => {
                        setRepentStep('pledge');
                        setPledgeText('');
                        setPledgeError(null);
                      }}
                      activeOpacity={0.8}
                    >
                      <Text style={styles.repentBtnText}>I Repent (I'll Install Linux 🐧)</Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={styles.dismissEasterBtn}
                      onPress={() => {
                        setCustomDistroInput('');
                        setShowEasterEgg(false);
                      }}
                      activeOpacity={0.7}
                    >
                      <Text style={styles.dismissEasterText}>Clear &amp; Try Again</Text>
                    </TouchableOpacity>
                  </View>
                </>
              ) : (
                <>
                  <View style={styles.hazardIconOuter}>
                    <View style={styles.hazardIconInner}>
                      <Sparkles size={34} color={Palette.mauve} />
                    </View>
                  </View>

                  <Text style={styles.easterEggTitle}>Solemn Linux Pledge</Text>

                  <View style={[styles.roastBadge, styles.pledgeBadge]}>
                    <Text style={styles.pledgeBadgeText}>🐧 PLEDGE REQUIRED FOR PARDON 🐧</Text>
                  </View>

                  <Text style={styles.easterEggBody}>
                    Prove your repentance by typing the sacred oath word-for-word:
                  </Text>

                  <View style={styles.targetPledgeBox}>
                    <Text style={styles.targetPledgeText}>"I'll Install Linux 🐧"</Text>
                  </View>

                  <View style={styles.pledgeInputRow}>
                    <TextInput
                      style={styles.pledgeInput}
                      value={pledgeText}
                      onChangeText={(val) => {
                        setPledgeText(val);
                        setPledgeError(null);
                      }}
                      placeholder="Type the oath here..."
                      placeholderTextColor={Palette.overlay0}
                      autoCapitalize="sentences"
                      autoCorrect={false}
                    />
                    <TouchableOpacity
                      style={styles.penguinChip}
                      onPress={() => setPledgeText((prev) => prev + '🐧')}
                      activeOpacity={0.7}
                    >
                      <Text style={styles.penguinChipText}>+ 🐧</Text>
                    </TouchableOpacity>
                  </View>

                  {pledgeError && (
                    <Text style={styles.pledgeErrorText}>{pledgeError}</Text>
                  )}

                  <View style={styles.easterEggBtnCol}>
                    <TouchableOpacity
                      style={styles.repentBtn}
                      onPress={handleVerifyPledge}
                      activeOpacity={0.8}
                    >
                      <Text style={styles.repentBtnText}>Pledge Allegiance to Tux</Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={styles.dismissEasterBtn}
                      onPress={() => setShowExitConfirm(true)}
                      activeOpacity={0.7}
                    >
                      <Text style={styles.dismissEasterText}>I Refuse (Alt+F4)</Text>
                    </TouchableOpacity>
                  </View>
                </>
              )}
            </View>
          </View>
        </Modal>

        {/* Exit Confirmation Modal ("Are you sure?") */}
        <ConfirmModal
          visible={showExitConfirm}
          title="Are you sure?"
          message="Refusing to install Linux will terminate DeckComp immediately. Do you really want to exit?"
          confirmText="Yes, Exit"
          cancelText="No, Take Me Back"
          isDestructive={true}
          icon="power"
          onConfirm={() => {
            setShowExitConfirm(false);
            BackHandler.exitApp();
          }}
          onCancel={() => setShowExitConfirm(false)}
        />
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Palette.base,
  },
  scrollContent: {
    paddingHorizontal: 22,
    paddingTop: 40,
    paddingBottom: 30,
  },
  heroSection: {
    alignItems: 'center',
    marginBottom: 28,
  },
  heroLogo: {
    width: 68,
    height: 68,
    borderRadius: 18,
    marginBottom: 16,
    borderWidth: 1.5,
    borderColor: Palette.surface2,
  },
  heroIconBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: Palette.mantle,
    paddingHorizontal: 24,
    paddingVertical: 14,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: Palette.surface1,
    marginBottom: 16,
  },
  pulseDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: Palette.green,
  },
  brandTitle: {
    fontSize: 26,
    fontWeight: '800',
    color: Palette.text,
    letterSpacing: -0.5,
  },
  brandSub: {
    fontSize: 13,
    color: Palette.subtext0,
    textAlign: 'center',
    marginTop: 6,
    maxWidth: 280,
  },
  featureList: {
    gap: 14,
    marginBottom: 30,
  },
  featureItem: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Palette.mantle,
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Palette.surface0,
    gap: 14,
  },
  featureIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  featureText: {
    flex: 1,
  },
  featureTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: Palette.text,
  },
  featureDesc: {
    fontSize: 11,
    color: Palette.subtext0,
    marginTop: 2,
    lineHeight: 16,
  },
  stepHeader: {
    marginBottom: 20,
  },
  stepTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: Palette.text,
  },
  stepDesc: {
    fontSize: 13,
    color: Palette.subtext0,
    marginTop: 6,
  },
  scanLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: Palette.overlay0,
    letterSpacing: 0.8,
  },
  detectedQrCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: 'rgba(166, 227, 161, 0.1)',
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(166, 227, 161, 0.45)',
    marginBottom: 14,
  },
  detectedQrTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: Palette.green,
  },
  connectTag: {
    backgroundColor: Palette.green,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 8,
  },
  qrGuideCard: {
    backgroundColor: Palette.mantle,
    padding: 16,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Palette.surface1,
    marginBottom: 16,
  },
  qrGuideHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  qrGuideTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: Palette.text,
  },
  qrStepText: {
    fontSize: 13,
    color: Palette.subtext0,
    lineHeight: 20,
    marginBottom: 6,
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
    paddingVertical: 10,
    marginTop: 8,
  },
  secondaryActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Palette.surface1,
    borderRadius: 12,
    paddingVertical: 13,
    borderWidth: 1,
    borderColor: Palette.surface2,
  },
  secondaryActionBtnText: {
    color: Palette.mauve,
    fontSize: 14,
    fontWeight: '700',
  },
  hostCardLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  hostIp: {
    fontSize: 11,
    color: Palette.overlay0,
    fontFamily: 'monospace',
    marginTop: 2,
  },
  pairTagText: {
    fontSize: 12,
    fontWeight: '700',
    color: Palette.crust,
  },
  manualInput: {
    backgroundColor: Palette.mantle,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 14,
    color: Palette.text,
    borderWidth: 1,
    borderColor: Palette.surface1,
    marginTop: 8,
    marginBottom: 20,
  },
  actionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: Palette.mauve,
    borderRadius: 12,
    paddingVertical: 14,
    marginTop: 10,
  },
  actionBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: Palette.crust,
  },
  skipBtn: {
    alignItems: 'center',
    paddingVertical: 14,
    marginTop: 6,
  },
  skipBtnText: {
    fontSize: 12,
    color: Palette.overlay0,
  },
  codeContainer: {
    flex: 1,
    paddingHorizontal: 26,
    justifyContent: 'center',
    alignItems: 'center',
  },
  pinIconCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: Palette.mantle,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: Palette.surface1,
    marginBottom: 18,
  },
  codeInstructions: {
    fontSize: 13,
    color: Palette.subtext0,
    textAlign: 'center',
    marginTop: 8,
    marginBottom: 20,
    lineHeight: 18,
    maxWidth: 290,
  },
  pinInput: {
    backgroundColor: Palette.mantle,
    borderRadius: 12,
    paddingVertical: 14,
    fontSize: 32,
    fontWeight: '800',
    fontFamily: 'monospace',
    color: Palette.mauve,
    textAlign: 'center',
    letterSpacing: 12,
    borderWidth: 1,
    borderColor: Palette.mauve,
    width: '100%',
    marginBottom: 24,
  },
  errorBox: {
    backgroundColor: Palette.crust,
    padding: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: Palette.red,
    marginBottom: 14,
    width: '100%',
  },
  errorText: {
    color: Palette.red,
    fontSize: 12,
    textAlign: 'center',
  },
  notifHintCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: Palette.mantle,
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Palette.surface1,
    marginTop: 10,
    marginBottom: 24,
  },
  notifHintText: {
    flex: 1,
  },
  notifHintTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: Palette.text,
  },
  notifHintDesc: {
    fontSize: 11,
    color: Palette.subtext0,
    marginTop: 2,
    lineHeight: 15,
  },
  distroGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 10,
    marginBottom: 16,
  },
  distroTile: {
    width: '48.5%',
    backgroundColor: Palette.mantle,
    borderRadius: 12,
    paddingVertical: 14,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: Palette.surface1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  distroTileActive: {
    backgroundColor: Palette.surface0,
    borderColor: Palette.mauve,
  },
  distroTileName: {
    fontSize: 13,
    fontWeight: '600',
    color: Palette.subtext1,
  },
  distroTileNameActive: {
    color: Palette.text,
    fontWeight: '700',
  },
  easterEggBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(17, 17, 27, 0.92)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  easterEggCard: {
    backgroundColor: Palette.mantle,
    borderRadius: 24,
    padding: 24,
    borderWidth: 1.5,
    borderColor: Palette.red,
    alignItems: 'center',
    width: '100%',
    maxWidth: 380,
    elevation: 20,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.5,
    shadowRadius: 20,
  },
  hazardIconOuter: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: 'rgba(250, 179, 135, 0.12)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
    borderWidth: 1.5,
    borderColor: 'rgba(250, 179, 135, 0.35)',
  },
  hazardIconInner: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: 'rgba(243, 139, 168, 0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  easterEggTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: Palette.red,
    textAlign: 'center',
    marginBottom: 8,
    letterSpacing: -0.3,
  },
  roastBadge: {
    backgroundColor: 'rgba(243, 139, 168, 0.12)',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 12,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: 'rgba(243, 139, 168, 0.25)',
  },
  roastBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    color: Palette.red,
    letterSpacing: 0.5,
  },
  easterEggBody: {
    fontSize: 15,
    color: Palette.text,
    textAlign: 'center',
    lineHeight: 22,
    marginBottom: 14,
  },
  boldKindly: {
    fontWeight: '900',
    color: Palette.peach,
    textDecorationLine: 'underline',
  },
  easterEggRoastSub: {
    fontSize: 12,
    color: Palette.subtext0,
    textAlign: 'center',
    lineHeight: 18,
    marginBottom: 24,
  },
  easterEggBtnCol: {
    width: '100%',
    gap: 10,
  },
  repentBtn: {
    backgroundColor: Palette.mauve,
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: 'center',
    elevation: 4,
  },
  repentBtnText: {
    color: Palette.crust,
    fontSize: 14,
    fontWeight: '800',
  },
  dismissEasterBtn: {
    backgroundColor: Palette.surface0,
    paddingVertical: 12,
    borderRadius: 14,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: Palette.surface1,
  },
  dismissEasterText: {
    color: Palette.subtext1,
    fontSize: 13,
    fontWeight: '600',
  },
  pledgeBadge: {
    backgroundColor: 'rgba(203, 166, 247, 0.12)',
    borderColor: 'rgba(203, 166, 247, 0.25)',
  },
  pledgeBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    color: Palette.mauve,
    letterSpacing: 0.5,
  },
  targetPledgeBox: {
    backgroundColor: Palette.mantle,
    borderRadius: 8,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: Palette.surface1,
    marginBottom: 12,
    alignSelf: 'stretch',
    alignItems: 'center',
  },
  targetPledgeText: {
    fontSize: 14,
    fontWeight: '700',
    color: Palette.peach,
    fontFamily: 'monospace',
  },
  pledgeInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    alignSelf: 'stretch',
    marginBottom: 8,
  },
  pledgeInput: {
    flex: 1,
    backgroundColor: Palette.surface1,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: Palette.surface2,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13,
    color: Palette.text,
  },
  penguinChip: {
    backgroundColor: Palette.surface1,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: Palette.surface2,
    paddingHorizontal: 10,
    paddingVertical: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  penguinChipText: {
    fontSize: 13,
    fontWeight: '700',
    color: Palette.text,
  },
  pledgeErrorText: {
    fontSize: 12,
    color: Palette.red,
    fontWeight: '600',
    marginBottom: 10,
    textAlign: 'center',
  },
});
