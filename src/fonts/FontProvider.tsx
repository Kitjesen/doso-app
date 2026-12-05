import { useEffect, useState, type PropsWithChildren } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { useFonts } from 'expo-font';
import { Feather, Ionicons } from '@expo/vector-icons';
import { ProductFontContext } from './home';

const FONT_SOURCES = Platform.OS === 'ios'
  ? {
      ...Feather.font,
      ...Ionicons.font,
    }
  : {
      ...Feather.font,
      ...Ionicons.font,
      HomeRegular: require('../../assets/fonts/MiSans-Regular.otf'),
      HomeMedium: require('../../assets/fonts/MiSans-Medium.otf'),
      HomeSemibold: require('../../assets/fonts/MiSans-Demibold.otf'),
      HomeBold: require('../../assets/fonts/MiSans-Bold.otf'),
    };

export function FontProvider({ children }: PropsWithChildren) {
  const [loaded] = useFonts(FONT_SOURCES);
  const [webReady, setWebReady] = useState<boolean>(Platform.OS !== 'web');
  useEffect(() => {
    if (!loaded || Platform.OS !== 'web') return;
    let active = true;
    // Expo can report a registered CSS face before the browser has loaded its glyphs.
    void Promise.all(['HomeRegular', 'HomeMedium', 'HomeSemibold', 'HomeBold'].map(face => document.fonts.load(`16px ${face}`, '设备 DOSO 123')))
      .then(() => { if (active) setWebReady(true); }, () => { if (active) setWebReady(false); });
    return () => { active = false; };
  }, [loaded]);
  return (
    <ProductFontContext.Provider value={Platform.OS !== 'ios' && loaded && webReady}>
      <View collapsable={false} testID="app-font-system" style={styles.root}>
        {children}
      </View>
    </ProductFontContext.Provider>
  );
}

const styles = StyleSheet.create({ root: { flex: 1 } });
