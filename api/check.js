const DEFAULT_CONFIG = {
  searchUrl: process.env.TUTTI_SEARCH_URL,
  keyword: process.env.TUTTI_KEYWORD || "e-bike",
  trustSearchResults: process.env.TRUST_SEARCH_RESULTS !== "false",
  keywordAliases: splitEnv(process.env.KEYWORD_ALIASES || "e-bike,e bike,elektrovelo,elektrofahrrad,e-city bike"),
  requiredUrlIncludes: splitEnv(process.env.REQUIRED_URL_INCLUDES || "/sport-outdoor/velos/"),
  excludedWords: splitEnv(process.env.EXCLUDED_WORDS || ""),
  maxPriceChf: Number(process.env.MAX_PRICE_CHF || 50),
  askProblemsAboveChf: Number(process.env.ASK_PROBLEMS_ABOVE_CHF || 30),
  showAllSearchResults: process.env.SHOW_ALL_SEARCH_RESULTS === "true",
  messageBase: process.env.MESSAGE_BASE || "Guten Tag, ich bin an dem Velo interessiert und waere bereit es abzuholen.",
  problemQuestion: process.env.PROBLEM_QUESTION || "Gibt es irgendwelche Probleme damit?",
  discordWebhookUrl: process.env.DISCORD_WEBHOOK_URL || "",
  allowRepeatNotifications: process.env.ALLOW_REPEAT_NOTIFICATIONS === "true",
  seenKey: process.env.SEEN_KEY || "tutti:seen-listings"
};

export default async function handler(request, response) {
  const config = buildConfig(request.query || {});
  const notify = shouldNotify(request);

  if (process.env.CRON_SECRET && !isAuthorized(request)) {
    response.status(401).json({ error: "Unauthorized" });
    return;
  }

  if (!config.searchUrl) {
    response.status(400).json({ error: "TUTTI_SEARCH_URL fehlt." });
    return;
  }

  const html = await fetchHtml(config.searchUrl);
  const allListings = extractListings(html, config.searchUrl, config);
  const listings = allListings
    .filter((listing) => isRelevant(listing, config))
    .filter((listing) => listing.priceChf <= config.maxPriceChf)
    .map((listing) => ({
      ...listing,
      draftMessage: draftMessage(listing, config)
    }));

  const fresh = await filterFreshListings(listings, config);
  const canNotify = notify && config.discordWebhookUrl && fresh.length > 0;
  if (canNotify) {
    await sendDiscordNotifications(fresh, config);
    await markSeen(fresh, config);
  }

  const wantsAll = truthy(request.query?.all) || config.showAllSearchResults;
  response.status(200).json({
    listings,
    freshCount: fresh.length,
    notified: canNotify,
    discordEnabled: Boolean(config.discordWebhookUrl),
    persistenceEnabled: hasRedis(),
    notificationWarning: notify && !hasRedis() && !config.allowRepeatNotifications
      ? "Discord wurde nicht gesendet, weil kein Redis-Speicher fuer gesehene Inserate konfiguriert ist."
      : "",
    config: publicConfig(config),
    ...(wantsAll ? { allListings } : {})
  });
}

function isAuthorized(request) {
  const authHeader = request.headers.authorization || request.headers.get?.("authorization");
  const secretHeader = request.headers["x-cron-secret"] || request.headers.get?.("x-cron-secret");
  return authHeader === `Bearer ${process.env.CRON_SECRET}` || secretHeader === process.env.CRON_SECRET;
}

function buildConfig(query) {
  return {
    ...DEFAULT_CONFIG,
    searchUrl: stringValue(query.searchUrl, DEFAULT_CONFIG.searchUrl),
    keyword: stringValue(query.keyword, DEFAULT_CONFIG.keyword),
    trustSearchResults: booleanValue(query.trustSearchResults, DEFAULT_CONFIG.trustSearchResults),
    keywordAliases: listValue(query.keywordAliases, DEFAULT_CONFIG.keywordAliases),
    requiredUrlIncludes: listValue(query.requiredUrlIncludes, DEFAULT_CONFIG.requiredUrlIncludes),
    excludedWords: listValue(query.excludedWords, DEFAULT_CONFIG.excludedWords),
    maxPriceChf: numberValue(query.maxPriceChf, DEFAULT_CONFIG.maxPriceChf),
    askProblemsAboveChf: numberValue(query.askProblemsAboveChf, DEFAULT_CONFIG.askProblemsAboveChf),
    showAllSearchResults: booleanValue(query.showAllSearchResults, DEFAULT_CONFIG.showAllSearchResults),
    messageBase: stringValue(query.messageBase, DEFAULT_CONFIG.messageBase),
    problemQuestion: stringValue(query.problemQuestion, DEFAULT_CONFIG.problemQuestion)
  };
}

