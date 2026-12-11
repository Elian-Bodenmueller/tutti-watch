import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import readline from "node:readline/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { stdin as input, stdout as output } from "node:process";

const CONFIG_PATH = resolve("config.json");
const DEFAULT_CONFIG = {
  searchUrl: process.env.TUTTI_SEARCH_URL || "",
  keyword: process.env.TUTTI_KEYWORD || "e-bike",
  trustSearchResults: true,
  keywordAliases: ["e-bike", "e bike", "e-bike", "elektrovelo", "elektrofahrrad", "e-city bike"],
  requiredUrlIncludes: ["/sport-outdoor/velos/"],
  excludedWords: [],
  maxPriceChf: Number(process.env.MAX_PRICE_CHF || 50),
  askProblemsAboveChf: Number(process.env.ASK_PROBLEMS_ABOVE_CHF || 30),
  intervalSeconds: Number(process.env.CHECK_INTERVAL_SECONDS || 60),
  showAllSearchResults: process.env.SHOW_ALL_SEARCH_RESULTS === "true",
  freePriceWords: ["gratis", "kostenlos", "zu verschenken"],
  seenFile: ".seen-listings.json",
  messageBase: "Guten Tag, ich bin an dem Velo interessiert und waere bereit es abzuholen.",
  problemQuestion: "Gibt es irgendwelche Probleme damit?",
  discordWebhookUrl: process.env.DISCORD_WEBHOOK_URL || ""
};

const args = new Set(process.argv.slice(2));

async function main() {
  if (args.has("--dry-build")) {
    console.log("Build check OK");
    return;
  }

  const config = await prepareConfig();
  if (!config.searchUrl) {
    throw new Error("Bitte eine tutti.ch Such-URL eintragen.");
  }

  if (args.has("--once")) {
    await checkOnce(config);
    return;
  }

  console.log(`\nStarte Loop: alle ${config.intervalSeconds} Sekunden. Stoppen mit Ctrl+C.`);
  while (true) {
    try {
      await checkOnce(config);
    } catch (error) {
      console.error(`[${new Date().toLocaleTimeString("de-CH")}] ${error.message}`);
    }
    console.log(`[${new Date().toLocaleTimeString("de-CH")}] Naechste Pruefung in ${config.intervalSeconds} Sekunden.`);
    await sleep(config.intervalSeconds * 1000);
  }
}

process.on("unhandledRejection", (error) => {
  console.error(error?.message || String(error));
});

process.on("SIGINT", () => {
  console.log("\nGestoppt.");
  process.exit(0);
});

async function prepareConfig() {
  const loaded = loadConfig();
  if (args.has("--no-prompt") || !input.isTTY) return loaded;

  console.log("Einstellungen laden");
  const hasConfig = existsSync(CONFIG_PATH);
  console.log(hasConfig
    ? "Vorhandene config.json gefunden."
    : "Noch keine config.json gefunden, ich erstelle eine.");

  const rl = readline.createInterface({ input, output });
  try {
    if (hasConfig) {
      printConfigSummary(loaded);
      const keep = await rl.question("Alte Einstellungen uebernehmen? [J/n] ");
      if (!isNo(keep)) {
        saveConfig(loaded);
        return loaded;
      }
    }

    const next = await editConfig(rl, loaded);
    saveConfig(next);
    console.log("Einstellungen gespeichert.");
    return next;
  } finally {
    rl.close();
  }
}

