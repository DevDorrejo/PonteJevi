import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.pontejevi.app',
  appName: 'Ponte Jevi RD',
  webDir: 'www/browser',
  backgroundColor: '#101113',
  plugins: {
    StatusBar: {
      overlaysWebView: false,
      style: 'DARK',
      backgroundColor: '#101113',
    },
  },
};

export default config;
