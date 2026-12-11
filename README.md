> **Public snapshot of a private project.** Keys, server addresses, personal data and logs were removed; configuration goes through environment variables and `*.env.example` templates where present.
> Built in my free time together with AI coding agents (Claude Code / Codex): I set the goals, directed the work and tested the results.

# Tutti E-Bike Watch

Kleiner Suchhelfer fuer tutti.ch. Er sucht nach `e-bike`, filtert Angebote bis 50 CHF und erstellt einen Nachrichtenvorschlag.

Wichtig: Dieses Projekt verschickt absichtlich keine automatischen Nachrichten ueber deinen tutti.ch Account. Es zeigt dir passende Angebote und den Text, den du danach selbst pruefen und senden kannst.

## Lokal verwenden

Starte den Helfer:

```bash
npm run check
```

Starte die Web-Oberflaeche:

```bash
npm run dev
```

Danach oeffnest du `http://localhost:3000`. Die Einstellungen der Oberflaeche werden im Browser gespeichert. Secrets wie `DISCORD_WEBHOOK_URL` gehoeren in `.env`, nicht in die Oberflaeche.

Beim Start werden alte Einstellungen aus `config.json` geladen. Du kannst sie uebernehmen oder direkt aendern. Wenn noch keine `config.json` existiert, wird sie automatisch erstellt.

Danach laeuft der Helfer dauerhaft und prueft standardmaessig alle 60 Sekunden. Neue Treffer werden in `.seen-listings.json` gemerkt, damit du sie nicht erneut siehst.

Ein einzelner Lauf ohne Loop:

```bash
npm run check -- --once
```

Ohne Start-Abfrage, zum Beispiel fuer einen geplanten Task:

```bash
npm run check -- --no-prompt
```

Alle gefundenen Suchresultate anzeigen, um die Filter zu verifizieren:

```bash
npm run check -- --show-all
```

Wenn dort viele gemischte Dinge wie Moebel, Spielzeuge oder Autos erscheinen, ist die gespeicherte tutti-URL nicht die echte Suche. Dann in tutti.ch nochmals nach dem Suchwort suchen, warten bis die Resultate geladen sind, und die neue URL in der Start-Abfrage einsetzen.

## Konfiguration

Alles steht in `config.json` und kann beim Start geaendert werden:

- `searchUrl`: deine tutti.ch Such-URL
- `trustSearchResults`: wenn `true`, werden die tutti-Suchergebnisse nicht nochmals per Suchwort gefiltert
- `keyword` / `keywordAliases`: nur relevant, wenn `trustSearchResults` auf `false` steht
- `requiredUrlIncludes`: Link-Teile, die vorhanden sein muessen, zum Beispiel `/sport-outdoor/velos/`
- `excludedWords`: optionale Ausschlusswoerter, standardmaessig leer
- `maxPriceChf`: maximaler Preis
- `askProblemsAboveChf`: ab diesem Preis kommt die Zusatzfrage
- `intervalSeconds`: Pruefintervall, standardmaessig `60`
- `showAllSearchResults`: zeigt alle Suchresultate zur Kontrolle
- `freePriceWords`: Woerter, die als gratis erkannt werden
- `seenFile`: Datei fuer bereits gesehene Inserate
- `messageBase`: Basis-Nachricht
- `problemQuestion`: Zusatzfrage bei hoeherem Preis

## Nachrichtentexte

Bis 30 CHF oder gratis:

```text
Guten Tag, ich bin an dem Velo interessiert und waere bereit es abzuholen.
```

Ueber 30 CHF und bis 50 CHF:

```text
Guten Tag, ich bin an dem Velo interessiert und waere bereit es abzuholen. Gibt es irgendwelche Probleme damit?
```

## Vercel

Setze in Vercel diese Environment Variables:

- `TUTTI_SEARCH_URL`: deine kopierte tutti.ch Such-URL
- `TUTTI_KEYWORD`: `e-bike`
- `MAX_PRICE_CHF`: `50`
- `ASK_PROBLEMS_ABOVE_CHF`: `30`
- `SHOW_ALL_SEARCH_RESULTS`: `true` oder `false`
- `MESSAGE_BASE`: Nachricht fuer passende Inserate
- `PROBLEM_QUESTION`: Zusatzfrage ab der Preisgrenze
- `DISCORD_WEBHOOK_URL`: Discord Webhook fuer Benachrichtigungen
- `CRON_SECRET`: geheimes Passwort fuer `/api/check` und `/api/notify`
- `UPSTASH_REDIS_REST_URL`: Upstash/Vercel KV REST URL
- `UPSTASH_REDIS_REST_TOKEN`: Upstash/Vercel KV REST Token

Der Endpoint `/api/check` gibt passende Angebote als JSON zurueck. Mit `/api/check?all=1` bekommst du zusaetzlich `allListings` zur Kontrolle. `/api/notify` sendet neue Treffer an Discord. Wenn `CRON_SECRET` gesetzt ist, muss die Web-Oberflaeche dieses Secret im Feld `Admin Secret` mitschicken. Vercel Cron sendet es automatisch als Authorization Header.

Auf Vercel Hobby ist der Cron auf einmal taeglich begrenzt. Deshalb ist `vercel.json` auf `0 8 * * *` gesetzt. Fuer haeufigere Checks brauchst du Vercel Pro, einen externen Scheduler oder den lokalen Loop mit `npm run check`.

Wenn auch die statische Oberflaeche selbst nicht oeffentlich sichtbar sein soll, aktiviere Vercel Deployment Protection im Projekt.

## Discord Benachrichtigung

Setze fuer lokale Nutzung oder Vercel:

- `DISCORD_WEBHOOK_URL`: dein Discord Webhook

Auf Vercel brauchst du zusaetzlich persistenten Speicher, damit nicht bei jedem Cron-Lauf dieselben Inserate erneut gepostet werden:

- `UPSTASH_REDIS_REST_URL`
- `UPSTASH_REDIS_REST_TOKEN`

Ohne Redis sendet `/api/check` keine dauerhafte Merkliste mit. Lokal wird weiterhin `.seen-listings.json` verwendet.