async function editConfig(rl, loaded) {
  const next = { ...loaded };
  next.searchUrl = await askString(rl, "1. Tutti-URL nach deiner Suche im Browser kopieren", next.searchUrl);
  next.trustSearchResults = await askBoolean(rl, "2. Tutti-Suchergebnisse direkt verwenden", next.trustSearchResults ?? true);
  if (!next.trustSearchResults) {
    next.keyword = await askString(rl, "2a. Falls nicht: Wort, das im Inserat vorkommen muss", next.keyword);
    next.keywordAliases = await askList(rl, "2b. Weitere Woerter, die auch zaehlen", next.keywordAliases);
  }
  next.requiredUrlIncludes = await askList(rl, "3. Nur diese Kategorie/Link-Teile erlauben", next.requiredUrlIncludes);
  next.excludedWords = await askList(rl, "4. Optionale Ausschlusswoerter leer lassen, wenn egal", next.excludedWords);
  next.maxPriceChf = await askNumber(rl, "5. Nur Angebote bis CHF", next.maxPriceChf);
  next.askProblemsAboveChf = await askNumber(rl, "6. Zusatzfrage ab CHF", next.askProblemsAboveChf);
  next.intervalSeconds = await askNumber(rl, "7. Alle wie viele Sekunden pruefen", next.intervalSeconds);
  next.showAllSearchResults = await askBoolean(rl, "8. Verifikationsmodus: alle Suchresultate anzeigen", next.showAllSearchResults);
  next.freePriceWords = await askList(rl, "9. Woerter fuer gratis", next.freePriceWords);
  next.seenFile = await askString(rl, "10. Merkliste-Datei fuer bereits gesehene Inserate", next.seenFile);
  next.messageBase = await askString(rl, "11. Basis-Nachricht", next.messageBase);
  next.problemQuestion = await askString(rl, "12. Zusatzfrage bei hoeherem Preis", next.problemQuestion);
  return next;
}

function printConfigSummary(config) {
  console.log("");
  console.log("Aktuelle Einstellungen:");
  console.log(`- Tutti-Suchergebnisse direkt verwenden: ${(config.trustSearchResults ?? true) ? "ja" : "nein"}`);
  console.log(`- Preis: bis ${config.maxPriceChf} CHF`);
  console.log(`- Muss im Link enthalten: ${config.requiredUrlIncludes?.join(", ") || "(egal)"}`);
  console.log(`- Optionale Ausschlusswoerter: ${config.excludedWords?.join(", ") || "(keine)"}`);
  console.log(`- Zusatzfrage: ab ${config.askProblemsAboveChf} CHF`);
  console.log(`- Intervall: alle ${config.intervalSeconds} Sekunden`);
  console.log(`- Verifikationsmodus: ${config.showAllSearchResults ? "ein" : "aus"}`);
  console.log(`- URL: ${config.searchUrl || "(leer)"}`);
  console.log("");
}

function loadConfig() {
  if (!existsSync(CONFIG_PATH)) return DEFAULT_CONFIG;
  return { ...DEFAULT_CONFIG, ...JSON.parse(readFileSync(CONFIG_PATH, "utf8")) };
}

function saveConfig(config) {
  writeFileSync(CONFIG_PATH, `${JSON.stringify(config, null, 2)}\n`);
}

async function askString(rl, label, current) {
  const answer = await rl.question(`${label} [${current}]: `);
  return answer.trim() || current;
}

async function askNumber(rl, label, current) {
  const answer = await rl.question(`${label} [${current}]: `);
  if (!answer.trim()) return current;
  const parsed = Number(answer.replace(",", "."));
  if (!Number.isFinite(parsed) || parsed <= 0) {
    console.log("Bitte eine positive Zahl eingeben. Ich behalte den alten Wert.");
    return current;
  }
  return parsed;
}

async function askList(rl, label, current) {
  const answer = await rl.question(`${label} komma-getrennt [${current.join(", ")}]: `);
  return answer.trim()
    ? answer.split(",").map((item) => item.trim()).filter(Boolean)
    : current;
}

async function askBoolean(rl, label, current) {
  const answer = await rl.question(`${label} [${current ? "J" : "n"}]: `);
  if (!answer.trim()) return current;
  return !isNo(answer);
}

function isNo(answer) {
  return ["n", "no", "nein"].includes(answer.trim().toLowerCase());
}

