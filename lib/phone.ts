/**
 * South African mobile numbers, in the three shapes people type them: 0731234567, +27731234567, 27731234567
 * (plus spaces, dashes, brackets, "0027" and "+27 (0)73..."). Pure helpers, shared by the manual-booking form and its
 * WhatsApp link. wa.me wants the international form with no plus sign and no leading zero: 27731234567.
 */

// 27 followed by a mobile prefix 6, 7 or 8 and eight more digits - the same numbers the website accepts.
const SA_MOBILE_INTERNATIONAL = /^27[6-8]\d{8}$/;

/** "0731234567" / "+27 73 123 4567" / "27731234567" -> "27731234567", or null if it is not a valid SA mobile number. */
export function toWhatsAppNumber(raw: string): string | null {
  const cleaned = raw
    .trim()
    .replace(/\(0\)/g, "") // "+27 (0)73 ..." - the bracketed 0 is the trunk prefix and is not dialled
    .replace(/[\s\-().]/g, "");
  if (!/^\+?\d+$/.test(cleaned)) return null;

  let digits = cleaned.replace(/^\+/, "");
  if (digits.startsWith("0027")) digits = digits.slice(2);
  else if (digits.startsWith("270")) digits = `27${digits.slice(3)}`; // 270731234567: country code plus the local 0
  else if (digits.startsWith("0")) digits = `27${digits.slice(1)}`;

  return SA_MOBILE_INTERNATIONAL.test(digits) ? digits : null;
}

/** The form the customer table stores (what normalizeCellNumber produces): "0731234567". Null if invalid. */
export function toLocalNumber(raw: string): string | null {
  const international = toWhatsAppNumber(raw);
  return international ? `0${international.slice(2)}` : null;
}

/** https://wa.me/<number>?text=<encoded message>, or null if the number is not valid. */
export function buildWaMeUrl(rawNumber: string, message: string): string | null {
  const international = toWhatsAppNumber(rawNumber);
  return international ? `https://wa.me/${international}?text=${encodeURIComponent(message)}` : null;
}
