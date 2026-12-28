import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.cirrus.weather',
  appName: 'Cirrus',
  webDir: 'dist',
  backgroundColor: '#070d18',
  android: {
    backgroundColor: '#070d18',
    allowMixedContent: false,
    webContentsDebuggingEnabled: false,
  },
  server: {
    androidScheme: 'https',
  },
  plugins: {
    // Built-in Capacitor 9 system-bars handler: keeps content clear of the status
    // bar and gesture bar on Android 15+ edge-to-edge, using env(safe-area-inset-*).
    SystemBars: {
      insetsHandling: 'native',
      style: 'DARK',
      initialViewportFitValueHint: 'cover',
    },
  },
};

export default config;
