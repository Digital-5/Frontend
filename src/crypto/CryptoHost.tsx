import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { WebView } from 'react-native-webview';
import html from './engine.generated';
import * as engine from './engine';

const MAX_RESTARTS = 3;

// Invisible WebView hosting the crypto engine. Its JavaScript runs in a
// separate renderer with a JIT, so key generation and encryption never block
// the React Native UI thread.
export default function CryptoHost() {
  const [generation, setGeneration] = useState(0);
  const view = useRef<WebView>(null);

  const restart = (reason: string) => {
    engine.detach(reason);
    if (generation >= MAX_RESTARTS) engine.fail(reason);
    else setGeneration((g) => g + 1);
  };

  return (
    <View style={styles.hidden} pointerEvents="none">
      <WebView
        key={generation}
        ref={view}
        source={{ html }}
        originWhitelist={['*']}
        javaScriptEnabled
        cacheEnabled={false}
        incognito
        onMessage={(event) => {
          const data = event.nativeEvent.data;
          if (data === '{"ready":true}') {
            engine.attach((script) => view.current?.injectJavaScript(script));
          } else {
            engine.receive(data);
          }
        }}
        onError={(event) => restart(event.nativeEvent.description)}
        onRenderProcessGone={() => restart('renderer process gone')}
        onContentProcessDidTerminate={() => restart('content process terminated')}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  hidden: { position: 'absolute', width: 1, height: 1, opacity: 0, overflow: 'hidden' },
});
