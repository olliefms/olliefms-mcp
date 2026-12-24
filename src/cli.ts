#!/usr/bin/env node
import { ConfigError, readConfig, servesMany } from "./config.js";
import { startHttp } from "./http.js";
import { VERSION } from "./server.js";
import { SkillShelf } from "./skills.js";
import { CALLBACK, login, logout, runStdio } from "./stdio.js";

const USAGE = `olliefms-mcp ${VERSION}: connects agents to an OllieFMS server

  olliefms-mcp serve    Serve every signed-in user over HTTP, beside the OllieFMS server
  olliefms-mcp stdio    Serve one agent on this computer (the agent's program starts this itself)
  olliefms-mcp login    Sign in through the browser, for stdio
  olliefms-mcp logout   Forget that sign-in

OLLIE_URL is the OllieFMS server's address. login, logout and stdio also need OLLIE_CLIENT_ID, a client
registered with the redirect address ${CALLBACK}; with OLLIE_CLIENT_SECRET, stdio runs as a service
account and needs no login. docs/setup.md lists every setting.`;

async function main(command: string | undefined): Promise<void> {
  if (!command || !["serve", "stdio", "login", "logout"].includes(command)) {
    console.error(USAGE);
    process.exitCode = command === "--help" || command === "help" ? 0 : 2;
    return;
  }
  const config = readConfig(process.env);
  if (command === "serve") {
    const { close } = await startHttp(config, await SkillShelf.load());
    console.error(`Serving ${config.url}/mcp on ${config.host}:${config.port}`);
    const stop = () => {
      // Calls that are running get their answers, within the ten seconds Docker and Cloud Run give. Streams never end
      // by themselves, and programs that follow one wait for the next copy, so with them it is quicker.
      setTimeout(() => process.exit(0), 9_000).unref();
      void close(config.streams ? 2_000 : 7_000).then(() => process.exit(0));
    };
    process.once("SIGTERM", stop);
    process.once("SIGINT", stop);
    return;
  }
  if (servesMany(config)) throw new ConfigError(`${command} needs one company's address in OLLIE_URL`);
  const clientId = process.env.OLLIE_CLIENT_ID;
  if (!clientId) throw new ConfigError(`${command} needs OLLIE_CLIENT_ID`);
  if (command === "login") return login(config.url, clientId, (line) => console.error(line));
  if (command === "logout") return logout(config.url, clientId);
  await runStdio(
    config,
    { clientId, clientSecret: process.env.OLLIE_CLIENT_SECRET || undefined },
    await SkillShelf.load(),
  );
}

main(process.argv[2]).catch((error: unknown) => {
  const known = error instanceof ConfigError || (error as { signedOut?: boolean }).signedOut;
  console.error(known ? (error as Error).message : error);
  if ((error as { signedOut?: boolean }).signedOut && process.argv[2] === "stdio")
    console.error("Run olliefms-mcp login to sign in.");
  process.exitCode = 1;
});
