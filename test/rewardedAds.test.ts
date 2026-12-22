/** Rewarded ads: tokens, Google's signed callback, once-a-day bonus. */
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "crypto";
import { MemoryStore } from "../server/db";
import {
  AD_REWARD_SCANS,
  adBonusToday,
  grantReward,
  issueRewardToken,
  parseVerifierKeys,
  verifyCallbackQuery,
  _setVerifierKeysForTests,
} from "../server/rewardedAds";

const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });

function signedQuery(params: Record<string, string>, keyId = "123") {
  const msg = new URLSearchParams(params).toString();
  const sig = crypto.sign("sha256", Buffer.from(msg), privateKey).toString("base64url");
  return `${msg}&signature=${sig}&key_id=${keyId}`;
}

test("verifies Google's ECDSA signature and rejects tampering or unknown keys", async () => {
  const keys = parseVerifierKeys({ keys: [{ keyId: 123, pem: publicKey.export({ type: "spki", format: "pem" }) }] });
  _setVerifierKeysForTests(keys);
  try {
    const q = signedQuery({ ad_network: "5450213213286189855", ad_unit: "1484216754", custom_data: "tok", reward_amount: "3", reward_item: "scans", timestamp: "1", transaction_id: "tx1" });
    assert.equal(await verifyCallbackQuery(q), true);
    assert.equal(await verifyCallbackQuery(q.replace("reward_amount=3", "reward_amount=9")), false);
    assert.equal(await verifyCallbackQuery(q.replace("key_id=123", "key_id=999")), false);
    assert.equal(await verifyCallbackQuery("custom_data=tok"), false);
  } finally {
    _setVerifierKeysForTests(null);
  }
});

test("one reward a day per device or account, each token and transaction used once", async () => {
  const db = new MemoryStore();
  const owner = { device: "dev1", user: "u1" };
  const day = "2026-12-22";
  assert.equal(await adBonusToday(db, owner, day), 0);
  const t1 = await issueRewardToken(db, owner, day);
  assert.ok(t1);
  assert.equal(await grantReward(db, "nope", "txA"), "unknown");
  assert.equal(await grantReward(db, t1!, "txA"), "granted");
  assert.equal(await grantReward(db, t1!, "txA"), "duplicate");
  assert.equal(await adBonusToday(db, owner, day), AD_REWARD_SCANS);
  assert.equal(await adBonusToday(db, { device: "dev1" }, day), AD_REWARD_SCANS, "same device without sign-in");
  assert.equal(await adBonusToday(db, { user: "u1" }, day), AD_REWARD_SCANS, "same account on another device");
  assert.equal(await issueRewardToken(db, owner, day), null, "capped for today");
  assert.equal(await issueRewardToken(db, { device: "dev1" }, day), null);
  assert.ok(await issueRewardToken(db, owner, "2026-12-23"), "resets tomorrow");
  assert.equal(await issueRewardToken(db, {}, day), null);
});
