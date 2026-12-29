// What the self-hosted server's email_validator says of an address, for all that people mistype. The
// rare forms it takes and we do not (a quoted name before the @-sign) are refused as wrong characters.

/** Why it is not an address, or null; the order is the library's. */
function problem(local: string, domain: string): string | null {
  if (!local) return "There must be something before the @-sign.";
  const localWrong = others(local, /[a-zA-Z0-9_!#$%&'*+\-/=?^`{|}~.\u0080-\u{10ffff}]/u);
  if (localWrong) return `The email address contains invalid characters before the @-sign: ${localWrong}.`;
  const localDots = dots(local, "An email address cannot start with a {}.", "An email address cannot have a {} immediately before the @-sign.");
  if (localDots) return localDots;
  if (!domain) return "There must be something after the @-sign.";
  const domainWrong = others(domain, /[a-zA-Z0-9\-.\u0080-\u{10ffff}]/u);
  if (domainWrong) return `The part after the @-sign contains invalid characters: ${domainWrong}.`;
  const domainDots = dots(domain, "An email address cannot have a {} immediately after the @-sign.", "An email address cannot end with a {}.", true);
  if (domainDots) return domainDots;
  if (domain.length > 253) return `The email address is too long after the @-sign (${count(domain.length - 253)} too many).`;
  const long = Math.max(...domain.split(".").map((label) => label.length)) - 63;
  if (long > 0) return `After the @-sign, periods cannot be separated by so many characters (${count(long)} too many).`;
  if (!domain.includes(".")) return "The part after the @-sign is not valid. It should have a period.";
  if (!/[A-Za-z\u0080-\u{10ffff}]$/u.test(domain) && !/\.xn--[a-z0-9-]+$/i.test(domain)) {
    return "The part after the @-sign is not valid. It is not within a valid top-level domain.";
  }
  return SPECIAL.test(domain) ? "The part after the @-sign is a special-use or reserved name that cannot be used with email." : null;
}

const SPECIAL = /\.(arpa|invalid|local|localhost|onion|test)$/i;
const count = (n: number) => `${n} character${n === 1 ? "" : "s"}`;

function shown(char: string): string {
  if (char === "\\") return '"\\"';
  if (/[\p{L}\p{N}\p{P}\p{S}]/u.test(char)) return char === "'" ? `"'"` : `'${char}'`;
  return char === " " ? "SPACE" : `U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`;
}

function others(text: string, allowed: RegExp): string {
  return [...new Set([...text].filter((char) => !allowed.test(char)).map(shown))].sort().join(", ");
}

function dots(text: string, start: string, end: string, host = false): string | null {
  if (text.endsWith(".")) return end.replace("{}", "period");
  if (text.startsWith(".")) return start.replace("{}", "period");
  if (text.includes("..")) return "An email address cannot have two periods in a row.";
  if (!host) return null;
  if (text.endsWith("-")) return end.replace("{}", "hyphen");
  if (text.startsWith("-")) return start.replace("{}", "hyphen");
  return text.includes(".-") || text.includes("-.") ? "An email address cannot have a period and a hyphen next to each other." : null;
}

export function readEmail(value: string): { email: string } | { reason: string } {
  if (value.length > 2048) return { reason: "Length must not exceed 2048 characters" };
  const text = value.trim();
  const at = text.indexOf("@");
  if (at < 0) return { reason: "An email address must have an @-sign." };
  const local = text.slice(0, at), domain = text.slice(at + 1);
  const reason = problem(local, domain);
  return reason ? { reason } : { email: `${local}@${domain.normalize("NFC").toLowerCase()}` };
}
