# Contributing to the OllieFMS MCP server

## Licensing and the CLA

This server is owned by OG Holdings US, Inc. and licensed under the GNU Affero General Public License version 3.

Every contributor signs the
[OllieFMS Contributor License Agreement](https://github.com/olliefms/olliefms-server/blob/main/docs/legal/CLA.md)
before their first pull request is merged; one signature covers every OllieFMS
project. To sign, post the comment that section 7 of the agreement gives on your
pull request. Pull requests opened by AI agents or bots count as contributions of
the person or entity that runs them, who must have signed.

Maintainers: do not merge code or documentation from anyone who has not signed,
including code copied from elsewhere. Code under another licence needs that
licence to be compatible with the AGPL and with OG Holdings' commercial terms.

## Running the tests

With Node 22 or newer:

```sh
npm ci
npm run lint && npm run typecheck && npm test
```

The integration tests start a server from its source, with an empty Postgres database that has pgvector, and
connect to it with the official MCP client. They open the views in a browser: `npx playwright install chromium`
gets it once. They use ports 3000, 3001, 3100 and 3190.

```sh
SERVER_DIR=../olliefms-server DATABASE_URL=postgres://… ./integration/server.sh    # leave it running
npm run test:integration
```

Read [AGENTS.md](AGENTS.md) for the codebase's rules.
