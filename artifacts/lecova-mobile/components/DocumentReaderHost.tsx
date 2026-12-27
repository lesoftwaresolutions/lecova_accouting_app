/**
 * Hidden WebView that runs the LECOVA reader page. It is 1x1 and transparent
 * rather than zero-sized, because some Android versions pause zero-sized
 * WebViews. It may only load the reader's own address.
 */
import React, { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { WebView, type WebViewMessageEvent, type WebViewNavigation } from 'react-native-webview';

// The library's default type argument (undefined) collapses its props to never.
type ReaderView = WebView<Record<never, never>>;

import { connectReader, readerAvailable, readerClient, readerOrigin, readerUrl } from '@/lib/document-reader';

export default function DocumentReaderHost() {
  const ref = useRef<ReaderView>(null);

  useEffect(() => {
    if (!readerAvailable) return;
    connectReader((message) => {
      // Delivered to the page's "message" listeners on window and document.
      ref.current?.postMessage(message);
    });
    return () => {
      connectReader(null);
      readerClient.reset();
    };
  }, []);

  if (!readerAvailable) return null;

  const onMessage = (event: WebViewMessageEvent) => {
    readerClient.handleMessage(event.nativeEvent.data);
  };

  const restart = () => {
    readerClient.reset();
    ref.current?.reload();
  };

  return (
    <View pointerEvents="none" style={styles.host} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <WebView<Record<never, never>>
        ref={ref}
        source={{ uri: readerUrl }}
        originWhitelist={[readerOrigin]}
        onShouldStartLoadWithRequest={(req: WebViewNavigation) => req.url.startsWith(readerOrigin + '/')}
        onMessage={onMessage}
        onContentProcessDidTerminate={restart}
        onRenderProcessGone={() => {
          restart();
          return true;
        }}
        javaScriptEnabled
        domStorageEnabled
        cacheEnabled
        incognito={false}
        allowFileAccess={false}
        allowsLinkPreview={false}
        setSupportMultipleWindows={false}
        mediaPlaybackRequiresUserAction
        style={styles.webview}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  host: { position: 'absolute', width: 1, height: 1, left: 0, bottom: 0, opacity: 0, overflow: 'hidden' },
  webview: { width: 1, height: 1, backgroundColor: 'transparent' },
});
