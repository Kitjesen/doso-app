import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

const fixScriptPath = path.join(repoRoot, "iot", "robot-provisioning", "fix-bcm43569-hotspot.sh");
const provisionScriptPath = path.join(repoRoot, "iot", "robot-provisioning", "provision-robot-dog.sh");
const provisioningReadmePath = path.join(repoRoot, "iot", "robot-provisioning", "README.md");
const runbookPath = path.join(repoRoot, "docs", "runbooks", "ROBOT_DOG_STANDARD_PROVISIONING.md");

const fixScript = fs.readFileSync(fixScriptPath, "utf8");
const provisionScript = fs.readFileSync(provisionScriptPath, "utf8");

test("robot-provisioning shell scripts use LF line endings without CRLF", () => {
  assert.equal(fixScript.includes("\r\n"), false, "fix-bcm43569-hotspot.sh must use LF endings");
  assert.equal(provisionScript.includes("\r\n"), false, "provision-robot-dog.sh must use LF endings");
});

test("fix-bcm43569-hotspot.sh builds, strips before signing, and installs paired brcmutil + brcmfmac", () => {
  assert.match(fixScript, /CONFIG_BRCMUTIL=m/);
  assert.match(fixScript, /KBUILD_EXTRA_SYMBOLS="\$src\/brcmutil\/Module\.symvers"/);
  assert.match(fixScript, /CONFIG_BRCMFMAC=m/);
  assert.match(fixScript, /CONFIG_BRCMFMAC_USB=y/);
  assert.match(fixScript, /SDIO_DEVICE_ID_BROADCOM_CYPRESS_89359/);
  assert.match(fixScript, /include\/generated\/utsrelease\.h/);
  assert.match(fixScript, /include\/config\/kernel\.release/);

  const stripIndex = fixScript.indexOf('strip --strip-debug "$util_ko" "$fmac_ko"');
  const signUtilIndex = fixScript.indexOf('"$util_ko"', stripIndex + 1);
  const signFmacIndex = fixScript.indexOf('"$fmac_ko"', stripIndex + 1);
  assert.ok(stripIndex > 0, "must strip debug symbols from compiled modules");
  assert.ok(signUtilIndex > stripIndex, "must sign brcmutil.ko strictly after strip");
  assert.ok(signFmacIndex > stripIndex, "must sign brcmfmac.ko strictly after strip");

  assert.match(fixScript, /scripts\/sign-file" sha512/);
  assert.match(fixScript, /certs\/module_signature\.pem/);
  assert.match(fixScript, /certs\/signing_key\.x509/);
  assert.match(fixScript, /install -m 0644 "\$util_ko" "\$\{updates_dir\}\/brcmutil\.ko"/);
  assert.match(fixScript, /install -m 0644 "\$fmac_ko" "\$\{updates_dir\}\/brcmfmac\.ko"/);
  assert.match(fixScript, /depmod -a "\$krel"/);
});

test("fix-bcm43569-hotspot.sh enforces 5 GHz pure WPA2-CCMP, dnsmasq-base DHCP, and zero hardcoded secrets", () => {
  assert.match(fixScript, /802-11-wireless\.band a/);
  assert.match(fixScript, /802-11-wireless\.powersave 2/);
  assert.match(fixScript, /802-11-wireless-security\.proto rsn/);
  assert.match(fixScript, /802-11-wireless-security\.pairwise ccmp/);
  assert.match(fixScript, /802-11-wireless-security\.group ccmp/);
  assert.match(fixScript, /802-11-wireless-security\.pmf disable/);
  assert.match(fixScript, /ipv4\.method shared/);
  assert.match(fixScript, /ipv4\.never-default yes/);
  assert.match(fixScript, /apt-get install -y --no-install-recommends dnsmasq-base/);
  assert.match(fixScript, /99-doso-wlan1-txpower/);
  assert.doesNotMatch(fixScript, /dosorobotics/i, "must not hardcode any hotspot passphrase");
  assert.doesNotMatch(fixScript, /module\.sig_enforce=0/i, "must never bypass kernel signature enforcement");
});

test("provision-robot-dog.sh delegates BCM43569 fix, ensures dnsmasq-base, and disables PMF", () => {
  assert.match(provisionScript, /--hotspot-conn/);
  assert.match(provisionScript, /DOSO-Hotspot/);
  assert.match(provisionScript, /lsusb -d 0a5c:0bdc/);
  assert.match(provisionScript, /fix-bcm43569-hotspot\.sh/);
  assert.match(provisionScript, /apt-get install -y --no-install-recommends dnsmasq-base/);
  assert.match(provisionScript, /802-11-wireless-security\.proto rsn/);
  assert.match(provisionScript, /802-11-wireless-security\.pairwise ccmp/);
  assert.match(provisionScript, /802-11-wireless-security\.group ccmp/);
  assert.match(provisionScript, /802-11-wireless-security\.pmf disable/);
});

test("fix-bcm43569-hotspot.sh supports C-end DOSO-XXXXXX unambiguous identity, per-device PSK, QR export, and Avahi sync", () => {
  assert.match(fixScript, /--provision-consumer-identity/);
  assert.match(fixScript, /--qr-out/);
  assert.match(fixScript, /--sync-avahi/);
  assert.match(fixScript, /ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"/);
  assert.match(fixScript, /CODE_LEN = 6/);
  assert.match(fixScript, /PSK_LEN = 10/);
  assert.match(fixScript, /\/etc\/doso\/hotspot-identity\.env/);
  assert.match(fixScript, /WIFI:T:WPA;S:/);
  assert.match(fixScript, /<redacted-psk>/);
  assert.match(fixScript, /\/etc\/avahi\/services\/doso-robot\.service/);

  const alphabetMatch = fixScript.match(/ALPHABET = "([^"]+)"/);
  assert.ok(alphabetMatch, "unambiguous alphabet constant must exist");
  const alphabet = alphabetMatch[1];
  for (const ambiguous of ["0", "O", "1", "I", "L"]) {
    assert.equal(alphabet.includes(ambiguous), false, `alphabet must exclude ambiguous char ${ambiguous}`);
  }
});

test("provisioning docs reference fix-bcm43569-hotspot.sh", () => {
  const readme = fs.readFileSync(provisioningReadmePath, "utf8");
  const runbook = fs.readFileSync(runbookPath, "utf8");
  assert.match(readme, /fix-bcm43569-hotspot\.sh/);
  assert.match(runbook, /fix-bcm43569-hotspot\.sh/);
  assert.match(runbook, /dnsmasq-base/);
  assert.match(runbook, /clm_blob/);
  assert.match(runbook, /DOSO-XXXXXX/);
  assert.match(runbook, /--provision-consumer-identity/);
});

test("bash syntax check and CLI flag validation (POSIX environments)", { skip: process.platform === "win32" }, () => {
  for (const script of [fixScriptPath, provisionScriptPath]) {
    const syntax = spawnSync("bash", ["-n", script], { encoding: "utf8" });
    assert.equal(syntax.status, 0, `bash -n failed for ${path.basename(script)}: ${syntax.stderr}`);
  }

  const help = spawnSync("bash", [fixScriptPath, "--help"], { encoding: "utf8" });
  assert.equal(help.status, 0, `--help failed: ${help.stderr}`);
  assert.match(help.stdout, /--check-only/);
  assert.match(help.stdout, /--source-tarball/);
  assert.match(help.stdout, /--provision-consumer-identity/);

  const dryIdentity = spawnSync("bash", [
    fixScriptPath,
    "--dry-run",
    "--skip-driver",
    "--skip-apt",
    "--provision-consumer-identity",
    "--rotate-psk",
    "--identity-file",
    "/tmp/nonexistent-doso-id-test.env",
    "--qr-out",
    "/tmp/nonexistent-doso-qr-test.txt",
  ], { encoding: "utf8" });
  assert.equal(dryIdentity.status, 0, `consumer identity dry-run failed: ${dryIdentity.stderr}`);
  assert.match(dryIdentity.stdout, /SSID=DOSO-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}/);
  assert.match(dryIdentity.stdout, /<redacted-psk>/);

  const badChannel = spawnSync("bash", [fixScriptPath, "--dry-run", "--channel", "6"], { encoding: "utf8" });
  assert.notEqual(badChannel.status, 0, "2.4 GHz channel 6 must be rejected");
  assert.match(badChannel.stderr, /non-DFS 5 GHz channel/);
});
