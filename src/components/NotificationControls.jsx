import React from 'react';
import { View, Text, TextInput, Switch, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { C } from '../constants';

// Shared by onboarding and Settings: each kind of encouragement is optional;
// quiet hours govern every kind, including messages and appointments.
export default function NotificationControls({ prefs, onChange }) {
  const { t } = useTranslation();
  const quiet = { enabled: true, start: '22:00', end: '07:00', ...prefs?.quietHours };
  const changeQuiet = patch => onChange({ ...prefs, quietHours: { ...quiet, ...patch } });
  return (
    <View style={s.card}>
      <Text style={s.heading}>{t('notifications:categoriesTitle')}</Text>
      {['messages', 'appointments', 'results', 'encouragement', 'checkins', 'reassessment'].map(key => (
        <View style={s.row} key={key}>
          <Text style={s.label}>{t(`notifications:categories.${key}`)}</Text>
          <Switch accessibilityLabel={t(`notifications:categories.${key}`)} value={prefs?.[key] ?? true}
            onValueChange={value => onChange({ ...prefs, [key]: value })}
            trackColor={{ true: C.accent }} thumbColor="#FFF" />
        </View>
      ))}
      <View style={s.row}>
        <Text style={s.label}>{t('notifications:quietHours')}</Text>
        <Switch accessibilityLabel={t('notifications:quietHours')} value={quiet.enabled}
          onValueChange={enabled => changeQuiet({ enabled })} trackColor={{ true: C.accent }} thumbColor="#FFF" />
      </View>
      {quiet.enabled && (
        <View style={s.row}>
          <View style={s.timeField}>
            <Text style={s.label}>{t('notifications:quietStart')}</Text>
            <TextInput accessibilityLabel={t('notifications:quietStart')} value={quiet.start} maxLength={5}
              onChangeText={start => changeQuiet({ start })} style={s.input} placeholder="22:00" />
          </View>
          <View style={s.timeField}>
            <Text style={s.label}>{t('notifications:quietEnd')}</Text>
            <TextInput accessibilityLabel={t('notifications:quietEnd')} value={quiet.end} maxLength={5}
              onChangeText={end => changeQuiet({ end })} style={s.input} placeholder="07:00" />
          </View>
        </View>
      )}
      <Text style={s.hint}>{t('notifications:policyHint')}</Text>
    </View>
  );
}
const s = StyleSheet.create({
  card: { borderColor: C.border, borderWidth: 1, borderRadius: 13, padding: 16, marginBottom: 16 },
  heading: { fontFamily: 'DMSans_500Medium', fontSize: 14, color: C.text, marginBottom: 8 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginVertical: 8 },
  label: { fontFamily: 'DMSans_400Regular', fontSize: 13, color: C.text, flexShrink: 1 },
  timeField: { flex: 1, minWidth: 0 },
  input: { fontFamily: 'DMSans_400Regular', fontSize: 15, borderColor: C.border, borderWidth: 1,
    padding: 9, borderRadius: 8, width: '100%', minWidth: 0, marginTop: 6, color: C.text },
  hint: { fontFamily: 'DMSans_400Regular', fontSize: 11, color: C.muted, lineHeight: 18, marginTop: 8 },
});
