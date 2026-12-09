import test from "node:test";
import assert from "node:assert/strict";
import {
  isValidPin, hashPin, verifyPin, signOwnerToken, verifyOwnerToken,
} from "./lib/owner-crypto.ts";

test("owner-crypto: PIN válido 4–8 dígitos", () => {
  assert.equal(isValidPin("1234"), true);
  assert.equal(isValidPin("12345678"), true);
  assert.equal(isValidPin("12"), false);
  assert.equal(isValidPin("abcdef"), false);
});

test("owner-crypto: hash e verificação do PIN", async () => {
  const hash = await hashPin("4321");
  assert.ok(hash.includes("$"));
  assert.equal(await verifyPin("4321", hash), true);
  assert.equal(await verifyPin("0000", hash), false);
});

test("owner-crypto: token HMAC do dono", async () => {
  const secret = "segredo-de-teste-bem-longo";
  const token = await signOwnerToken(secret, "default", 60);
  assert.equal(await verifyOwnerToken(token, secret, "default"), true);
  assert.equal(await verifyOwnerToken(token, secret, "outro"), false);
  assert.equal(await verifyOwnerToken(token, "outro-segredo", "default"), false);
  assert.equal(await verifyOwnerToken("a.b.c", secret, "default"), false);
});
