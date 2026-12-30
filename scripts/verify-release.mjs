// Verify the exact files the release job will upload. Run from the repo root.
import assert from "node:assert/strict";
import { createHash, createPublicKey, verify } from "node:crypto";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

const config = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8"));
const { productName, version } = config;
const root = process.argv[2] ?? "src-tauri/target/release/bundle";
// The updater offers any higher version, a beta too.
assert.match(version, /^\d+\.\d+\.\d+$/, "Only stable versions are released");
assert.equal(process.env.GITHUB_REF_NAME, "v" + version, "Tag must match the Tauri version");
assert.equal(JSON.parse(readFileSync("package.json", "utf8")).version, version);

const base = `${productName}_${version}_x64`;
const exe = `nsis/${base}-setup.exe`;
const files = [exe, exe + ".sig"];
const data = files.map((file) => {
  const bytes = readFileSync(join(root, file));
  assert(bytes.length > 0, "Empty artifact: " + file);
  return bytes;
});

// Tauri's base64-wrapped minisign format: 2-byte algorithm, 8-byte key ID,
// then the Ed25519 public key or signature. ED signs a BLAKE2b-512 digest.
const lines = (encoded) => Buffer.from(encoded.trim(), "base64").toString("utf8").trim().split(/\r?\n/);
const pub = Buffer.from(lines(config.plugins.updater.pubkey)[1], "base64");
const [, signature, comment, globalSignature] = lines(data[1].toString("utf8"));
const sig = Buffer.from(signature, "base64");
assert.equal(pub.length, 42);
assert.equal(sig.length, 74);
assert.equal(sig.toString("ascii", 0, 2), "ED");
assert(pub.subarray(2, 10).equals(sig.subarray(2, 10)), "Wrong signing key");
const key = createPublicKey({ format: "jwk", key: {
  kty: "OKP", crv: "Ed25519", x: pub.subarray(10).toString("base64url"),
} });
const digest = createHash("blake2b512").update(data[0]).digest();
assert(verify(null, digest, key, sig.subarray(10)), "Invalid installer signature");
assert(comment.startsWith("trusted comment: "));
const metadata = comment.slice("trusted comment: ".length);
const message = Buffer.concat([sig.subarray(10), Buffer.from(metadata)]);
assert(verify(null, message, key, Buffer.from(globalSignature, "base64")), "Invalid metadata signature");
assert(metadata.split("\t").includes("file:" + basename(exe)), "Wrong installer name");
assert(metadata.split("\t").includes("version:" + version), "Wrong installer version");

const sums = files.map((file, i) =>
  createHash("sha256").update(data[i]).digest("hex") + "  " + basename(file)
).join("\n") + "\n";
writeFileSync(join(root, "SHA256SUMS.txt"), sums);
console.log(sums);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, "base=" + base + "\n");