async function checkOnce(config) {
  const timestamp = new Date().toLocaleTimeString("de-CH");
  const html = await fetchHtml(config.searchUrl);
  const pageMeta = getPageMeta(html, config.searchUrl);
  warnIfSearchLooksWrong(pageMeta, config);
  const listings = extractListings(html, config.searchUrl, config);
  if (config.showAllSearchResults || args.has("--show-all")) {
    printAllSearchResults(listings, config, timestamp);
  }

  const matches = listings
    .filter((listing) => isRelevant(listing, config))
    .filter((listing) => listing.priceChf <= config.maxPriceChf);

  const seen = loadSeen(config.seenFile);
  const fresh = matches.filter((listing) => !seen.has(listing.id));

  if (fresh.length === 0) {
    console.log(`[${timestamp}] Keine neuen passenden Angebote gefunden.`);
    return;
  }

  console.log(`[${timestamp}] ${fresh.length} neue passende Angebote gefunden.`);
  for (const listing of fresh) {
    console.log(formatListing(listing, config));
    seen.add(listing.id);
  }

  if (config.discordWebhookUrl) {
    await sendDiscordNotifications(fresh, config);
    console.log(`[${timestamp}] Discord-Benachrichtigungen gesendet.`);
  }

  saveSeen(config.seenFile, seen);
}

function printAllSearchResults(listings, config, timestamp) {
  const rows = listings.map((listing, index) => {
    const relevance = getRelevance(listing, config);
    const relevant = relevance.ok;
    const cheapEnough = listing.priceChf <= config.maxPriceChf;
    const status = relevant && cheapEnough ? "OK" : "SKIP";
    const reason = !relevant
      ? relevance.reason
      : cheapEnough
        ? "passt"
        : `zu teuer, max. ${config.maxPriceChf} CHF`;
    return { index: index + 1, listing, status, reason };
  });

  const okCount = rows.filter((row) => row.status === "OK").length;
  console.log("");
  console.log(`[${timestamp}] Verifikation: ${listings.length} geladene Angebote, ${okCount} passend`);
  console.log(`Filter: bis ${config.maxPriceChf} CHF | Kategorie: ${formatList(config.requiredUrlIncludes)}`);
  console.log("");

  for (const row of rows) {
    const prefix = `${String(row.index).padStart(2, "0")}. ${row.status.padEnd(4)} ${row.listing.priceLabel.padEnd(16)} ${row.reason}`;
    console.log(prefix);
    console.log(`    ${row.listing.title}`);
    console.log(`    ${row.listing.url}`);
  }
}

function formatList(items) {
  return items?.length ? items.join(", ") : "egal";
}

async function fetchHtml(url) {
  const response = await fetch(url, {
    headers: {
      "accept": "text/html,application/xhtml+xml",
      "accept-language": "de-CH,de;q=0.9,en;q=0.8",
      "user-agent": "Mozilla/5.0 tutti-ebike-watch/1.0"
    }
  });

  if (!response.ok) {
    throw new Error(`Tutti konnte nicht gelesen werden: HTTP ${response.status}`);
  }

  return response.text();
}

function extractListings(html, baseUrl, config) {
  const fromNextData = extractNextDataListings(html, baseUrl, config);
  if (fromNextData.length > 0) return dedupeListings(fromNextData);

  const fromJsonLd = extractJsonLdListings(html, baseUrl, config);
  if (fromJsonLd.length > 0) return dedupeListings(fromJsonLd);
  return dedupeListings(extractAnchorListings(html, baseUrl, config));
}

function getPageMeta(html, searchUrl) {
  const nextData = readNextData(html);
  const searchState = nextData?.props?.pageProps?.initialReduxState?.searchResultPage;
  const title = decodeEntities(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "");
  return {
    title: title.replace(/\s+/g, " ").trim(),
    query: searchState?.query ?? null,
    totalItemCount: searchState?.totalItemCount ?? null,
    searchToken: searchState?.searchToken ?? null,
    requestedTokenText: decodeSearchTokenFromUrl(searchUrl)
  };
}

