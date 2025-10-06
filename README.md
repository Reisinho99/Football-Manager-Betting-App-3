# Football Manager Betting App 2

This project is a full-stack betting dashboard that now supports real-time match updates and a bridge to **Football Manager 2024**. Matches, markets and odds refresh instantly in the UI via WebSockets and the API exposes a dedicated endpoint to receive live information from your FM24 save.

## Getting started

### Pré-requisitos

- **Node.js 18** ou superior.
- **npm** (já incluído na instalação oficial do Node).

### Passo a passo para correr em desenvolvimento

1. Instale as dependências:

   ```bash
   npm install
   ```

2. Arranque o servidor full-stack (API + React) em modo desenvolvimento:

   ```bash
   npm run dev
   ```

3. Abra o navegador em `http://localhost:5000`. A API e o cliente são servidos na mesma porta e, ao carregar a aplicação, o browser cria automaticamente uma ligação WebSocket para `ws://localhost:5000/ws` para receber eventos em tempo real.

> 💡 O comando `npm run dev` utiliza `tsx` para transpilar o servidor Express e iniciar o Vite em modo middleware. Sempre que alterar ficheiros no `client/` ou no `server/` a página é actualizada automaticamente.

### Verificar a API rapidamente

Enquanto o servidor estiver a correr, pode confirmar que a API responde executando noutro terminal:

```bash
curl http://localhost:5000/api/matches | jq
```

Se ainda não existirem jogos, o endpoint devolve um array vazio.

### Correr em produção local

Para simular o build de produção use:

```bash
npm run build
npm start
```

O bundle compilado será colocado em `dist/` e servido na mesma porta 5000.

---

## Integrar dados em tempo real

## Real-time updates

### WebSocket feed

- Path: `ws://<server>/ws`
- Events:
  - `match-bootstrap`: sent immediately after connecting with the full list of matches.
  - `match-updated`: emitted when a match is created or updated (scores, odds, lock state, etc.).
  - `match-removed`: emitted when a match is deleted.

The `match` payload now carries additional metadata (`liveMinute`, `liveStatusText`, `liveSource`, `liveLastUpdate`) that is shown in the UI when available.

### Football Manager 2024 bridge

New API route: `POST /api/integrations/fm24/match-update`

Send live match data from your FM24 save to this endpoint. A typical payload looks like:

```json
{
  "matchId": "prem-final-2024",
  "status": "in_progress",
  "minute": 67,
  "statusText": "67'",
  "competition": { "name": "Premier League", "country": "England" },
  "homeTeam": { "name": "Manchester City", "shortName": "MCI", "score": 2 },
  "awayTeam": { "name": "Arsenal", "shortName": "ARS", "score": 1 },
  "startTime": "2024-05-21T19:00:00Z"
}
```

The server will:

1. Create leagues and teams if they are missing.
2. Create the match (with default 1X2 markets) on first sighting.
3. Update scores and status on every subsequent payload.
4. Broadcast the new state to every connected client instantly.

> ⚠️ Football Manager 2024 does not ship with a public HTTP API. You will need a small bridge that reads the live match data you already have access to (for example the XML/JSON data feed created by the in-game editor, a custom skin panel, or the Football Manager Real Time Editor) and forwards it to this endpoint.

### Example bridge script

Below is a minimal Node.js script that watches a JSON file exported by FM24 and forwards changes to the API. Adjust the parsing logic to match the structure produced by your tooling.

```js
import fs from "fs";

const SOURCE_FILE = process.env.FM24_SOURCE ?? "/path/to/fm24-live.json";
const API_URL = process.env.API_URL ?? "http://localhost:5000/api/integrations/fm24/match-update";

fs.watchFile(SOURCE_FILE, { interval: 1000 }, async () => {
  try {
    const raw = await fs.promises.readFile(SOURCE_FILE, "utf8");
    const payload = JSON.parse(raw);
    const response = await fetch(API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      console.error("FM24 update failed", response.status, await response.text());
      return;
    }

    console.log("FM24 update sent", payload.matchId);
  } catch (error) {
    console.error("Failed to push FM24 update", error);
  }
});
```

With the bridge running you will see the live minute, data source badge and updated odds in the dashboard immediately.
