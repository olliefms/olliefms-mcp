// Puts the page shown in conversations into one file, dist/view.html: programs load it with no address to fetch from.
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = new URL("../", import.meta.url);
const { outputFiles, metafile } = await build({
  entryPoints: [fileURLToPath(new URL("views/main.ts", root))],
  absWorkingDir: fileURLToPath(root),
  bundle: true,
  minify: true,
  format: "iife",
  target: "es2022",
  legalComments: "none",
  write: false,
  metafile: true,
});
const script = outputFiles[0].text.replaceAll("</script", "<\\/script");
const style = await readFile(new URL("views/view.css", root), "utf8");
const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>OllieFMS</title><style>${style}</style></head>
<body><main id="view"><p role="status">Loading…</p></main><script>${script}</script></body></html>
`;
await mkdir(new URL("dist/", root), { recursive: true });
await writeFile(new URL("dist/view.html", root), html);

// The packages inside it, with the notices their licences ask to be kept.
const packages = new Set(
  Object.keys(metafile.inputs).flatMap(
    (path) => /^(?:.*\/)?node_modules\/(?:@[^/]+\/)?[^/]+/.exec(path)?.[0] ?? [],
  ),
);
const notices = await Promise.all(
  [...packages].sort().map(async (path) => {
    const folder = new URL(`${path}/`, root);
    const file = (await readdir(folder)).find((name) => /^licen[cs]e/i.test(name));
    if (!file) throw new Error(`${path} has no licence to show`);
    return `${path.replace(/^.*node_modules\//, "")}\n\n${await readFile(new URL(file, folder), "utf8")}`;
  }),
);
await writeFile(new URL("dist/view-licences.txt", root), notices.join("\n\n----\n\n"));
