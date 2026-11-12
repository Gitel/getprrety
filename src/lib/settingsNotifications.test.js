// Exercise the real Settings enable button with the runtime combination used on
// phones: React Native Web reports "web", while Capacitor has a native bridge.
import SettingsScreen from '../screens/SettingsScreen';
import { FirebaseMessaging } from '@capacitor-firebase/messaging';

const mockState = { native: true, updates: [] };

jest.mock('react', () => ({
  ...jest.requireActual('react'),
  useState: value => [value, update => mockState.updates.push(update)],
  useEffect: jest.fn(), // No mounting or background requests are needed for this button.
}));
jest.mock('react-native', () => ({
  Platform: { OS: 'web' },
  Alert: { alert: jest.fn() },
  StyleSheet: { create: styles => styles },
  View: 'View', Text: 'Text', Pressable: 'Pressable', ScrollView: 'ScrollView',
  Switch: 'Switch', ActivityIndicator: 'ActivityIndicator', Linking: {},
}));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'SafeAreaView' }), { virtual: true });
jest.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: jest.fn() },
  useTranslation: () => ({ t: key => key, i18n: { language: 'en' } }),
}));
jest.mock('../context/AppContext', () => ({ useApp: () => ({ analysis: null }) }));
jest.mock('../components/SideMenu', () => ({ MenuButton: 'MenuButton' }));
jest.mock('./logActivity', () => ({ logActivity: jest.fn() }));
jest.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => mockState.native, getPlatform: () => 'android' },
}));
jest.mock('@capacitor/local-notifications', () => ({
  LocalNotifications: { checkPermissions: jest.fn(), requestPermissions: jest.fn() },
}));
jest.mock('@capacitor-firebase/messaging', () => ({
  FirebaseMessaging: { checkPermissions: jest.fn(), requestPermissions: jest.fn() },
}));
jest.mock('@capacitor/preferences', () => ({ Preferences: {} }));

function elements(node) {
  if (!node || typeof node !== 'object') return [];
  return [node, ...[node.props?.children].flat(Infinity).flatMap(elements)];
}

function enable() {
  const tree = SettingsScreen({ navigation: {} });
  const button = elements(tree).find(node => node.type === 'Pressable'
    && elements(node).some(child => child.props?.children === 'settings:enableAction'));
  if (!button) throw new Error('Settings notification enable button is missing');
  return button.props.onPress();
}

beforeEach(() => {
  jest.clearAllMocks();
  mockState.native = true;
  mockState.updates = [];
  FirebaseMessaging.checkPermissions.mockResolvedValue({ receive: 'prompt' });
  FirebaseMessaging.requestPermissions.mockResolvedValue({ receive: 'granted' });
});

test('a Capacitor phone reaches native permission despite React Native Web', async () => {
  await enable();
  expect(FirebaseMessaging.requestPermissions).toHaveBeenCalledTimes(1);
  expect(mockState.updates).not.toContainEqual(expect.objectContaining({ body: expect.any(String) }));
});

test('a browser cannot request native notification permission', async () => {
  mockState.native = false;
  await enable();
  expect(FirebaseMessaging.checkPermissions).not.toHaveBeenCalled();
  expect(FirebaseMessaging.requestPermissions).not.toHaveBeenCalled();
  expect(mockState.updates).toContainEqual({ title: 'notifications:mobileOnlyTitle', body: 'notifications:mobileOnlyBody' });
});
