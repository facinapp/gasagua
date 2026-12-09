import test from "node:test";
import assert from "node:assert/strict";
import {
  resolveTenantId, slugifyTenant, isValidTenantSlug, productFromHost, DEFAULT_TENANT,
} from "./lib/tenancy.ts";

test("tenancy: resolveTenantId usa query, header, env e default", () => {
  assert.equal(resolveTenantId({}), DEFAULT_TENANT);
  assert.equal(resolveTenantId({ env: { FACIN_TENANT_ID: "loja-a" } }), "loja-a");
  assert.equal(resolveTenantId({
    env: { FACIN_TENANT_ID: "loja-a" },
    req: { header: (n) => n === "x-facin-tenant" ? "loja-b" : undefined },
  }), "loja-b");
  assert.equal(resolveTenantId({
    req: {
      header: () => undefined,
      query: (n) => n === "tenant" ? "vitrine-x" : undefined,
    },
  }), "vitrine-x");
  assert.equal(resolveTenantId({
    req: { query: () => "INVALID!" },
    env: { FACIN_TENANT_ID: "ok" },
  }), "ok");
});

test("tenancy: slugify e validação de slug", () => {
  assert.equal(slugifyTenant("Água Rápida"), "agua-rapida");
  assert.equal(slugifyTenant("Gas & Agua!!!"), "gas-agua");
  assert.equal(isValidTenantSlug("agua-rapida"), true);
  assert.equal(isValidTenantSlug("default"), false);
  assert.equal(isValidTenantSlug(""), false);
});

test("tenancy: productFromHost lê gasagua do subdomínio", () => {
  assert.equal(productFromHost("gasagua.facin.app"), "gasagua");
  assert.equal(productFromHost("localhost:5173"), "gasagua");
  assert.equal(productFromHost(undefined), "gasagua");
});
