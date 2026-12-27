/**
 * Decodes a CSV export. UTF-8 first; some UK bank exports are Latin-1, so if
 * UTF-8 decoding produces replacement characters, Latin-1 is used instead
 * (the same rule as the API server). A leading byte-order mark is removed.
 */
export function decodeCsv(bytes: Uint8Array): string {
  const utf8 = new TextDecoder("utf-8").decode(bytes);
  const text = utf8.includes("\uFFFD") ? latin1(bytes) : utf8;
  return text.replace(/^\uFEFF/, "");
}

function latin1(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 8192) out += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return out;
}
