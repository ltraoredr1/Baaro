import { isIP } from "node:net";

function validIp(value) {
  const candidate = typeof value === "string" ? value.trim() : "";
  return isIP(candidate) ? candidate : "";
}

/**
 * Les proxys ajoutent l'adresse cliente à la fin de X-Forwarded-For.
 * Ignorer les entrées précédentes : elles peuvent avoir été fournies par l'appelant.
 */
export function getClientIp(headers = {}) {
  const forwarded = headers["x-forwarded-for"];
  const chain = Array.isArray(forwarded)
    ? forwarded.flatMap((value) => String(value).split(","))
    : typeof forwarded === "string"
      ? forwarded.split(",")
      : [];

  for (let index = chain.length - 1; index >= 0; index -= 1) {
    const ip = validIp(chain[index]);
    if (ip) return ip;
  }

  return validIp(headers["x-real-ip"]) || "unknown";
}
