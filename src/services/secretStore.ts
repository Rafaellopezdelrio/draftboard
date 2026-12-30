// At-rest encryption of saved keys (Windows DPAPI). On disk a secret is
// stored as "dpapi:<base64>", decryptable only by this Windows user on this
// machine. Plaintext values from older versions still load, and callers
// re-encrypt them right away (isPlaintextSecret) instead of waiting for the
// player to save again — before 0.6.4 they could stay readable for ever.

import { invoke } from "@tauri-apps/api/core";
import { i18n } from "../i18n";
import { redactSecrets } from "./redact";

const DPAPI_PREFIX = "dpapi:";

/** Throws when Windows can't encrypt it: the caller must write nothing. The
 * error says why without repeating the key. */
export async function protectSecret(plaintext: string): Promise<string> {
  const blob = await invoke<string>("dpapi_protect", { plaintext }).catch((e: unknown) => {
    // eslint-disable-next-line no-console
    console.warn("[secrets] dpapi_protect failed, key not saved:", redactSecrets(String(e), plaintext));
    return "";
  });
  if (!blob) throw new Error(i18n.t("serviceErrors.keyNotProtected"));
  return DPAPI_PREFIX + blob;
}

export async function unprotectSecret(stored: string): Promise<string> {
  if (!stored.startsWith(DPAPI_PREFIX)) return stored; // legacy plaintext
  try {
    return await invoke<string>("dpapi_unprotect", {
      ciphertextB64: stored.slice(DPAPI_PREFIX.length),
    });
  } catch (e) {
    // Fail closed on decryption: an undecryptable blob (user profile change,
    // tampering) yields an empty key — the UI simply asks for the key again.
    // eslint-disable-next-line no-console
    console.warn("[secrets] dpapi_unprotect failed — key reset:", e);
    return "";
  }
}

/** A non-empty value saved before encryption existed. */
export function isPlaintextSecret(stored: string): boolean {
  return stored !== "" && !stored.startsWith(DPAPI_PREFIX);
}
