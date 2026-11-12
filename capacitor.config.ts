/// <reference types="@capacitor/local-notifications" />
/// <reference types="@capacitor-firebase/messaging" />
import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.getpretty.app',
  appName: 'Get Pretty',
  webDir: 'dist',
  experimental: { ios: { spm: { packageOptions: {
    '@capacitor-firebase/messaging': { symlink: true },
  } } } },
  server: {
    androidScheme: 'https',
  },
  plugins: {
    FirebaseMessaging: { presentationOptions: ['alert', 'sound'] },
    Camera: {
      promptLabelHeader: 'Get Pretty needs a photo',
      promptLabelPhoto: 'Choose from photos',
      promptLabelPicture: 'Take a photo',
    },
    LocalNotifications: {
      presentationOptions: ['sound', 'banner', 'list'],
    },
  },
};

export default config;
