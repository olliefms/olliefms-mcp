# OllieFMS MCP server

Connect your own agent to [OllieFMS](https://github.com/olliefms/olliefms-server): Claude, ChatGPT, or anything
else that speaks the [Model Context Protocol](https://modelcontextprotocol.io). It acts as you. It can do what your
account can do in the app, nothing more, and what it does is recorded as yours.

- **Everything the app can do.** Every operation of the server's API that you may use, from booking a load to
  closing the month. An upgraded server's new operations appear by themselves.
- **Skills.** Step-by-step guides an agent loads for common jobs: a load from a rate confirmation, planning and
  dispatching a trip, driving it, check calls, invoicing, collections, driver pay, month end, IFTA, maintenance, moving in
  from OllieFMS v2.
- **Events.** An agent can be told when something happens, such as a truck running late or a document arriving,
  instead of asking over and over.
- **Views.** In programs that show [MCP Apps](https://modelcontextprotocol.io/extensions/apps/overview), a table or a trip
  appears in the conversation, and there is a place to hand over a paper.
- **Files.** Photos and papers go in and out, in the conversation or by a short-lived link.
- **Safe to approve.** Reading, changing, and what can't be taken back are separate tools, so your program can ask
  you about the last kind and let the first run. Passwords and secrets stay out of conversations.

## Start

- [Set it up beside your server](docs/setup.md)
- [Connect an agent](docs/connect.md)
- [Work on it](CONTRIBUTING.md)

**Status:** early. It needs a recent OllieFMS server of version 3: the [setup guide](docs/setup.md) says from when.

## Licence

Copyright © 2026 OG Holdings US, Inc. Free software under the [GNU AGPL, version 3](LICENSE). The licence puts no
conditions on the agents you connect. [TRADEMARKS.md](TRADEMARKS.md) covers the name.
