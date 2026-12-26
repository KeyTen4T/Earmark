import React from 'react';
import { registerRootComponent } from 'expo';
import App from './App';
import { CrashGuard } from './src/components/CrashScreen';

registerRootComponent(() => React.createElement(CrashGuard, null, React.createElement(App)));
