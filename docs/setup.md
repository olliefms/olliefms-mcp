# Set it up

For whoever runs the OllieFMS server. People then connect their agents with [connect.md](connect.md).

There are two ways to run it. **Beside the server**, one copy serves everyone, including agents in the cloud.
**On one computer**, a person's own program starts it: see [On one computer](#on-one-computer).

## Beside the server

It needs an OllieFMS server from 22 December 2026 (pull request 135) or later. It answers on the same address as
OllieFMS, at `/mcp`. It has to: people sign in to OllieFMS for one address, and
a token is only good there. A separate host name does not work.

### 1. Run it

```sh
docker build -t olliefms-mcp .
docker run -d --name olliefms-mcp -p 127.0.0.1:3100:3100 -e OLLIE_URL=https://fleet.example.com olliefms-mcp
```

Apple's `container` takes the same arguments. Without a container, with Node 22 or newer:

```sh
npm ci && npm run build
OLLIE_URL=https://fleet.example.com npm start
```

It keeps nothing on disk and needs no database.

### 2. Send it its address

The proxy in front of OllieFMS sends `/mcp` here, and the rest where it goes now.

Caddy:

```
fleet.example.com {
	@mcp path /mcp /mcp/*
	reverse_proxy @mcp 127.0.0.1:3100
	reverse_proxy 127.0.0.1:3000
}
```

nginx, inside the `server` block:

```
location ~ ^/mcp(/.*)?$ {
    proxy_pass http://127.0.0.1:3100;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_buffering off;             # events are a long-lived stream
    proxy_buffer_size 16k;           # the sign-in answer lists every scope
    proxy_read_timeout 300s;
    client_max_body_size 26m;        # a little over OLLIE_MCP_UPLOAD_MAX_MB
}
```

Agents in the cloud, such as Claude's and ChatGPT's apps, reach it from the internet, so the address needs https
and to be reachable from there.

Check it:

```sh
curl https://fleet.example.com/mcp/health                                   # {"status":"ok"}
curl https://fleet.example.com/.well-known/oauth-protected-resource/mcp     # "resource" ends in /mcp
```

The `resource` has to be exactly the address people will type. If it isn't, set the server's `API_RESOURCE`. The
server's [guide to agents](https://github.com/olliefms/olliefms-server/blob/main/docs/operations/agents.md) says more,
and what an external identity provider needs.

### 3. Let programs sign people in

OllieFMS has to know a program before it can ask anyone to sign in. There are two ways, and both can be used.

**By the program's web address.** Claude's apps and Claude Code each publish a page saying who they are, and OllieFMS
reads it. Nobody registers anything or hands out client ids. Set this on the OllieFMS server, not here, and restart it:

```sh
IDP_CIMD=on
IDP_CIMD_HOSTS=claude.ai
```

It needs an OllieFMS server from pull request 137 (22 December 2026) or later, with built-in sign-in, that can reach
those hosts on port 443 directly: it does not use an `HTTPS_PROXY` for this. It is off until you turn it on.

- **Name the hosts** whose programs may connect, separated by commas. Left out, any program on the internet may ask your people for access.
- **To limit what these programs may ever do**, whoever uses them, add `IDP_CIMD_SCOPES`, such as
  `IDP_CIMD_SCOPES=loads:read,trips:read`. Left out, an agent can do what its
  person can, and for an administrator that is everything. Think of this if administrators will connect agents.
- **The person is asked at every sign-in**, and shown the program's host and what it wants.
- **To stop one for everybody**, use `olliefms idp client disable <its address>`. `olliefms idp client list` shows the
  addresses. With several tenants, repeat it for each with `--tenant <slug>`.
- **ChatGPT** publishes such a page too, on `chatgpt.com`. We haven't tried it. To try,
  set `IDP_CIMD_HOSTS=claude.ai,chatgpt.com`. If it is refused, register it as below.

Check it:

```sh
curl https://fleet.example.com/.well-known/oauth-authorization-server/idp    # has "client_id_metadata_document_supported": true
```

The server's [guide to agents](https://github.com/olliefms/olliefms-server/blob/main/docs/operations/agents.md) has the
limits, and what to do when a program is refused.

**By registering it.** For a program that has no such page, or to choose the limits of each one. On the server:

