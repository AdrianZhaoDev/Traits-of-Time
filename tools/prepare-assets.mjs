import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { assetFiles, publicRoot } from "./asset-manifest.mjs";

const MAX_GENERATED_PNG_BYTES = 3.5 * 1024 * 1024;
let totalBytes = 0;
let pngBytes = 0;

for (const asset of assetFiles) {
  const path = resolve(publicRoot, asset);
  const information = await stat(path).catch((error) => {
    if (error.code === "ENOENT") throw new Error(`缺少必需的本地素材：${path}`, { cause: error });
    throw error;
  });
  if (!information.isFile()) throw new Error(`本地素材不是文件：${path}`);
  if (information.size === 0) throw new Error(`本地素材为空文件：${path}`);
  totalBytes += information.size;
  if (asset.endsWith(".png")) pngBytes += information.size;
  if (asset.endsWith(".json")) {
    const raw = await readFile(path, "utf8");
    JSON.parse(raw);
  }
}

if (pngBytes > MAX_GENERATED_PNG_BYTES) {
  throw new Error(`PNG 素材总大小超限：${pngBytes} 字节（上限 ${MAX_GENERATED_PNG_BYTES} 字节）`);
}

console.info(`已校验 ${assetFiles.length} 个本地素材（总计 ${totalBytes} 字节，PNG ${pngBytes} 字节）。`);
