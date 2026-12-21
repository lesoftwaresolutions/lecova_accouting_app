/**
 * Web build of the reader host: a hidden same-origin iframe. Replies are only
 * accepted from that iframe.
 */
import React, { useEffect, useRef } from 'react';

import { connectReader, readerAvailable, readerClient, readerOrigin, readerUrl } from '@/lib/document-reader';

export default function DocumentReaderHost() {
  const ref = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    if (!readerAvailable) return;
    const onMessage = (event: MessageEvent) => {
      if (event.source !== ref.current?.contentWindow || event.origin !== readerOrigin) return;
      readerClient.handleMessage(event.data);
    };
    window.addEventListener('message', onMessage);
    connectReader((message) => ref.current?.contentWindow?.postMessage(message, readerOrigin));
    return () => {
      window.removeEventListener('message', onMessage);
      connectReader(null);
      readerClient.reset();
    };
  }, []);

  if (!readerAvailable) return null;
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
