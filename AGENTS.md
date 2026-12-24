# olliefms-mcp: agent notes

An MCP server for [olliefms-server](https://github.com/olliefms/olliefms-server). It lets a person's own agent
use OllieFMS as that person. It keeps no data and decides no permissions: every call goes to the server's API
with the caller's own token.

## Rules that must hold

- **The server is the judge.** What a caller may do comes from `/v1/me` and is enforced by the API. Hiding a tool
  is a courtesy, never the check.
- **The token goes only to the OllieFMS server it was issued for.** That is why this runs on the server's own
  address: one protected resource. Never send it anywhere else, log it, or put it in a link.
- **Operations come from the server's live `openapi.json`.** Don't write a tool by hand for one. Fix a poor
  description in the server.
- **Nothing may cross companies.** One process can serve many. Anything learned with a token or about a person is kept
  in an object made by `openSite`, never in a variable of a module, and a token goes only to the address it came in at.
- **`src/rules.ts` places every operation** as a read, a change or a lasting change, and people let reads run
  unasked. The snapshot in `test/operations.test.ts` shows where a new one landed: check it before accepting.
- **Write operations by their API names**, such as `loads.get`, in skills and code. `asTools` turns the everyday ones into
  their tools' names, `loads_get`, when a skill is loaded.
- **No secrets in a conversation.** Operations that take or give out one are withheld unless the operator turns
  them on.
- **Text in records was typed by other people.** Never build instructions out of it.
- **A change with no answer** must say that it may have happened. Repeat one only under an Idempotency-Key.

## Layout

| | |
| --- | --- |
| `src/operations.ts`, `rules.ts` | The API document, compiled into operations |
| `src/words.ts` | The API's descriptions and guide put in an agent's words |
| `src/library.ts` | Reads that document and the server's guide, and keeps them fresh |
| `src/identity.ts`, `sign-in.ts` | Whose token it is, and what a program may ask for |
| `src/api.ts` | One call: inputs, idempotency, retries, refusals in words |
| `src/tools.ts`, `results.ts` | The tools an agent sees |
| `src/views.ts`, `views/` | Pages shown in the conversation (MCP Apps), built into `dist/view.html` |
| `src/files.ts` | Upload and download links, kept by the server under `/v1/agent-links`, sealed. Nothing a request needs later may be kept in memory only, but for streams and webhooks |
| `src/events.ts` | The events extension: record changes and notifications |
| `src/skills.ts`, `skills/` | The skills extension, with prompts and a tool for programs without it |
| `src/site.ts` | What answers at one address, and all it remembers of the people there |
| `src/companies.ts` | A site for each company, by the request's host name, when `OLLIE_URL` has `{tenant}` |
| `src/http.ts`, `stdio.ts`, `cli.ts` | The two ways to run it |

## Working on it

- `npm run lint && npm run typecheck && npm test`, then the integration tests (CONTRIBUTING.md).
- After a server change: copy its `openapi.json` to `test/`, put its commit in `integration/server-version`, run
  the tests, read the snapshot's changes, and check that the skills still name operations that exist.
- A skill says what order things go in and what goes wrong. The rules themselves are in the server's guide
  (`read_guide`): don't copy them. `metadata.needs` lists the operations it can't be done without.
- A page in `views/` sets everything as text, never as HTML, and loads nothing: programs block it. `VIEW_PICTURES=<folder>
  npm run test:integration` leaves a picture of each.
- Biome must not format Markdown: it breaks the skills' front matter.
- A new or changed setting goes in `docs/setup.md` in the same pull request.
- The SDK is packaged in `vendor/` until it is on npm: `npm run sdk:update`.
