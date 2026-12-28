import React from 'react';
import { AppRegistry, Platform } from 'react-native';
import { registerRootComponent } from 'expo';
import App from './App';
import { CrashGuard } from './src/components/CrashScreen';
import { DOWNLOADS_TASK, READY_TASK } from './src/background';
import { runDownloads } from './src/downloads';
import { checkReady } from './src/ready-source';

registerRootComponent(() => React.createElement(CrashGuard, null, React.createElement(App)));

// Run by Android, also while the app is closed (EarmarkJob.kt).
if (Platform.OS === 'android') {
  AppRegistry.registerHeadlessTask(DOWNLOADS_TASK, () => runDownloads);
  AppRegistry.registerHeadlessTask(READY_TASK, () => checkReady);
}