function publicConfig(config) {
  const { discordWebhookUrl, ...safeConfig } = config;
  return safeConfig;
}

function shouldNotify(request) {
  return truthy(request.query?.notify);
}

function truthy(value) {
  return value === true || value === "1" || value === "true" || value === "yes";
}

function stringValue(value, fallback) {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function numberValue(value, fallback) {
  const parsed = Number(String(value ?? "").replace(",", "."));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function booleanValue(value, fallback) {
  if (value == null || value === "") return fallback;
  return truthy(value);
}

function listValue(value, fallback) {
  if (typeof value !== "string") return fallback;
  return splitEnv(value);
}

async function fetchHtml(url) {
  const response = await fetch(url, {
    headers: {
      "accept": "text/html,application/xhtml+xml",
      "accept-language": "de-CH,de;q=0.9,en;q=0.8",
      "user-agent": "Mozilla/5.0 tutti-ebike-watch/1.0"
    }
  });

  if (!response.ok) throw new Error(`Tutti konnte nicht gelesen werden: HTTP ${response.status}`);
  return response.text();
}

function extractListings(html, baseUrl, config) {
  const fromNextData = extractNextDataListings(html, baseUrl, config);
  if (fromNextData.length > 0) return dedupeListings(fromNextData);
  return dedupeListings(extractAnchorListings(html, baseUrl, config));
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

function extractAnchorListings(html, baseUrl, config) {
  const anchors = [...html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)];
  return anchors
    .map(([, href, inner]) => {
      const text = stripTags(inner);
      const url = new URL(href, baseUrl).href;
      return normalizeListing({
        title: text.split(/\s{2,}|\n/).map((part) => part.trim()).find(Boolean) || "Ohne Titel",
        url,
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
  if (["gratis", "kostenlos", "zu verschenken"].some((word) => normalized.includes(word))) return 0;
  const match = normalized.match(/(?:chf|fr\.?)?\s*(\d{1,3}(?:['’\s]\d{3})+|\d{1,6})(?:[.,]\d{1,2})?\s*(?:chf|fr\.?)?|-+\s*(\d{1,3}(?:['’\s]\d{3})+|\d{1,6})(?:[.,]\d{1,2})?/i);
  const raw = match?.[1] || match?.[2];
  return raw ? Number(raw.replace(/['’\s]/g, "")) : Number.POSITIVE_INFINITY;
}

function isRelevant(listing, config) {
  const haystack = `${listing.title} ${listing.body} ${listing.url}`.toLowerCase();
  if (config.requiredUrlIncludes.length > 0 && !config.requiredUrlIncludes.some((part) => listing.url.toLowerCase().includes(part.toLowerCase()))) {
    return false;
  }

  if (listing.priceChf === 0) return true;
  if (config.excludedWords.some((word) => haystack.includes(word.toLowerCase()))) return false;
  if (config.trustSearchResults) return true;

  const aliases = [config.keyword, ...config.keywordAliases]
    .filter(Boolean)
    .flatMap((word) => [word.toLowerCase(), word.toLowerCase().replace("-", " ")]);
  return aliases.some((word) => haystack.includes(word));
}

function draftMessage(listing, config) {
  if (listing.priceChf > config.askProblemsAboveChf) {
    return `${config.messageBase} ${config.problemQuestion}`;
  }
  return config.messageBase;
}

async function filterFreshListings(listings, config) {
  if (config.allowRepeatNotifications) return listings;
  if (!hasRedis()) return [];
  const results = await Promise.all(listings.map((listing) => redisCommand(["SISMEMBER", config.seenKey, listing.id])));
  return listings.filter((_, index) => Number(results[index]) !== 1);
}

async function markSeen(listings, config) {
  if (config.allowRepeatNotifications || !hasRedis() || listings.length === 0) return;
  await redisCommand(["SADD", config.seenKey, ...listings.map((listing) => listing.id)]);
}

function hasRedis() {
  return Boolean(process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN);
}

async function redisCommand(command) {
  const response = await fetch(process.env.UPSTASH_REDIS_REST_URL, {
    method: "POST",
    headers: {
      "authorization": `Bearer ${process.env.UPSTASH_REDIS_REST_TOKEN}`,
      "content-type": "application/json"
    },
    body: JSON.stringify(command)
  });

  if (!response.ok) throw new Error(`Redis Fehler: HTTP ${response.status}`);
  const data = await response.json();
  return data.result;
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

function dedupeListings(listings) {
  return [...new Map(listings.map((listing) => [listing.id, listing])).values()];
}

function stableId(url) {
  return url.split("?")[0].replace(/\/$/, "");
}

function stripTags(html) {
  return decodeEntities(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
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

function splitEnv(value) {
  return value.split(",").map((item) => item.trim()).filter(Boolean);
}
