/**
 * Web build of the reader host: a hidden same-origin iframe. Replies are only
 * accepted from that iframe.
 */
import React, { useEffect, useRef, useState } from 'react';

import { connectReader, readerAvailable, readerClient, readerOrigin, readerUrl } from '@/lib/document-reader';

export default function DocumentReaderHost() {
  const ref = useRef<HTMLIFrameElement>(null);
  // The frame is created only after the listener below is attached. In the
  // pre-rendered web export it would otherwise load and announce "ready"
  // before the app was listening, and every read would wait for ever.
  const [listening, setListening] = useState(false);

  useEffect(() => {
    if (!readerAvailable) return;
    const onMessage = (event: MessageEvent) => {
      if (event.source !== ref.current?.contentWindow || event.origin !== readerOrigin) return;
      readerClient.handleMessage(event.data);
    };
    window.addEventListener('message', onMessage);
    connectReader((message) => ref.current?.contentWindow?.postMessage(message, readerOrigin));
    setListening(true);
    return () => {
      setListening(false);
      window.removeEventListener('message', onMessage);
      connectReader(null);
      readerClient.reset();
    };
  }, []);

  if (!readerAvailable || !listening) return null;
  return (
    <iframe
      ref={ref}
      src={readerUrl}
      title="Document reader"
      aria-hidden
      tabIndex={-1}
      style={{ position: 'absolute', width: 1, height: 1, opacity: 0, border: 0, pointerEvents: 'none' }}
    />
  );
}