```sh
# Claude on the web, desktop and phone
olliefms idp client add --name "Claude" --public --redirect-uri https://claude.ai/api/mcp/auth_callback

# Claude Code
olliefms idp client add --name "Claude Code" --public --redirect-uri http://localhost:8765/callback

# ChatGPT: copy the exact address its connection page shows
olliefms idp client add --name "ChatGPT" --public --redirect-uri https://chatgpt.com/connector_platform_oauth_redirect
```

Each prints a client id. Give it to the people who connect that program: it is not a secret. For Grok Bot, see
[below](#grok-bot). The first time, the
person signs in and is asked whether the program may act for them. To limit what a program may ever do, whoever
uses it, add `--scope`, such as `--scope loads:read --scope trips:read`. To stop one for everybody, use
`olliefms idp client disable <client>`.

Leave out `--first-party`: it skips the question.

A program that knows neither way may register itself, with the server's `IDP_DCR=on` and `IDP_DCR_SCOPES`. A program
that did so can never manage users, devices or webhooks. The server's README explains the limits.

With an external identity provider, register the clients there. Leave `IDP_CIMD` and `IDP_DCR` unset: OllieFMS
does not start with them.

### Grok Bot

> **Signing in and reading are tested.** On 23 December 2026 a Grok Bot signed in as a driver over
> Tailscale and read records. It hasn't changed any yet. The rest comes from Grok's and Cursor's own pages, read the same
> day: Grok Bot signs in through Cursor's addresses.

**Register it.** `IDP_CIMD` and `IDP_DCR` can stay off:

```sh
olliefms idp client add --name "Grok Bot" --public \
  --redirect-uri https://www.cursor.com/agents/mcp/oauth/callback \
  --redirect-uri https://www.cursor.com/bot/mcp/oauth/callback \
  --redirect-uri http://localhost:8787/callback
```

Give people the client id, and the steps in [connect.md](connect.md#grok-bot). There is no secret. The first and last
addresses are in [Grok's guide](https://docs.grok.com/build/agents-window/mcp), for its web and desktop apps. The one
with `/bot/` is only in the [document Cursor publishes](https://cursor.com/oauth/mcp-client.json) about its programs.
That document also lists one address on `grok.com` and one on `127.0.0.1`, which are left out here because we don't know
that Grok Bot uses them. Add one only if sign-in is refused for exactly that address.

**The other two ways:**

- By its web address: Grok says it can. The host to allow would be `cursor.com`, which lets in every program Cursor
  publishes there, not only Grok Bot.
- By registering itself: we expect OllieFMS to refuse it, if it asks for all these addresses at once. They are on
  different hosts, and a program that registers itself may use only one.

**A server on a private network** needn't be opened to the internet. Grok Bot can join a Tailscale network:

- An administrator of the tailnet, and of the Grok team if there is one, allows it as
  [Grok's guide](https://docs.grok.com/grok-bot/private-networks) describes. The tailnet's plan has to support custom
  node attributes. If new devices need approval there, approve each person's Grok device too.
- Bots reach the server only by its full name, such as `https://fleet.example.ts.net/mcp`, never by a short name or a Tailscale
  IP address. That name has to be `OLLIE_URL` too.
- Grok's devices carry the attribute `custom:grokbot`. Use it in the tailnet's policy to let them reach this server
  and nothing else.

With `tailscale serve`, repeat the path in the target, because Tailscale takes it off before it passes a request on:
`tailscale serve --bg --set-path=/mcp http://127.0.0.1:3100/mcp`. The server's
[Tailscale guide](https://github.com/olliefms/olliefms-server/blob/main/docs/operations/tailscale.md) has the rest.

**If pressing Allow does nothing,** upgrade OllieFMS: pull request 161 (23 December 2026) lets the browser follow Grok's
address to where it forwards.

**If it signs in but every call is refused** with "This origin is not allowed", the bot sends an `Origin`
header with its calls. This server doesn't log it: look in your proxy's log. Add it to `OLLIE_MCP_ALLOWED_ORIGINS` only
if it belongs to Grok or Cursor.

## Many companies

For a server with a tenancy module, where each company has its own address. One copy of this server answers at `/mcp`
on all of them. If your OllieFMS serves one company, skip this.

```sh
OLLIE_URL=https://{tenant}.example.com
```

`{tenant}` stands for one whole first part of the host name, as in the server's own settings. In a shell, quote the
value. Nothing else needs to be set, and a new company needs nothing done here.

**The load balancer** sends `/mcp` and `/mcp/*` of every company's address here, and the rest where it goes now. It must
pass on the `Host` header unchanged, because that is how this server knows the company. It takes no notice of
`X-Forwarded-Host`. It also must not send `/.well-known/` here.

**What it accepts.** A request whose host doesn't fit `OLLIE_URL` gets a 404, and nobody is asked about it. For one that
fits, this server first asks OllieFMS at that address, without the person's token, whether the address is its own: the
`resource` in `/.well-known/oauth-protected-resource/mcp` has to be exactly that address with `/mcp`. Only then does it
pass a token on, and only to that address.

| Answer | Why |
| --- | --- |
| 404 "There is no OllieFMS at this address" | The host doesn't fit, or OllieFMS doesn't know the address. If the log says that what answers there calls itself something else, `OLLIE_URL` differs from the addresses OllieFMS uses |
| 403 "OllieFMS is suspended at this address" | The company is suspended |
| 503 | OllieFMS can't be reached from here at that address, or too many addresses not seen before are asked for at once. The log says which, each at most once a minute |

An answer like these is remembered for a few seconds, up to 15, so a company made just now may take that long.

**Reaching OllieFMS.** Without `OLLIE_INTERNAL_URL`, this server calls each company's public address, so it has to be
able to look those names up and connect to them. A private way there needs `{tenant}` in it too, such as
`http://{tenant}.ollie.internal:3000`, and OllieFMS has to take those names for the same companies. One fixed internal
address can't work: OllieFMS tells companies apart by the address it is called at.

**What is kept apart.** Sign-ins, subscriptions and everything else held in memory are kept for each
company by itself, and forgotten after an hour without requests. Only the list of OllieFMS's operations and its guide,
which are public and name no company, are shared when they are the same. Of the eight uploads by link that
run at once in a copy, one company gets at most four. Files sent inside a conversation, up to 20 MB a request, aren't counted.
Lines in the log name the company's address.

**Running it.**

- Run exactly one copy unless streams and webhooks are both off, for the reason [below](#what-to-know). On Cloud Run and
  the like, set both the least and the most instances to one, and keep the processor on between requests, or events sent to
  webhooks stop. To have it stop while nobody calls, or run as several copies, see [Letting it sleep](#letting-it-sleep).
- Let that copy take many requests at once, such as 500. Each program that follows events holds one open for minutes, and
  Cloud Run's usual 80 would soon be taken. Give it memory to match, and watch how much it uses.
- Limit requests by client address on `/mcp` at the load balancer. Anybody can ask for made-up names under your domain,
  and each costs a question to OllieFMS. A crowd of them can keep out companies nobody has asked for since a restart.
- An address of the operator's own, such as `admin.example.com`, fits `OLLIE_URL` like any other. Leave it out of the load
  balancer's rule if agents shouldn't reach the operator's functions.
- `/mcp/health` answers at any host name, so a health check can call it by IP address. It doesn't ask OllieFMS.
- Allow long requests, five minutes or more: a large upload can be one, and
  following events is one unless streams are off.
- `login`, `logout` and `stdio` [on one computer](#on-one-computer) need one company's address in `OLLIE_URL`.

### Letting it sleep

Where an open request or a waiting copy costs money, as on Cloud Run, set both of these:

```
OLLIE_MCP_STREAMS=off
OLLIE_MCP_WEBHOOKS=off
```

Then no request stays open for events: each ends with its answer, a stream is refused at once, and nothing needs to run
between requests. Whatever goes wrong, a request to `/mcp` is cut after six minutes. The least number of instances can be zero, with the processor on only during requests.
The most can be more than one: any copy answers any request, with no need to send a program to the same one again. That needs an
OllieFMS that keeps the links (it has `/v1/agent-links` in its `/openapi.json`). Beside an older one, run one copy at most, and raise the number only once
every copy of OllieFMS is on the new version.

- Agents can still follow events, by asking again. A program that follows does so about every ten seconds while it runs,
  so the copy stays awake as long as one does. It carries on from its own place after a sleep.
- Links to files last up to 15 minutes, whether the copy that made them still runs or not. Beside an older OllieFMS
  they end with it, and the agent can make a new one.
- The first call after a sleep takes longer: it reads OllieFMS's operations and checks the sign-in again.
- A health check or uptime check on `/mcp/health` wakes it, or keeps it awake.

With only one of the two off, keep a copy running with its processor on: webhooks are sent between requests, and
streams are open requests.

## Settings

All are environment variables. An unknown `OLLIE_MCP_` name stops it from starting.

| Name | Default | |
| --- | --- | --- |
| `OLLIE_URL` | required | The address people open OllieFMS at, with no path. The same as the server's `API_RESOURCE` (its `PUBLIC_BASE_URL` when unset). With `{tenant}`, every company's: see [Many companies](#many-companies) |
| `OLLIE_INTERNAL_URL` | `OLLIE_URL` | Where this server reaches OllieFMS, such as `http://olliefms:3000` on a private network. Plain http there is only as private as that network. Has `{tenant}` exactly when `OLLIE_URL` does |
| `OLLIE_MCP_HOST` | `127.0.0.1` | The address to listen on. The container uses `0.0.0.0` |
| `OLLIE_MCP_PORT` | `3100` | |
| `OLLIE_MCP_TOOLS` | `common` | `common`: about 25 tools, with the rest found by name. `all`: a tool for each operation, for programs that search tools themselves. That is nearly 400, too many for most |
| `OLLIE_MCP_CREDENTIAL_TOOLS` | `off` | `on` also offers the operations that take or give out passwords and secrets: setting a password, registering a client, registering or pairing a tablet, creating a webhook, mail server settings. What passes through an agent stays in its history, often on someone else's computers |
| `OLLIE_MCP_STREAMS` | `on` | Lets an agent follow events by a request that stays open for minutes. `off` refuses such requests at once, and leaves polling and webhooks: see [Letting it sleep](#letting-it-sleep). Doesn't matter to `stdio` |
| `OLLIE_MCP_WEBHOOKS` | `on` | Lets an agent have events sent to an https address of its own. The address is checked first, and private networks are refused. `off` leaves streams and polling |
| `OLLIE_MCP_ALLOWED_ORIGINS` | none | Other sites whose pages may call this server from a browser, separated by commas. List them in the server's `CORS_ORIGINS` as well, or they can't sign in. With many companies, `{tenant}` as the first part means that company's own page only |
| `OLLIE_MCP_UPLOAD_MAX_MB` | `25` | The largest upload by link. Keep it the same as the server's `DOCUMENT_MAX_MB` |
| `OLLIE_MCP_WEBHOOK_TEST_ORIGINS` | none | For development only: addresses exempt from the https and private-network rules |

## What to know

- **Access follows the account.** A changed role or a disabled account counts at once for every call. A signed-in
  program loses access when its token ends, 15 minutes by default.
- **It is recorded as the person, with the program's id.** From server pull request 138 (23 December 2026) on, the
  history (`GET /v1/events`) gives a change's program as `clientId`, and from pull request 153 on
  also the names of the person and the program. The driver role can't read the history; a driver allowed to sees names only on their own changes. The server's
  [guide to agents](https://github.com/olliefms/olliefms-server/blob/main/docs/operations/agents.md#what-an-agent-changed)
  shows how to list what programs changed. With an older server, an agent that follows changes hears nothing its own
  person did, in the app or elsewhere.
- **Limits by scope don't grow by themselves.** If you limited a program with `--scope` or `IDP_CIMD_SCOPES`, add what
  later versions of OllieFMS introduce, such as `positions:read:self`, which shows drivers where
  their own truck is. A person who was signed in before an upgrade gets what it added to their role only after they
  sign out and connect the program again.
- **How many copies.** With streams or webhooks on, run one: subscriptions to events are kept in memory. After a
  restart programs renew them and carry on from where they were. With both off, run [as many as you
  need](#letting-it-sleep).
- **Links to files** are kept by OllieFMS, encrypted with a key that is only in the link, so OllieFMS and
  its database can't read them. Whoever has a link can use it until it ends, 15 minutes at most.
- **Stopping.** Told to stop (`SIGTERM`), it takes no new connections and gives requests that are running up to seven seconds to finish, or two with
  streams on. An upload that takes longer is cut off. The same file sent again through the same link files one document at most.
- **Events and links use the person's last token.** When it ends, events wait, and nothing is lost, until the
  program signs in afresh.
- **Upgrades.** Upgrade OllieFMS first when this guide asks for a newer server. Otherwise upgrade this
  server first, or both together: it reads OllieFMS's operations again every ten minutes, and only a current version
  knows which new ones to keep from agents. The first OllieFMS with pairing codes for tablets is one such, and the first with `/v1/agent-links` another. If your proxy still sends
  `/.well-known/oauth-protected-resource/mcp` here, take that out, or nobody can sign in.
- **Several tenants.** One copy can serve them all: see [Many companies](#many-companies).
- **A closed company.** When the hosting operator closes a company's account, its people can still connect an agent. The
  agent is told that the account is closed and that it shouldn't keep trying, and nearly everything it asks for is refused.
  Where a deletion is planned, it warns those who may know of the date. The two operations that plan one or call
  it off are kept from agents, the operator's own included. Opening the company again, or closing it on other terms, also
  calls it off, and an operator's agent can still do that. Event subscriptions that stay connected carry on once the account is open again.
- **Features the company has switched off.** From the first OllieFMS with
  [feature switches](https://github.com/olliefms/olliefms-server/blob/main/docs/operations/feature-switches.md) on, an
  agent isn't offered what adds to a feature that is off, nor the skills that need it. It is told what is off and that this
  holds for everyone. It can still read what is on record, and void or revoke what OllieFMS lets it. An administrator's agent can change the switches, as something to ask about first. A
  change counts here within half a minute; a program that keeps its list of tools shows the new one when it next connects,
  and one that runs this server on its own computer when it is started again. OllieFMS itself goes by the new switches at once.
- **Where a company's people sign in.** An agent can read how the company's own sign-in server is set, where
  OllieFMS has that, but not set or remove it, whatever `OLLIE_MCP_CREDENTIAL_TOOLS` says. An administrator
  does it, as the server's [guide](https://github.com/olliefms/olliefms-server/blob/main/docs/operations/company-sign-in.md) describes. Once it is set, somebody for whom an agent makes an
  account may get in with their address there at once, without a link from the app. Agents are told to say so and ask first.
  An agent of somebody who manages users can also disconnect one person from that server, and is told to ask first.
- **Looks by the operator's staff.** An administrator's agent can read when the operator looked at how the company is set
  up, who did, and why, from the first OllieFMS that records it. Taking such a look is kept from agents, the operator's own
  included, whatever `OLLIE_MCP_CREDENTIAL_TOOLS` says: it is recorded under the name of the person who took it.
- **Downloading all records.** No tool here gives the export of a whole company, whatever `OLLIE_MCP_CREDENTIAL_TOOLS`
  says, and this server doesn't have programs ask for the right to it (`company:export`). A program can still ask by
  itself: `IDP_CIMD_SCOPES` or `--scope` without it rules that out. An owner gets the export as the server's
  [guide](https://github.com/olliefms/olliefms-server/blob/main/docs/operations/company-export.md) describes.
- **Moving in from OllieFMS v2.** An agent can explain the move and, with a command line, do it. This
  server has no program ask for the right to it (`company:import`), so a person's sign-in normally can't. A program can
  still ask by itself: `IDP_CIMD_SCOPES` or `--scope` without it rules that out. An owner makes a service account for the move, as the server's [guide](https://github.com/olliefms/olliefms-server/blob/main/docs/operations/v2-migration.md)
  describes, and deletes it afterwards.
- **Its log** has problems only: no tokens, links or records.

## On one computer

For a program that can't reach the server from the cloud, or a script. The program starts it and talks to it
directly. It needs Node 22 or newer and a build (`npm ci && npm run build`).

As a person: register a client once on the server, then sign in on the computer.

```sh
olliefms idp client add --name "MCP on a computer" --public --redirect-uri http://127.0.0.1:8765/callback   # on the server

export OLLIE_URL=https://fleet.example.com OLLIE_CLIENT_ID=<the client id>
node dist/cli.js login
```

The sign-in is kept in `~/.config/olliefms-mcp`, readable only by that user of the computer. `logout` ends it.

As a service account, for an agent of its own that isn't a person: create one with only the scopes it needs, on
the app's Settings page or with the server's CLI, and set `OLLIE_CLIENT_ID` and `OLLIE_CLIENT_SECRET`. No login is
needed.

Then have the program run `node /path/to/olliefms-mcp/dist/cli.js stdio` with those variables. Of the settings
above, `OLLIE_URL`, `OLLIE_INTERNAL_URL`, `OLLIE_MCP_TOOLS` and `OLLIE_MCP_CREDENTIAL_TOOLS` count here.
