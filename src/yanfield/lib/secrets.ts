/**
 * Secret-at-rest codec seam.
 *
 * The default codec is the identity: the DSH plugin and the plain standalone
 * server keep storing API keys as-is. The desktop shell installs an OS-bound
 * codec (Electron safeStorage: DPAPI / Keychain / libsecret) before opening
 * the database, so keys are encrypted at rest without changing any API.
 *
 * Encoded values carry a prefix; decoding an unprefixed value returns it
 * unchanged, which keeps legacy plaintext rows readable until their next
 * write re-encodes them.
 */
export interface SecretCodec {
  encode(value: string): string;
  decode(value: string): string;
}

const identity: SecretCodec = {
  encode: (value) => value,
  decode: (value) => value,
};

let codec: SecretCodec = identity;

export function setSecretCodec(next: SecretCodec | null): void {
  codec = next ?? identity;
}

export function encodeSecret(value: string): string {
  return value ? codec.encode(value) : value;
}

export function decodeSecret(value: string): string {
  return value ? codec.decode(value) : value;
}