function warnIfSearchLooksWrong(pageMeta, config) {
  if (!pageMeta.query && pageMeta.totalItemCount > 100000) {
    console.log("");
    console.log("Hinweis: Die geladene tutti-Seite sieht nach 'Alle Kategorien' aus, nicht nach einer e-bike-Suche.");
    console.log(`Seitentitel: ${pageMeta.title}`);
    if (pageMeta.requestedTokenText) {
      console.log(`Der Such-Token in deiner URL sieht aus wie: '${pageMeta.requestedTokenText}'.`);
    }
    console.log("Bitte in tutti wirklich nach dem Suchwort suchen und danach die URL erneut in config.json speichern.");
    return;
  }

  if (!(config.trustSearchResults ?? true) && pageMeta.query && pageMeta.query.toLowerCase() !== config.keyword.toLowerCase()) {
    console.log("");
    console.log(`Hinweis: Die URL sucht nach '${pageMeta.query}', deine Konfiguration filtert aber nach '${config.keyword}'.`);
  }
}

function extractNextDataListings(html, baseUrl, config) {
  const nextData = readNextData(html);
  const queries = nextData?.props?.pageProps?.dehydratedState?.queries || [];
  const listings = [];

  for (const query of queries) {
    const edges = query?.state?.data?.listings?.edges || [];
    for (const edge of edges) {
      const node = edge?.node;
      if (!node?.listingID || !node?.title) continue;
      const slug = node.seoInformation?.deSlug;
      listings.push(normalizeListing({
        title: node.title,
        url: slug
          ? new URL(`/de/vi/${slug}/${node.listingID}`, baseUrl).href
          : new URL(`/de/vi/${node.listingID}`, baseUrl).href,
        priceText: node.formattedPrice || "",
        body: node.body || ""
      }, config));
    }
  }

  return listings;
}

function readNextData(html) {
  const match = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
  if (!match) return null;
  try {
    return JSON.parse(decodeEntities(match[1]));
  } catch {
    return null;
  }
}

function extractJsonLdListings(html, baseUrl, config) {
  const scripts = [...html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  const listings = [];

  for (const [, rawJson] of scripts) {
    try {
      const parsed = JSON.parse(decodeEntities(rawJson.trim()));
      collectJsonListings(parsed, baseUrl, config, listings);
    } catch {
      continue;
    }
  }

  return listings;
}

function collectJsonListings(value, baseUrl, config, listings) {
  if (Array.isArray(value)) {
    value.forEach((item) => collectJsonListings(item, baseUrl, config, listings));
    return;
  }

  if (!value || typeof value !== "object") return;

  const item = value.item || value;
  const title = item.name || item.title;
  const url = item.url || item["@id"];
  const price = item.offers?.price ?? item.price;

  if (title && url) {
    listings.push(normalizeListing({
      title,
      url: new URL(url, baseUrl).href,
        priceText: price == null ? "" : String(price),
        body: item.description || item.body || ""
    }, config));
  }

  Object.values(value).forEach((child) => collectJsonListings(child, baseUrl, config, listings));
}

function extractAnchorListings(html, baseUrl, config) {
  const anchors = [...html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)];
  return anchors
    .map(([, href, inner]) => {
      const text = stripTags(inner);
      return normalizeListing({
        title: text.split(/\s{2,}|\n/).map((part) => part.trim()).find(Boolean) || "Ohne Titel",
        url: new URL(href, baseUrl).href,
        priceText: text,
        body: text
      }, config);
    })
    .filter((listing) => listing.url.includes("tutti.ch") && listing.title.length > 3);
}

function normalizeListing({ title, url, priceText, body = "" }, config) {
  const priceChf = parsePrice(priceText, config);
  return {
    id: stableId(url),
    title: decodeEntities(title).replace(/\s+/g, " ").trim(),
    body: decodeEntities(body).replace(/\s+/g, " ").trim(),
    url,
    priceChf,
    priceLabel: priceChf === 0 ? "gratis" : Number.isFinite(priceChf) ? `${priceChf} CHF` : "Preis unbekannt"
  };
}

