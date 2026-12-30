/**
 * Redact every secret that must never leave in a text: error messages, the log
 * file, Sentry (URLs, breadcrumb messages). Covers the Riot key plus ALL AI
 * provider keys — including the Gemini key in a `?key=` URL query param. The
 * generic `key=`/`token=` catch-all backstops future params. `own` is the key
 * just used, whatever it looks like.
 */
export function redactSecrets(s: string, own = ""): string {
  const key = own.trim();
  return (key.length >= 6 ? s.split(key).join("***") : s)
    .replace(/RGAPI-[\w-]+/g, "RGAPI-***")
    .replace(/sk-ant-[\w-]+/g, "sk-ant-***")
    .replace(/gsk_[A-Za-z0-9]+/g, "gsk_***")
    .replace(/AIza[\w-]+/g, "AIza-***")
    .replace(/([?&](?:key|token|api[_-]?key)=)[^&\s"']+/gi, "$1***");
}
