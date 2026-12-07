import React, { useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { C } from '../constants';
import { useApp } from '../context/AppContext';
import GoogleSignInButton from '../components/GoogleSignInButton';
import { api } from '../lib/api';
import { storeToken } from '../lib/auth';
import { applyAccountLanguage, saveLanguage } from '../lib/languageSync';
import { errorText } from '../lib/errorText';
import { logActivity } from '../lib/logActivity';
import { clearReminderSchedule } from '../lib/notifications';
import { quizEntryScreen } from '../lib/welcomeVariants';

// The same screen serves Settings and /account-deletion. Authentication never deletes
// anything: only the separate, explicitly confirmed POST below can delete an account.
export default function DeleteAccountScreen({ navigation }) {
  const { t } = useTranslation();
  const { user, setUser, authReady, logout } = useApp();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmEmail, setConfirmEmail] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [deleted, setDeleted] = useState(false);
  const [cleanupFailed, setCleanupFailed] = useState(false);
  const submitting = useRef(false);
  const matches = confirmEmail.trim().toLowerCase() === user?.email?.trim().toLowerCase();
  const canDelete = Boolean(user && matches && acknowledged && !busy);

  async function signIn(path, body) {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError(null);
    try {
      const result = await api.post(path, body);
      await storeToken(result.token);
      await applyAccountLanguage(result.user);
      setPassword('');
      setConfirmEmail('');
      setAcknowledged(false);
      setUser(result.user);
      // Await the normal login log before allowing deletion, so its write cannot
      // arrive after the deletion service has already removed the activity records.
      await logActivity('login');
    } catch (err) {
      setError(errorText(err, t, 'auth:login.failed'));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  async function removeAccount() {
    if (!canDelete || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError(null);
    try {
      await api.post('/api/auth/delete-account', { confirmEmail, acknowledged: true });
    } catch (err) {
      if (err?.status === 401) {
        // An expired/revoked session must return to sign-in, with fresh confirmation
        // required afterwards. It is never evidence that deletion succeeded.
        await logout().catch(() => setUser(null));
        setConfirmEmail('');
        setAcknowledged(false);
      }
      setError(t(err?.code === 'delete_confirm_mismatch' ? 'settings:deletion.mismatch' : 'settings:deletion.failed'));
      submitting.current = false;
      setBusy(false);
      return;
    }
    // The server has confirmed deletion. Never report a local cleanup problem as a
    // failed deletion or post a logout activity that would recreate deleted data.
    try { await clearReminderSchedule(); } catch { setCleanupFailed(true); }
    try { await logout(); } catch { setCleanupFailed(true); }
    setDeleted(true);
    setBusy(false);
    submitting.current = false;
  }

  function leave() {
    navigation.reset({ index: 0, routes: [{ name: deleted || !user ? quizEntryScreen() : 'Settings' }] });
  }

  return (
    <SafeAreaView style={s.safe}>
      <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
        <View style={s.card}>
          <Text style={s.brand}>Get Pretty</Text>
          <View style={s.languages}>
            <Pressable accessibilityRole="button" onPress={() => saveLanguage('en')} disabled={busy}><Text style={s.link}>English</Text></Pressable>
            <Pressable accessibilityRole="button" onPress={() => saveLanguage('he')} disabled={busy}><Text style={s.link}>{'\u05e2\u05d1\u05e8\u05d9\u05ea'}</Text></Pressable>
          </View>
          <Text accessibilityRole="header" style={s.title}>{t(deleted ? 'settings:deletion.successTitle' : 'settings:deletion.title')}</Text>
          {deleted ? (
            <>
              <Text style={s.body}>{t('settings:deletion.success')}</Text>
              {!cleanupFailed && <Text style={s.body}>{t('settings:deletion.signedOut')}</Text>}
              {cleanupFailed && <Text accessibilityRole="alert" style={s.error}>{t('settings:deletion.cleanupFailed')}</Text>}
            </>
          ) : (
            <>
              <Text style={s.body}>{t('settings:deletion.description')}</Text>
              <Text style={s.body}>{t('settings:deletion.retained')}</Text>
              <Text style={s.body}>{t('settings:deletion.bookings')}</Text>
              {!authReady ? <ActivityIndicator color={C.accent} /> : !user ? (
                <>
                  <Text style={s.body}>{t('settings:deletion.signIn')}</Text>
                  <GoogleSignInButton loading={busy}
                    // Omit signup consent: this page only authenticates EXISTING Google accounts.
                    onToken={idToken => signIn('/api/auth/google', { idToken })} onError={setError} />
                  <TextInput accessibilityLabel={t('auth:login.emailPlaceholder')} placeholder={t('auth:login.emailPlaceholder')} style={s.input}
                    value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" editable={!busy} />
                  <TextInput accessibilityLabel={t('auth:login.passwordPlaceholder')} placeholder={t('auth:login.passwordPlaceholder')} style={s.input}
                    value={password} onChangeText={setPassword} secureTextEntry editable={!busy} />
                  <Pressable accessibilityRole="button" style={[s.button, (!email.trim() || !password || busy) && s.disabled]}
                    disabled={!email.trim() || !password || busy}
                    onPress={() => signIn('/api/auth/login', { email: email.trim().toLowerCase(), password })}>
                    <Text style={s.buttonText}>{t('settings:deletion.signInButton')}</Text>
                  </Pressable>
                </>
              ) : (
                <>
                  <Text style={s.body}>{t('settings:deletion.account', { email: user.email })}</Text>
                  <TextInput accessibilityLabel={t('settings:deletion.emailLabel')} placeholder={t('settings:deletion.emailLabel')}
                    style={s.input} value={confirmEmail} onChangeText={setConfirmEmail} autoCapitalize="none" keyboardType="email-address" editable={!busy} />
                  <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: acknowledged }}
                    style={s.acknowledgment} onPress={() => setAcknowledged(value => !value)} disabled={busy}>
                    <Text style={s.body}>{acknowledged ? '[x] ' : '[ ] '}{t('settings:deletion.acknowledge')}</Text>
                  </Pressable>
                  <Pressable accessibilityRole="button" style={[s.button, s.danger, !canDelete && s.disabled]} disabled={!canDelete} onPress={removeAccount}>
                    <Text style={s.buttonText}>{t('settings:deletion.confirm')}</Text>
                  </Pressable>
                </>
              )}
              {busy && <ActivityIndicator color={C.accent} />}
              {error && <Text accessibilityRole="alert" style={s.error}>{error}</Text>}
            </>
          )}
          <Pressable accessibilityRole="button" style={s.cancel} onPress={leave} disabled={busy}>
            <Text style={s.link}>{t(deleted ? 'settings:deletion.return' : 'common:cancel')}</Text>
          </Pressable>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: C.bg },
  content: { flexGrow: 1, padding: 24, alignItems: 'center', justifyContent: 'center' },
  card: { width: '100%', maxWidth: 440 },
  brand: { fontFamily: 'CormorantGaramond_500Medium', fontSize: 24, color: C.text },
  title: { fontFamily: 'CormorantGaramond_500Medium', fontSize: 30, color: C.text, marginBottom: 18 },
  body: { fontFamily: 'DMSans_400Regular', fontSize: 14, lineHeight: 22, color: C.text, marginBottom: 14 },
  languages: { flexDirection: 'row', gap: 18, marginVertical: 16 },
  input: { borderWidth: 1, borderColor: C.border, borderRadius: 10, padding: 14, marginBottom: 14, fontSize: 15, color: C.text, backgroundColor: C.card },
  acknowledgment: { paddingVertical: 10 },
  button: { backgroundColor: C.accent, borderRadius: 10, padding: 15, alignItems: 'center', marginBottom: 16 },
  danger: { backgroundColor: '#A33939' },
  disabled: { opacity: 0.45 },
  buttonText: { color: '#FFFFFF', fontFamily: 'DMSans_500Medium', fontSize: 14 },
  cancel: { alignItems: 'center', padding: 14 },
  link: { color: '#76523C', fontSize: 14, textDecorationLine: 'underline' },
  error: { color: '#A33939', fontSize: 14, lineHeight: 22, marginVertical: 12 },
});
