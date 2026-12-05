import { registerRootComponent } from 'expo';
import * as SplashScreen from 'expo-splash-screen';
import { createElement } from 'react';
import { Platform } from 'react-native';

import './src/services/brainstemWebDevBridge';
import App from './App';
import { FontProvider } from './src/fonts/FontProvider';

if (Platform.OS !== 'web') {
  try {
    SplashScreen.setOptions({ duration: 0, fade: false });
  } catch {
    // Ignore on runtimes where splash exit animation options are unavailable.
  }
}

function Root() {
  return createElement(FontProvider, null, createElement(App));
}

registerRootComponent(Root);
