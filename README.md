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

