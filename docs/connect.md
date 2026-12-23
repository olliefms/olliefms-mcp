# Connect an agent

Your administrator gives you the address, such as `https://fleet.example.com/mcp`, and a client id if your program
needs one. You sign in with your own OllieFMS account.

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

OllieFMS may then ask whether the program may act for you. If you entered no client id, it also shows where the
program comes from, such as claude.ai. Allow it only if you started this yourself just now.

**On your own computer,** when the server can't be reached from the internet: see
[On one computer](setup.md#on-one-computer).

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
  given the miles, and the route's lines if it asks for them; it is shown no map. It isn't a truck navigator: don't
  drive by it.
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
- "Which tablets are low on battery, or haven't reported today?"
- "Who changed this trip, and with what?" "What did you change today?" The history names the person and the program, if
  your account may read it.

Tables, trips and the place for a file appear in programs that show MCP Apps. Elsewhere the agent answers in words, and
gives you a link for a file.

## What it can do

What you can do in OllieFMS. If it says you may not do something, your account can't either: an administrator can
change that. Passwords, secrets, codes for pairing a truck's tablet and mail server settings are kept out of conversations, so those stay in the app.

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
