import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator, Linking, View, Text, Pressable, ScrollView, Switch, StyleSheet,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { C } from '../constants';
import { MenuButton } from '../components/SideMenu';
import { useApp } from '../context/AppContext';
import { eraText } from '../lib/eraText';
import { formatTime, weekdayLetters, weekdayNames } from '../lib/formatting';
import { logActivity } from '../lib/logActivity';
import { loadReminderSchedule, requestNotificationPermission, saveReminderSchedule, supportsNotifications } from '../lib/notifications';
import { startRetake } from '../lib/retake';
import { quizEntryScreen } from '../lib/welcomeVariants';
import NotificationControls from '../components/NotificationControls';
import NotificationNotice from '../components/NotificationNotice';

function nudgeTime(time, dir) {
  const [h, m] = time.split(':').map(Number);
  const total  = ((h * 60 + m + dir * 15) % 1440 + 1440) % 1440;
  const nh = Math.floor(total / 60), nm = total % 60;
  return `${String(nh).padStart(2,'0')}:${String(nm).padStart(2,'0')}`;
}

export default function SettingsScreen({ navigation }) {
  // t = translate at render time; i18n.language picks era text, time and weekday styles.
  const { t, i18n } = useTranslation();
  const { analysis, setAnalysis, setAnswers, user, logout } = useApp();
  const era = analysis?.era;

  const [granted,    setGranted]    = useState(false);
  const [amOn,  setAmOn]  = useState(false);
  const [pmOn,  setPmOn]  = useState(false);
  const [amTime,setAmTime]= useState('08:00');
  const [pmTime,setPmTime]= useState('21:00');
  const [amDays,setAmDays]= useState([0,1,2,3,4,5,6]);
  const [pmDays,setPmDays]= useState([0,1,2,3,4,5,6]);
  const [saved,  setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notificationPrefs, setNotificationPrefs] = useState(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadingReminders, setLoadingReminders] = useState(true);
  const [notificationError, setNotificationError] = useState(null);

  function loadReminders() {
    setLoadingReminders(true);
    setLoadFailed(false);
    return loadReminderSchedule().then(({ granted: allowed, settings, prefs }) => {
      setGranted(allowed);
      setNotificationPrefs(prefs);
      if (!settings) return;
      setAmOn(settings.amOn);
      setPmOn(settings.pmOn);
      setAmTime(settings.amTime);
      setPmTime(settings.pmTime);
      setAmDays(settings.amDays);
      setPmDays(settings.pmDays);
    }).catch(() => { setLoadFailed(true); return false; }).finally(() => setLoadingReminders(false));
  }
  useEffect(() => { loadReminders(); }, []);

  const toggleDay = (setter, days, i) =>
    setter(days.includes(i) ? days.filter(d => d !== i) : [...days, i]);

  async function enableNotifications() {
    setNotificationError(null);
    // Capacitor also renders React Native Web: ask the native bridge, not Platform.OS.
    if (!supportsNotifications()) {
      setNotificationError({ title: t('notifications:mobileOnlyTitle'), body: t('notifications:mobileOnlyBody') });
      return false;
    }
    let allowed;
    try { allowed = await requestNotificationPermission(); }
    catch { setNotificationError({ title: t('notifications:unavailableTitle'), body: t('notifications:unavailableBody') }); return false; }
    setGranted(allowed);
    if (!allowed) setNotificationError({ title: t('notifications:permissionTitle'), body: t('notifications:permissionBody') });
    return allowed;
  }

  async function handleToggle(which) {
    if (!granted && !(await enableNotifications())) return;
    if (which === 'am') setAmOn(v => !v);
    else setPmOn(v => !v);
  }

  async function save() {
    setSaving(true);
    setSaved(false);
    setNotificationError(null);
    try {
      await saveReminderSchedule({ amOn, pmOn, amTime, pmTime, amDays, pmDays }, notificationPrefs || {});
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (err) {
      setNotificationError({ title: t('notifications:saveFailedTitle'), body: t(err?.code === 'invalid_preferences'
        ? 'notifications:invalidSettings' : 'notifications:saveFailedBody') });
    } finally {
      setSaving(false);
    }
  }

  // Same behaviour as before; the logic now lives in lib/retake.js so the generic-result
  // banner can offer the identical "Retake assessment" action.
  function retake() {
    startRetake({ navigation, user, setAnalysis, setAnswers });
  }

  async function handleLogout() {
    await logActivity('logout');
    await logout();
    // Log out shows Login; the quiz landing sits beneath it so Back / swipe returns to it.
    navigation.reset({ index: 1, routes: [{ name: quizEntryScreen() }, { name: 'Login' }] });
  }

  return (
    <SafeAreaView style={s.safe}>
      <ScrollView contentContainerStyle={s.content}>

        {/* Top row: [menu button]. Going back is the edge swipe (handled in App.jsx / SwipeBack), so there is no Back button. A row mirrors automatically in RTL. */}
        <View style={s.topRow}>
          <MenuButton onPress={navigation.openMenu} color={C.accent} />
        </View>

        <Text style={s.pageTitle}>{t('settings:title')}</Text>

        {/* Era card */}
        {era && (
          <View style={[s.eraCard, { backgroundColor: era.bg, borderColor: era.color + '40' }]}>
            <Text style={{ fontSize: 32, marginBottom: 8 }}>{era.emoji}</Text>
            <Text style={[s.eraName, { color: era.color }]}>{eraText(era, 'name', i18n.language)}</Text>
            <Text style={s.eraSub}>{t('settings:eraSub')}</Text>
          </View>
        )}

        {/* Reminders */}
        <Text style={s.section}>{t('settings:remindersTitle')}</Text>
        <NotificationNotice message={!granted ? notificationError : null} />
        {loadFailed && <Pressable onPress={loadReminders} accessibilityRole="button">
          <Text style={s.reassessDesc}>{t('notifications:loadFailed')}</Text>
        </Pressable>}

        {!granted ? (
          <Pressable style={s.enableCard} onPress={enableNotifications} disabled={loadingReminders}>
            <Text style={s.enableText}>{t('settings:enableText')}</Text>
            <Text style={[s.enableAction, { color: era?.color || C.accent }]}>{t('settings:enableAction')}</Text>
          </Pressable>
        ) : !loadFailed && (
          <>
            <TimeRow
              label={t('settings:morning')} icon="☀️"
              on={amOn} time={amTime} days={amDays} color="#B8924A"
              onToggle={() => handleToggle('am')}
              onNudge={dir => setAmTime(t => nudgeTime(t, dir))}
              onDayToggle={i => toggleDay(setAmDays, amDays, i)}
            />
            <TimeRow
              label={t('settings:evening')} icon="🌙"
              on={pmOn} time={pmTime} days={pmDays} color="#9B85B8"
              onToggle={() => handleToggle('pm')}
              onNudge={dir => setPmTime(t => nudgeTime(t, dir))}
              onDayToggle={i => toggleDay(setPmDays, pmDays, i)}
            />
            <NotificationControls prefs={notificationPrefs} onChange={setNotificationPrefs} />
            <NotificationNotice message={notificationError} />
            <Pressable
              style={[s.saveBtn, saved && s.saveBtnDone]}
              onPress={save}
              disabled={saving || loadingReminders}
            >
              {saving
                ? <ActivityIndicator color="#FAF8F5" />
                : <Text style={s.saveBtnText}>{saved ? t('settings:saved') : t('settings:saveReminders')}</Text>}
            </Pressable>
          </>
        )}

        <View style={s.divider} />

        {/* Reassess */}
        <Text style={s.section}>{t('settings:reassessTitle')}</Text>
        <Text style={s.reassessDesc}>{t('settings:reassessDesc')}</Text>
        <Pressable style={s.retakeBtn} onPress={retake}>
          <Text style={s.retakeBtnText}>{t('settings:retake')}</Text>
        </Pressable>

        <Pressable style={s.logoutBtn} onPress={handleLogout}>
          <Text style={s.logoutBtnText}>{t('settings:logout')}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" style={s.logoutBtn} onPress={() => navigation.navigate('DeleteAccount')}>
          <Text style={[s.logoutBtnText, s.deleteBtnText]}>{t('settings:deletion.open')}</Text>
        </Pressable>

        <View style={s.footer}>
          <Text style={s.footerLogo}>Get Pretty</Text>
          <Text style={s.footerSub}>{t('settings:tagline')}</Text>
          <Pressable
            onPress={() => Linking.openURL('https://www.geonames.org/')}
            accessibilityRole="link"
          >
            <Text style={s.dataCredit}>{t('settings:dataCredit')}</Text>
          </Pressable>
        </View>

        <View style={{ height: 40 }} />
      </ScrollView>

    </SafeAreaView>
  );
}

function TimeRow({ label, icon, on, time, days, color, onToggle, onNudge, onDayToggle }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  return (
    <View style={[tr.card, { borderColor: on ? color + '50' : C.border }]}>
      <View style={tr.topRow}>
        <Text style={{ fontSize: 20 }}>{icon}</Text>
        <View style={{ flex: 1, marginStart: 12 }}>
          <Text style={tr.label}>{label}</Text>
          <Text style={[tr.timeSmall, { color: on ? color : C.muted }]}>{on ? formatTime(time, lang) : t('settings:off')}</Text>
        </View>
        <Switch value={on} onValueChange={onToggle} trackColor={{ true: color }} thumbColor="#FFF" />
      </View>
      {on && (
        <>
          <View style={tr.sep} />
          <View style={tr.nudgeRow}>
            <Pressable style={tr.nudgeBtn} onPress={() => onNudge(-1)}><Text style={tr.nudgeTxt}>−</Text></Pressable>
            <View style={{ alignItems: 'center' }}>
              <Text style={[tr.timeLarge, { color }]}>{formatTime(time, lang)}</Text>
              <Text style={tr.nudgeHint}>{t('settings:nudgeHint')}</Text>
            </View>
            <Pressable style={tr.nudgeBtn} onPress={() => onNudge(1)}><Text style={tr.nudgeTxt}>+</Text></Pressable>
          </View>
          <View style={tr.sep} />
          <View style={tr.daysSection}>
            <Text style={tr.repeatLabel}>{t('settings:repeat')}</Text>
            <View style={tr.daysRow}>
              {weekdayLetters(lang).map((d, i) => {
                const on2 = days.includes(i);
                return (
                  <Pressable key={i} onPress={() => onDayToggle(i)} style={[tr.dayBtn, on2 && { backgroundColor: color }]}>
                    <Text style={[tr.dayTxt, on2 && { color: '#FFF', fontWeight: '600' }]}>{d}</Text>
                  </Pressable>
                );
              })}
            </View>
            <Text style={tr.daysLabel}>
              {days.length === 7 ? t('settings:everyDay') : days.length === 0 ? t('settings:noDays') : days.map(d => weekdayNames(lang)[d]).join(', ')}
            </Text>
          </View>
        </>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  safe:      { flex: 1, backgroundColor: C.bg },
  content:   { padding: 24, paddingTop: 18 },
  topRow:    { flexDirection: 'row', alignItems: 'center', gap: 16, marginBottom: 16 },
  pageTitle: { fontFamily: 'CormorantGaramond_500Medium', fontSize: 26, color: C.text, marginBottom: 20 },
  eraCard:   { borderWidth: 1.5, borderRadius: 16, padding: 20, alignItems: 'center', marginBottom: 28 },
  eraName:   { fontFamily: 'CormorantGaramond_500Medium', fontSize: 17, marginBottom: 4 },
  eraSub:    { fontFamily: 'DMSans_400Regular', fontSize: 11, color: C.muted },
  section:   { fontFamily: 'DMSans_500Medium', fontSize: 13, color: C.text, marginBottom: 12, marginTop: 4 },
  enableCard:{ backgroundColor: C.card, borderWidth: 1, borderColor: C.border, borderRadius: 13, padding: 16, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  enableText:{ fontFamily: 'DMSans_400Regular', fontSize: 13, color: C.text },
  enableAction:{ fontFamily: 'DMSans_500Medium', fontSize: 13 },
  saveBtn:   { backgroundColor: '#2C2C2C', borderRadius: 13, paddingVertical: 15, alignItems: 'center', marginBottom: 28 },
  saveBtnDone:{ backgroundColor: '#7A9E6E' },
  saveBtnText:{ fontFamily: 'DMSans_500Medium', fontSize: 15, color: '#FAF8F5' },
  divider:   { height: 1, backgroundColor: C.border, marginBottom: 28 },
  reassessDesc:{ fontFamily: 'DMSans_400Regular', fontSize: 12, color: C.muted, lineHeight: 19, marginBottom: 14 },
  retakeBtn:    { borderWidth: 1.5, borderColor: C.border, borderRadius: 13, paddingVertical: 14, alignItems: 'center' },
  retakeBtnText:{ fontFamily: 'DMSans_400Regular', fontSize: 14, color: '#6B5E57' },
  logoutBtn:    { marginTop: 28, borderWidth: 1.5, borderColor: '#E8DDD8', borderRadius: 13, paddingVertical: 14, alignItems: 'center' },
  logoutBtnText:{ fontFamily: 'DMSans_400Regular', fontSize: 14, color: C.muted },
  deleteBtnText:{ color: '#A33939' },
  footer:    { marginTop: 40, alignItems: 'center' },
  footerLogo:{ fontFamily: 'CormorantGaramond_500Medium', fontSize: 17, color: '#D4CBC4', letterSpacing: 2 },
  footerSub: { fontFamily: 'DMSans_400Regular', fontSize: 11, color: '#D4CBC4', fontStyle: 'italic', marginTop: 4 },
  dataCredit:{ fontFamily: 'DMSans_400Regular', fontSize: 10, color: C.muted, marginTop: 12, textDecorationLine: 'underline' },
  overlay:   { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center', padding: 28 },
  dialog:    { backgroundColor: '#F2F2F7', borderRadius: 14, overflow: 'hidden', width: '100%', maxWidth: 320 },
  dialogBody:{ padding: 24, alignItems: 'center', borderBottomWidth: 1, borderBottomColor: 'rgba(0,0,0,0.12)' },
  dialogIcon:{ width: 56, height: 56, borderRadius: 14, backgroundColor: '#C4957A', alignItems: 'center', justifyContent: 'center', marginBottom: 12 },
  dialogTitle:{ fontSize: 17, color: '#000', fontWeight: '600', marginBottom: 6, textAlign: 'center' },
  dialogDesc: { fontSize: 13, color: '#6C6C70', lineHeight: 20, textAlign: 'center' },
  dialogBtns: { flexDirection: 'row' },
  dialogBtn:  { flex: 1, padding: 14, alignItems: 'center' },
  dialogBtnText:{ fontSize: 17, color: '#007AFF' },
  dialogDivider:{ width: 1, backgroundColor: 'rgba(0,0,0,0.12)' },
});

const tr = StyleSheet.create({
  card:      { borderWidth: 1.5, borderRadius: 16, overflow: 'hidden', marginBottom: 12, backgroundColor: C.card },
  topRow:    { flexDirection: 'row', alignItems: 'center', padding: 14 },
  label:     { fontFamily: 'DMSans_500Medium', fontSize: 14, color: C.text, marginBottom: 1 },
  timeSmall: { fontFamily: 'DMSans_400Regular', fontSize: 11 },
  sep:       { height: 1, backgroundColor: C.border },
  nudgeRow:  { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', padding: 16, gap: 20 },
  nudgeBtn:  { width: 36, height: 36, borderRadius: 18, backgroundColor: C.bg, borderWidth: 1.5, borderColor: C.border, alignItems: 'center', justifyContent: 'center' },
  nudgeTxt:  { fontSize: 18, color: C.text },
  timeLarge: { fontFamily: 'CormorantGaramond_500Medium', fontSize: 28, letterSpacing: 1 },
  nudgeHint: { fontFamily: 'DMSans_400Regular', fontSize: 10, color: C.muted, marginTop: 2 },
  daysSection:{ padding: 12 },
  repeatLabel:{ fontFamily: 'DMSans_400Regular', fontSize: 11, color: C.muted, letterSpacing: 0.5, marginBottom: 10 },
  daysRow:   { flexDirection: 'row', gap: 6, justifyContent: 'space-between', marginBottom: 8 },
  dayBtn:    { width: 34, height: 34, borderRadius: 17, backgroundColor: C.bg, alignItems: 'center', justifyContent: 'center' },
  dayTxt:    { fontFamily: 'DMSans_400Regular', fontSize: 12, color: C.muted },
  daysLabel: { fontFamily: 'DMSans_400Regular', fontSize: 11, color: C.muted },
});
