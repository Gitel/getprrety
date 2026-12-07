import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { C } from '../constants';

// RN Web's Alert.alert is a no-op even inside Capacitor. An inline notice is
// visible on every platform and is announced by assistive technology.
export default function NotificationNotice({ message }) {
  if (!message) return null;
  return <View accessibilityRole="alert" style={s.card}>
    <Text style={s.title}>{message.title}</Text>
    <Text style={s.body}>{message.body}</Text>
  </View>;
}
const s = StyleSheet.create({
  card: { borderWidth: 1, borderColor: C.accent, backgroundColor: C.card, padding: 14, borderRadius: 12, marginVertical: 12 },
  title: { fontFamily: 'DMSans_500Medium', color: C.text, fontSize: 14, marginBottom: 5 },
  body: { fontFamily: 'DMSans_400Regular', color: C.text, fontSize: 13, lineHeight: 20 },
});
