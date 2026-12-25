import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'app.subpulse.mobile',
  appName: 'SubPulse',
  webDir: 'dist',
  android: {
    path: '../android',
    backgroundColor: '#0B0D12',
    allowMixedContent: true,
  },
  server: {
    androidScheme: 'http',
    cleartext: true,
  },
  plugins: {
    LocalNotifications: {
      smallIcon: 'ic_stat_subpulse',
      iconColor: '#0A84FF',
      sound: 'default',
    },
    CapacitorSQLite: {
      androidIsEncryption: false,
      androidBiometric: {
        biometricAuth: false,
      },
    },
  },
};

export default config;
