# Connect an agent

Your administrator gives you the address, such as `https://fleet.example.com/mcp`, and a client id if your program
needs one. You sign in with your own OllieFMS account.

**On olliefms.com** the address is `https://<company>.olliefms.com/mcp`, with your company's name as in the address the
office opens OllieFMS at. Drivers use it too: leave out the `.driver` in the driver app's address. Claude needs no
client id there. ChatGPT should need none either, but we haven't tried it. For Grok Bot the client id is `grok-bot`.

**Claude (web, desktop, phone):** Customize, Connectors, add a custom connector. Enter the address. If you were given
a client id, enter it under the advanced settings, and leave the secret empty. Then connect and sign in.

**Claude Code:**

```sh
claude mcp add --transport http ollie https://fleet.example.com/mcp
claude mcp login ollie
```

With a client id, the first line is
`claude mcp add --transport http --client-id <client id> --callback-port 8765 ollie https://fleet.example.com/mcp`.

**ChatGPT:** with developer mode on, add a connector with the address and choose OAuth. Enter the client id if you were
given one.

**Grok Bot:** see [below](#grok-bot).

OllieFMS may then ask whether the program may act for you. If you entered no client id, it also shows where the
program comes from, such as claude.ai. Allow it only if you started this yourself just now.

**On your own computer,** when the server can't be reached from the internet: see
[On one computer](setup.md#on-one-computer).

### Grok Bot

> **Signing in and reading are tested**, on 23 December 2026. No Grok Bot has changed a
> record yet. These steps come from Grok's own pages on
> [connectors](https://docs.grok.com/grok-bot/computer-and-apps) and [MCP](https://docs.grok.com/grok-bot/mcp), read
> on 23 December 2026.

You need the address and a client id: from your administrator or, on olliefms.com, from the
[top of this page](#connect-an-agent).

1. **If your OllieFMS is on a Tailscale network,** open **Connect apps** in Grok, add **Tailscale** and sign in to
   it. Skip this for a server on the internet.
2. In Grok's desktop app, choose **Add a custom connector** at the bottom of **Connect apps**. Give it a name and
   choose the type **Remote HTTPS**.
3. Enter the address as the **Server URL**, with `/mcp` at the end, and the **Client ID**. Leave the **Client secret**
   empty. Choose **Add plugin**. For a server on a private network, Grok asks you to approve it first.
4. Choose **Authenticate**, sign in to OllieFMS and press **Allow**. Do this on a device that can open OllieFMS
   itself: on a Tailscale network, one that is signed in to it. Grok gives you about 10 minutes.

**Have it ask first.** Grok decides by itself which actions need your approval, and most run without. In **Settings**,
**General**, under **Bot**, keep **Auto Review** on: without it your rules are ignored. Then add a custom rule set to
**Ask first**, such as "Ask first before using make_lasting_change in OllieFMS, or anything there that deletes,
cancels, sends or pays". Grok's own judgement applies the rule, so don't rely on it alone. A bot also works while you
aren't looking: an account that can do only what the bot needs is safer than an administrator's.

Grok sees the tools only. It has the skills too, through the tool `get_skill`: ask it to "get the daily-review skill".
It says it can show the pages such as a trip or a table; we haven't seen one shown.

Grok doesn't take MCP events yet, so ask it to look, rather than to tell you when something happens.

## What to ask

- "What needs my attention today?"
- "Which defects still wait on the shop, and which inspection reports on a driver's signature?"
- "Here is a rate confirmation. Set the load up." It reads the paper, finds or adds the customer and the
  facilities, creates the load and attaches the paper.
- "Who can cover the Memphis load on Monday, with the hours to do it?"
- "What can we invoice?"
- "Show me this week's unpaid invoices as a table." You can sort it, and select rows to talk about.
- "Show me trip TR-2026-0142."
- "How far is that truck from its next stop?" By road, unless your OllieFMS has routing turned off. An agent is
  given the miles, an estimate of the driving time without breaks or traffic, and the route's lines if it asks for
  them; it is shown no map. It isn't a truck navigator: don't drive by it.
- For drivers: "Where am I going, and what do I give them at the gate?" "I'm at the shipper." "Here is my fuel receipt."
  "What do other drivers say about this place?" "Tell the next driver the gate is on Elm Street."
- "Did anything change on my trip?" It tells you the old and the new, and lets the office know once you say you've got it.
  For the office: "Who hasn't confirmed the new appointment?"
- "Take me through my pre-trip." It asks, you look and answer, and nothing is sent until you type your name.
- "I have the signed delivery receipt for that load." It gives you a place to choose the file.
- "Tell me when a truck is running late." Your program has to support MCP events. It
  hears what other people did and what you did in the app, but not its own changes, unless it asks for them. If you
  have two agents that both follow and change the same records, they hear each other: tell them who does what.
- "Let our trucks' tablets send photos, except truck 12." It asks before it changes what tablets may do. It never
  sees the code that pairs a tablet.
- "How do we move our records over from OllieFMS v2?" It has the steps. An owner makes an account for the move first,
  and decides what the trial run leaves open.
- "Which tablets are low on battery, or have gone quiet?"
- "Who changed this trip, and with what?" "What did you change today?" The history names the person and the program, if
  your account may read it.

Tables, trips and the place for a file appear in programs that show MCP Apps. Elsewhere the agent answers in words, and
gives you a link for a file.

## What it can do

What you can do in OllieFMS. If it says you may not do something, your account can't either: an administrator can
change that. Passwords, secrets, codes for pairing a truck's tablet and mail server settings are kept out of conversations, so those stay in the app. Agents can't choose where your company's people sign in either.

Its tools come in three kinds, so your program can treat them differently:

- **Reading** changes nothing. It is safe to always allow.
- **Changes** add or alter a record, and can be put right afterwards. On a load with customer tracking switched on,
  a dispatch, a check call or a stop's time is also shown, and may be emailed, to the customer.
- **Lasting changes** delete, cancel, send something to people outside, choose who is
  kept informed, move money, or change who has access. Keep
  these on "ask me".

Watch what it does, as you would a new hire. Papers and notes come from other people, and one could contain words
meant to mislead an agent. It is told to ignore those, but the last look at a payment or an email should be yours.

## To stop it

Remove the connector in your program. For a program you no longer have, ask your administrator to sign you out
everywhere in OllieFMS.
