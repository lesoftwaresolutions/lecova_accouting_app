/**
 * Key/value storage for values larger than one secure-storage entry allows
 * (SecureStore keeps about 2 KB per entry; a Supabase session is bigger).
 * The value is split into numbered pieces. Kept free of React Native imports
 * so it can be tested in Node.
 */
export interface SmallStore {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
}

export const CHUNK_SIZE = 1800;
/** SecureStore keys may only use letters, digits, ".", "-" and "_". */
export const safeKey = (key: string) => key.replace(/[^\w.-]/g, '_');

export function chunkedStorage(store: SmallStore, chunk = CHUNK_SIZE) {
  return {
    async getItem(key: string): Promise<string | null> {
      const k = safeKey(key);
      const count = Number(await store.getItemAsync(`${k}.n`));
      if (!count) return null;
      const parts: string[] = [];
      for (let i = 0; i < count; i++) {
        const part = await store.getItemAsync(`${k}.${i}`);
        if (part === null) return null;
        parts.push(part);
      }
      return parts.join('');
    },
    async setItem(key: string, value: string): Promise<void> {
      const k = safeKey(key);
      const old = Number(await store.getItemAsync(`${k}.n`)) || 0;
      const count = Math.max(1, Math.ceil(value.length / chunk));
      for (let i = 0; i < count; i++) await store.setItemAsync(`${k}.${i}`, value.slice(i * chunk, (i + 1) * chunk));
      await store.setItemAsync(`${k}.n`, String(count));
      for (let i = count; i < old; i++) await store.deleteItemAsync(`${k}.${i}`);
    },
    async removeItem(key: string): Promise<void> {
      const k = safeKey(key);
      const count = Number(await store.getItemAsync(`${k}.n`)) || 0;
      for (let i = 0; i < count; i++) await store.deleteItemAsync(`${k}.${i}`);
      await store.deleteItemAsync(`${k}.n`);
    },
  };
}
