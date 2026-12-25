import { readFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const currentDir = dirname(fileURLToPath(import.meta.url));

function resolveDataFile(filename: string): string {
  const candidates = [
    resolve(currentDir, "../../../../data", filename),
    resolve(currentDir, "../../../data", filename),
    resolve(process.cwd(), "../../data", filename),
    resolve(process.cwd(), "data", filename),
  ];

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }

  throw new Error(
    `Dataset file '${filename}' not found. Checked: ${candidates.join(", ")}`
  );
}

export function loadJsonDataset<T>(filename: string): T {
  const filePath = resolveDataFile(filename);
  return JSON.parse(readFileSync(filePath, "utf-8")) as T;
}
