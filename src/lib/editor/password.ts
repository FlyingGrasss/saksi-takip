import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

// Only node: imports here, so node:test and scripts/hash-editor-password.mjs
// can load this file directly with type stripping.

export const MIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 256;

// The version fixes the cost parameters, so a malformed env value can never
// request an arbitrary amount of memory. Change them only with a new version.
const VERSION = "scrypt-v1";
const SALT_BYTES = 16;
const KEY_BYTES = 32;
const COST = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };

// 16 bytes = 22 and 32 bytes = 43 base64url characters. No "$": env loaders
// would expand it.
const HASH_PATTERN = /^scrypt-v1\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/;

function derive(password: string, salt: Buffer): Promise<Buffer> {
  // Phones and desktops can encode "ş" or "ğ" differently.
  const normalized = password.normalize("NFKC");

  return new Promise((resolve, reject) => {
    scrypt(normalized, salt, KEY_BYTES, COST, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

function parsePasswordHash(value: string): { salt: Buffer; key: Buffer } | null {
  const match = HASH_PATTERN.exec(value);
  if (!match) return null;

  const salt = Buffer.from(match[1], "base64url");
  const key = Buffer.from(match[2], "base64url");
  if (salt.length !== SALT_BYTES || key.length !== KEY_BYTES) return null;
  return { salt, key };
}

export function isPasswordHash(value: string): boolean {
  return parsePasswordHash(value) !== null;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const key = await derive(password, salt);
  return `${VERSION}.${salt.toString("base64url")}.${key.toString("base64url")}`;
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  const parsed = parsePasswordHash(hash);
  if (!parsed) return false;

  const candidate = await derive(password, parsed.salt);
  return candidate.length === parsed.key.length && timingSafeEqual(candidate, parsed.key);
}

export type PasswordCheck = "valid" | "invalid" | "busy";

/** Rejects work above the limit at once; a queue would let a flood pile up. */
export function createPasswordChecker(limit: number, verify = verifyPassword) {
  let active = 0;

  return async (password: string, hash: string): Promise<PasswordCheck> => {
    if (active >= limit) return "busy";
    active += 1;
    try {
      return (await verify(password, hash)) ? "valid" : "invalid";
    } finally {
      active -= 1;
    }
  };
}

/** Per server instance: each check uses about 32 MB and a libuv thread. */
export const checkPassword = createPasswordChecker(2);
