// Usage: generate.ts   (reads output/pages.json)
import { readFile, writeFile } from "node:fs/promises";
import { generateTests } from "./engine/generate.ts";

const suite = await generateTests(JSON.parse(await readFile("output/pages.json", "utf8")));
await writeFile("tests/generated.json", JSON.stringify(suite, null, 2));
console.log("Saved to tests/generated.json");
