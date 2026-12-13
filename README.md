# DBA.mcp

MCP-server til [dba.dk](https://www.dba.dk). Giv din AI-assistent adgang til at søge brugte ting, vurdere om en pris er fair, og holde øje med nye annoncer.

Version 1.0.0 · uofficiel · ikke tilknyttet DBA

## Hvad kan man spørge om?

- "Find en brugt ladcykel under 8.000 kr. inden for 30 km af Roskilde."
- "Er 5.500 kr. en fair pris for en Nihola ladcykel?"
- "Hold øje med Weber gasgrill under 1.500 kr. — og sig til, når der kommer nye."
- "Hvad står der i den her annonce?" (med et link eller et annonce-id)

## Installation

Kræver [Node.js](https://nodejs.org) 22 eller nyere. Tilføj serveren i din MCP-klients konfiguration:

```json
{
  "mcpServers": {
    "dba": {
      "command": "npx",
      "args": ["-y", "github:Bilmpz/DBA.mcp"]
    }
  }
}
```

Første start tager lidt tid, fordi serveren hentes og bygges. Genstart klienten bagefter.

## Værktøjer

| Værktøj | Hvad det gør |
| --- | --- |
| `search_listings` | Søger på DBA. Filtre: pris, afstand fra et punkt, kun private, kategori, ord i titlen. Sortering: relevans, pris, nyeste, nærmeste. |
| `get_listing` | Henter én annonce: beskrivelse, pris, stand, sted og billedlinks. |
| `price_check` | Sammenligner en pris med udbudspriserne på lignende annoncer: laveste, kvartiler, median, højeste og en dom (billig, fair, dyr). |
| `watch_search` | Gemmer en søgning under et navn. |
| `check_watches` | Kører de gemte søgninger igen og viser, hvad der er kommet til siden sidst. |
| `list_watches` | Viser de gemte søgninger. |
| `remove_watch` | Sletter en gemt søgning. |

Afstand regnes fra koordinater, som assistenten selv finder ud fra den by eller det postnummer, du nævner.

## Sådan opfører serveren sig over for DBA

DBA har ikke et offentligt API, så serveren læser de samme offentlige søge- og annoncesider, som du ser i browseren. Den er bygget til at fylde så lidt som muligt:

- Den henter kun noget, når du beder om det. Der kører intet i baggrunden.
- Én forespørgsel ad gangen, med mindst 1,5 sekund imellem, og højst tre resultatsider pr. søgning.
- Ens forespørgsler inden for to minutter besvares fra hukommelsen.
- Den præsenterer sig med sit eget navn og et link hertil, ikke som en browser.
- Den holder sig til `/recommerce/forsale/` og sender aldrig `sort`-parametre, som `robots.txt` udelukker. Sortering sker lokalt.
- Den logger ikke ind, skriver ikke til sælgere og læser ikke sælgerprofiler.
- Bliver den afvist (HTTP 403 eller 429), stopper den og siger det. Den forsøger ikke at omgå blokeringer.

Overvågninger gemmes i `~/.dba-mcp/watches.json` (kan flyttes med miljøvariablen `DBA_MCP_HOME`). Filen indeholder søgekriterierne og id'erne på de annoncer, der er set — ikke selve annoncerne.

## Begrænsninger

- Priserne er udbudspriser, ikke salgspriser. Stand og model varierer, så en prisvurdering er et pejlemærke.
- DBA viser resultater efter relevans. "Nyeste" og "nærmeste" sorterer derfor kun blandt de sider, der er hentet.
- Biler, både og motorcykler (`/mobility`) er ikke med.
- Ændrer DBA deres side, kan serveren holde op med at virke, indtil den er rettet til.

## Ansvar

Værktøjet er til privat brug i lille skala. Du har selv ansvaret for at bruge det i overensstemmelse med DBA's vilkår. Brug det ikke til at høste eller videredistribuere annoncer. "DBA" og "Den Blå Avis" tilhører deres ejere og nævnes kun for at beskrive, hvad værktøjet virker sammen med.

## Udvikling

```bash
npm install
npm test          # enhedstest og en start af serveren over stdio, uden netværk
npm run smoke     # rigtig forespørgsel mod dba.dk, ca. syv kald
```

Koden ligger i `src/`: `dba/client.ts` (hentning, pause, cache), `dba/parse.ts` (læser siderne), `dba/search.ts` (filtre og sortering), `price.ts` (prisstatistik), `watch.ts` (gemte søgninger) og `index.ts` (værktøjerne).

## Licens

MIT
