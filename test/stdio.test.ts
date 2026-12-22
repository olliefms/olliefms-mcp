import { mkdtemp, readdir, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { fileLock } from "../src/stdio.js";

it("lets one program at a time renew a sign-in, even past a lock left behind", async () => {
  const folder = await mkdtemp(join(tmpdir(), "mcp-lock-"));
  for (let round = 0; round < 10; round++) {
    const file = join(folder, `tokens-${round}`);
    await writeFile(`${file}.lock`, "gone");
    await utimes(`${file}.lock`, 0, 0);
    let holders = 0;
    const turn = async () => {
      holders += 1;
      expect(holders).toBe(1);
      await new Promise((resolve) => setTimeout(resolve, 2));
      holders -= 1;
    };
    await Promise.all([1, 2, 3, 4].map(() => fileLock(file)(turn)));
  }
  expect(await readdir(folder)).toEqual([]);
});
