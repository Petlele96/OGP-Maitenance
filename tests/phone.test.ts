import { test } from "node:test";
import assert from "node:assert/strict";
import { buildWaMeUrl, toLocalNumber, toWhatsAppNumber } from "../lib/phone";
import { buildBookingMessage, BOOKING_MESSAGE_TEMPLATES } from "../lib/booking-messages";

test("local number 0731234567 becomes 27731234567", () => {
  assert.equal(toWhatsAppNumber("0731234567"), "27731234567");
});

test("numbers already in international form are kept", () => {
  assert.equal(toWhatsAppNumber("27731234567"), "27731234567");
  assert.equal(toWhatsAppNumber("+27731234567"), "27731234567");
  assert.equal(toWhatsAppNumber("0027731234567"), "27731234567");
});

test("spaces, dashes, dots and brackets are ignored", () => {
  assert.equal(toWhatsAppNumber("073 123 4567"), "27731234567");
  assert.equal(toWhatsAppNumber("073-123-4567"), "27731234567");
  assert.equal(toWhatsAppNumber("(073) 123 4567"), "27731234567");
  assert.equal(toWhatsAppNumber("+27 73 123 4567"), "27731234567");
  assert.equal(toWhatsAppNumber("073.123.4567"), "27731234567");
  assert.equal(toWhatsAppNumber("  0731234567  "), "27731234567");
});

test("the bracketed trunk zero is not dialled: +27 (0)73 123 4567", () => {
  assert.equal(toWhatsAppNumber("+27 (0)73 123 4567"), "27731234567");
});

test("country code followed by the local zero is corrected: 270731234567", () => {
  assert.equal(toWhatsAppNumber("270731234567"), "27731234567");
});

test("the result never has a plus sign or a leading zero", () => {
  for (const input of ["0731234567", "+27731234567", "27731234567", "0027731234567", "082 123 4567"]) {
    const out = toWhatsAppNumber(input);
    assert.ok(out && /^27\d{9}$/.test(out), input);
  }
});

test("other mobile prefixes work (06x, 07x, 08x)", () => {
  assert.equal(toWhatsAppNumber("0611234567"), "27611234567");
  assert.equal(toWhatsAppNumber("0821234567"), "27821234567");
});

test("invalid numbers give null", () => {
  for (const input of ["", "   ", "abc", "073123456", "07312345678", "0123456789", "+1 202 555 0143", "27 73 123 456", "0731234567x", "+27+731234567"]) {
    assert.equal(toWhatsAppNumber(input), null, JSON.stringify(input));
  }
});

test("toLocalNumber gives the stored form", () => {
  assert.equal(toLocalNumber("+27 73 123 4567"), "0731234567");
  assert.equal(toLocalNumber("27731234567"), "0731234567");
  assert.equal(toLocalNumber("0731234567"), "0731234567");
  assert.equal(toLocalNumber("nope"), null);
});

test("buildWaMeUrl uses the international number and encodes the message", () => {
  const url = buildWaMeUrl("0731234567", "Hi Thabo, thanks & welcome: https://x.co/pay/abc?z=1");
  assert.equal(
    url,
    "https://wa.me/27731234567?text=Hi%20Thabo%2C%20thanks%20%26%20welcome%3A%20https%3A%2F%2Fx.co%2Fpay%2Fabc%3Fz%3D1"
  );
  assert.equal(buildWaMeUrl("12345", "x"), null);
});

test("the three message templates", () => {
  assert.equal(
    buildBookingMessage("card", "Thabo Mokoena", "https://yards.ogpservices.co.za/pay/abc"),
    "Hi Thabo, thanks for choosing OGP Services. Your yard is booked and we will confirm your service day shortly. Here is your secure payment link to set up your monthly subscription: https://yards.ogpservices.co.za/pay/abc"
  );
  assert.equal(
    buildBookingMessage("service_day", "Thabo Mokoena", null),
    "Hi Thabo, thanks for choosing OGP Services. Your yard is booked and we will confirm your service day shortly. You will receive your payment link after your first service."
  );
  assert.equal(
    buildBookingMessage("month_end", "Thabo Mokoena", null),
    "Hi Thabo, thanks for choosing OGP Services. Your yard is booked and we will confirm your service day shortly. We will send your payment link on payday at month end."
  );
});

test("only the card template carries a link", () => {
  assert.ok(BOOKING_MESSAGE_TEMPLATES.card.includes("{link}"));
  assert.ok(!BOOKING_MESSAGE_TEMPLATES.service_day.includes("{link}"));
  assert.ok(!BOOKING_MESSAGE_TEMPLATES.month_end.includes("{link}"));
});