function parsePrice(text, config) {
  const normalized = decodeEntities(String(text)).toLowerCase();
  if (config.freePriceWords.some((word) => normalized.includes(word.toLowerCase()))) return 0;

  const match = normalized.match(/(?:chf|fr\.?)?\s*(\d{1,3}(?:['’\s]\d{3})+|\d{1,6})(?:[.,]\d{1,2})?\s*(?:chf|fr\.?)?|-+\s*(\d{1,3}(?:['’\s]\d{3})+|\d{1,6})(?:[.,]\d{1,2})?/i);
  const raw = match?.[1] || match?.[2];
  return raw ? Number(raw.replace(/['’\s]/g, "")) : Number.POSITIVE_INFINITY;
}

function isRelevant(listing, config) {
  return getRelevance(listing, config).ok;
}

function getRelevance(listing, config) {
  const haystack = `${listing.title} ${listing.body} ${listing.url}`.toLowerCase();
  const requiredUrlIncludes = config.requiredUrlIncludes || [];
  if (requiredUrlIncludes.length > 0 && !requiredUrlIncludes.some((part) => listing.url.toLowerCase().includes(part.toLowerCase()))) {
    return { ok: false, reason: "falsche Kategorie" };
  }

  if (listing.priceChf === 0) {
    return { ok: true, reason: "gratis" };
  }

  const excludedWords = config.excludedWords || [];
  const excluded = excludedWords.find((word) => haystack.includes(word.toLowerCase()));
  if (excluded) return { ok: false, reason: `optional ausgeschlossen wegen '${excluded}'` };

  if (!(config.trustSearchResults ?? true)) {
    const aliases = [config.keyword, ...(config.keywordAliases || [])]
      .filter(Boolean)
      .flatMap((word) => [word.toLowerCase(), word.toLowerCase().replace("-", " ")]);
    if (!aliases.some((word) => haystack.includes(word))) {
      return { ok: false, reason: "Suchwort nicht erkannt" };
    }
  }

  return { ok: true, reason: "passt" };
}

function formatListing(listing, config) {
  return [
    "",
    `Neu: ${listing.title}`,
    `Preis: ${listing.priceLabel}`,
    `Link: ${listing.url}`,
    "Nachrichtenvorschlag:",
    draftMessage(listing, config)
  ].join("\n");
}

function draftMessage(listing, config) {
  if (listing.priceChf > config.askProblemsAboveChf) {
    return `${config.messageBase} ${config.problemQuestion}`;
  }
  return config.messageBase;
}

async function sendDiscordNotifications(listings, config) {
  for (const listing of listings) {
    const response = await fetch(config.discordWebhookUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        username: "tutti e-bike watch",
        embeds: [{
          title: listing.title,
          url: listing.url,
          color: listing.priceChf === 0 ? 0x2ecc71 : 0x3498db,
          fields: [
            { name: "Preis", value: listing.priceLabel, inline: true },
            { name: "Nachricht", value: draftMessage(listing, config).slice(0, 1000), inline: false }
          ]
        }]
      })
    });

    if (!response.ok) throw new Error(`Discord Webhook Fehler: HTTP ${response.status}`);
  }
}

function loadSeen(file) {
  const path = resolve(file);
  if (!existsSync(path)) return new Set();
  return new Set(JSON.parse(readFileSync(path, "utf8")));
}

function saveSeen(file, seen) {
  writeFileSync(resolve(file), JSON.stringify([...seen], null, 2));
}

function dedupeListings(listings) {
  return [...new Map(listings.map((listing) => [listing.id, listing])).values()];
}

function stableId(url) {
  return url.split("?")[0].replace(/\/$/, "");
}

function stripTags(html) {
  return decodeEntities(html.replace(/<[^>]+>/g, " "));
}

function decodeEntities(text) {
  return String(text)
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, decimal) => String.fromCharCode(Number.parseInt(decimal, 10)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function decodeSearchTokenFromUrl(searchUrl) {
  const token = String(searchUrl).match(/\/q\/suche\/([^/?#]+)/)?.[1];
  if (!token) return "";
  try {
    const decoded = Buffer.from(token.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
    return decoded.replace(/^[^\wäöüÄÖÜ]+/g, "").replace(/^N(?=.)/, "");
  } catch {
    return "";
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
