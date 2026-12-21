/**
 * Private document storage.
 *
 * Files are stored under random keys (never the user's filename) and are only
 * ever served back through an authenticated API route. There are no public
 * URLs. When STORAGE_ENCRYPTION_KEY is set (required in production), every
 * file is encrypted with AES-256-GCM before it leaves the API process.
 *
 * Drivers:
 *  - local (default): files on the API server's disk under STORAGE_DIR.
 *    Suitable for development, or a host with a persistent disk.
 *  - s3: any S3-compatible bucket (Cloudflare R2, Backblaze B2, AWS S3...).
 *    Set S3_BUCKET, S3_REGION, S3_ENDPOINT, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY.
 *    The bucket must be PRIVATE. (Implemented but not tested against a live
 *    bucket in this environment.)
 */
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

const MAGIC = Buffer.from("LCV1");

function encryptionKey(): Buffer | null {
  const raw = process.env.STORAGE_ENCRYPTION_KEY;
  if (!raw) return null;
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) throw new Error("STORAGE_ENCRYPTION_KEY must be 32 bytes, base64 encoded");
  return key;
}

export function storageEncryptionEnabled(): boolean {
  return encryptionKey() !== null;
}

function encrypt(data: Buffer): Buffer {
  const key = encryptionKey();
  if (!key) return data;
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([cipher.update(data), cipher.final()]);
  return Buffer.concat([MAGIC, iv, cipher.getAuthTag(), body]);
}

function decrypt(data: Buffer): Buffer {
  if (!data.subarray(0, 4).equals(MAGIC)) return data;
  const key = encryptionKey();
  if (!key) throw new Error("This file is encrypted but STORAGE_ENCRYPTION_KEY is not set");
  const iv = data.subarray(4, 16);
  const tag = data.subarray(16, 32);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data.subarray(32)), decipher.final()]);
}

interface Driver {
  put(key: string, data: Buffer): Promise<void>;
  get(key: string): Promise<Buffer>;
  remove(key: string): Promise<void>;
}

function localDriver(): Driver {
  const root = path.resolve(process.env.STORAGE_DIR ?? path.join(process.cwd(), ".data", "uploads"));
  const resolve = (key: string) => {
    if (!/^[a-z0-9/-]+$/.test(key)) throw new Error("Invalid storage key");
    const full = path.join(root, key);
    if (!full.startsWith(root + path.sep)) throw new Error("Invalid storage key");
    return full;
  };
  return {
    async put(key, data) {
      const full = resolve(key);
      await mkdir(path.dirname(full), { recursive: true, mode: 0o700 });
      await writeFile(full, data, { mode: 0o600 });
    },
    get: (key) => readFile(resolve(key)),
    remove: (key) => rm(resolve(key), { force: true }),
  };
}

function s3Driver(): Driver {
  const bucket = process.env.S3_BUCKET;
  if (!bucket) throw new Error("S3_BUCKET is required when STORAGE_DRIVER=s3");
  let clientPromise: Promise<{ send: (cmd: unknown) => Promise<any>; mod: any }> | null = null;
  const client = () => {
    clientPromise ??= (async () => {
      const mod: any = await import("@aws-sdk/client-s3" as string);
      const c = new mod.S3Client({
        region: process.env.S3_REGION ?? "auto",
        endpoint: process.env.S3_ENDPOINT,
        credentials: {
          accessKeyId: process.env.S3_ACCESS_KEY_ID ?? "",
          secretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? "",
        },
      });
      return { send: (cmd: unknown) => c.send(cmd), mod };
    })();
    return clientPromise;
  };
  return {
    async put(key, data) {
      const { send, mod } = await client();
      await send(new mod.PutObjectCommand({ Bucket: bucket, Key: key, Body: data, ContentType: "application/octet-stream" }));
    },
    async get(key) {
      const { send, mod } = await client();
      const out = await send(new mod.GetObjectCommand({ Bucket: bucket, Key: key }));
      return Buffer.from(await out.Body.transformToByteArray());
    },
    async remove(key) {
      const { send, mod } = await client();
      await send(new mod.DeleteObjectCommand({ Bucket: bucket, Key: key }));
    },
  };
}

let driver: Driver | null = null;
function getDriver(): Driver {
  driver ??= process.env.STORAGE_DRIVER === "s3" ? s3Driver() : localDriver();
  return driver;
}

export async function storeFile(businessId: string, data: Buffer): Promise<{ key: string; encrypted: boolean }> {
  const key = `${businessId}/${randomUUID()}`;
  await getDriver().put(key, encrypt(data));
  return { key, encrypted: storageEncryptionEnabled() };
}

export async function readStoredFile(key: string): Promise<Buffer> {
  return decrypt(await getDriver().get(key));
}

export async function removeStoredFile(key: string): Promise<void> {
  await getDriver().remove(key);
}
