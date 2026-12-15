import assert from "node:assert/strict";
import test from "node:test";
import {
  loadConfig,
  normalizePhone,
  requireAllowedChannelRecipient,
  requireAllowedEmailRecipient,
  requireAllowedRecipient,
  resolveSender,
} from "../dist/config.js";

test("normalizes formatted phone numbers", () => {
  assert.equal(normalizePhone("+52 1 866 147 9075"), "5218661479075");
});

test("loads a sender and comma-separated recipient allowlist", () => {
  const config = loadConfig({
    EASYHOOK_API_KEY: "eh_live_test",
    EASYHOOK_FROM: "+52 1 866 147 9075",
    EASYHOOK_ALLOWED_TO: "+52 1 566 006 9997, 528442461514",
  });
  assert.equal(config.from, "5218661479075");
  assert.equal(config.lockSender, true);
  assert.deepEqual([...config.allowedTo], ["5215660069997", "528442461514"]);
  assert.deepEqual(config.contacts[0], {
    phone: "5215660069997",
    name: "5215660069997",
    description: "",
  });
});

test("loads named contacts and resolves names or formatted phones", () => {
  const config = loadConfig({
    EASYHOOK_API_KEY: "eh_live_test",
    EASYHOOK_FROM: "5218661479075",
    EASYHOOK_CONTACTS: JSON.stringify([
      { phone: "+52 1 566 006 9997", name: "Tram", description: "Test contact" },
    ]),
  });
  assert.deepEqual(config.contacts, [{
    phone: "5215660069997",
    name: "Tram",
    description: "Test contact",
  }]);
  assert.equal(requireAllowedRecipient(config, "tram"), "5215660069997");
  assert.equal(requireAllowedRecipient(config, "+52 1 566 006 9997"), "5215660069997");
});

test("loads an explicit SMS channel for an ambiguous phone number", () => {
  const config = loadConfig({
    EASYHOOK_API_KEY: "eh_test",
    EASYHOOK_FROM: "+1 312 555 0100",
    EASYHOOK_CHANNEL: "sms",
    EASYHOOK_ALLOWED_TO: "+1 312 555 0199",
  });
  assert.equal(config.channel, "sms");
});

test("rejects duplicate contact names", () => {
  assert.throws(() => loadConfig({
    EASYHOOK_API_KEY: "eh_live_test",
    EASYHOOK_FROM: "5218661479075",
    EASYHOOK_CONTACTS: JSON.stringify([
      { phone: "5215660069997", name: "Tram", description: "" },
      { phone: "528442461514", name: "tram", description: "" },
    ]),
  }), /Duplicate EASYHOOK_CONTACTS name/);
});

test("rejects recipients outside the allowlist", () => {
  const config = loadConfig({
    EASYHOOK_API_KEY: "eh_live_test",
    EASYHOOK_FROM: "5218661479075",
    EASYHOOK_ALLOWED_TO: "5215660069997",
  });
  assert.throws(() => requireAllowedRecipient(config, "528442461514"), /recipient_not_allowed/);
});

test("accepts formatted forms of an allowlisted recipient", () => {
  const config = loadConfig({
    EASYHOOK_API_KEY: "eh_live_test",
    EASYHOOK_FROM: "5218661479075",
    EASYHOOK_ALLOWED_TO: "5215660069997",
  });
  assert.equal(requireAllowedRecipient(config, "+52 1 566 006 9997"), "5215660069997");
  assert.throws(() => requireAllowedRecipient(config, "other+52 1 566 006 9997"), /recipient_not_allowed/);
});

test("organization mode accepts international phones and WhatsApp BSUIDs without a contact list", () => {
  const config = loadConfig({
    EASYHOOK_API_KEY: "eh_live_test",
    EASYHOOK_FROM: "5218661479075",
    EASYHOOK_CONTACT_ACCESS: "organization",
  });
  assert.equal(config.contactAccess, "organization");
  assert.equal(config.lockSender, false);
  assert.deepEqual(config.contacts, []);
  assert.equal(requireAllowedRecipient(config, "+52 1 566 006 9997"), "5215660069997");
  assert.equal(requireAllowedRecipient(config, "MX.13491208655302741918"), "MX.13491208655302741918");
  assert.throws(() => requireAllowedRecipient(config, "someone@example.com"), /invalid_recipient/);
  assert.throws(() => requireAllowedRecipient(config, "123"), /invalid_recipient/);
});

test("organization mode still resolves configured names and rejects unknown names", () => {
  const config = loadConfig({
    EASYHOOK_API_KEY: "eh_live_test",
    EASYHOOK_FROM: "5218661479075",
    EASYHOOK_CONTACT_ACCESS: "organization",
    EASYHOOK_CONTACTS: '[{"phone":"5215660069997","name":"Tram","description":"QA"}]',
  });
  assert.equal(requireAllowedRecipient(config, "tram"), "5215660069997");
  assert.throws(() => requireAllowedRecipient(config, "Other Person"), /invalid_recipient/);
});

test("rejects invalid contact access mode", () => {
  assert.throws(() => loadConfig({
    EASYHOOK_API_KEY: "eh_live_test",
    EASYHOOK_FROM: "5218661479075",
    EASYHOOK_CONTACT_ACCESS: "all",
  }), /EASYHOOK_CONTACT_ACCESS must be allowlist or organization/);
});

test("preserves non-phone senders such as email and Telegram handles", () => {
  const gmailConfig = loadConfig({
    EASYHOOK_API_KEY: "eh_live_test",
    EASYHOOK_FROM: "soporte@acme.com",
    EASYHOOK_CONTACT_ACCESS: "organization",
  });
  assert.equal(gmailConfig.from, "soporte@acme.com");
  assert.equal(requireAllowedEmailRecipient(gmailConfig, "Cliente@Example.NET"), "cliente@example.net");

  const tgConfig = loadConfig({
    EASYHOOK_API_KEY: "eh_live_test",
    EASYHOOK_FROM: "@easyhook_bot",
    EASYHOOK_CONTACT_ACCESS: "organization",
  });
  assert.equal(tgConfig.from, "@easyhook_bot");
  assert.equal(requireAllowedChannelRecipient(tgConfig, "question:987654", "mercadolibre", "123456"), "question:987654");
});

test("organization mode allows omitting EASYHOOK_FROM and overriding sender per tool call", () => {
  const config = loadConfig({
    EASYHOOK_API_KEY: "eh_live_test",
    EASYHOOK_CONTACT_ACCESS: "organization",
  });
  assert.equal(config.from, null);
  assert.throws(() => resolveSender(config), /missing_sender/);
  assert.equal(resolveSender(config, "+52 1 866 147 9075"), "5218661479075");

  const locked = loadConfig({
    EASYHOOK_API_KEY: "eh_live_test",
    EASYHOOK_FROM: "5218661479075",
    EASYHOOK_CONTACT_ACCESS: "organization",
    EASYHOOK_LOCK_SENDER: "true",
  });
  assert.equal(locked.lockSender, true);
  assert.equal(resolveSender(locked), "5218661479075");
  assert.throws(() => resolveSender(locked, "5219999999999"), /sender_locked/);
});
