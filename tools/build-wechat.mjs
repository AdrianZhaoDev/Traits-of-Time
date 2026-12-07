import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";
import { build } from "esbuild";
import { projectRoot, publicRoot } from "./asset-manifest.mjs";

const outputRoot = resolve(projectRoot, "dist-wechat");
const packageLimit = 4 * 1024 * 1024;
const totalLimit = 30 * 1024 * 1024;
const appId = process.env.WECHAT_APPID?.trim() || "touristappid";
const adUnitId = process.env.WECHAT_REWARDED_AD_UNIT_ID?.trim() || "";
if (appId !== "touristappid" && !/^wx[\da-f]{16}$/.test(appId)) {
  throw new Error("WECHAT_APPID 必须是微信后台的小游戏 AppID。");
}
if (adUnitId && (appId === "touristappid" || !/^adunit-[\da-f]{16}$/.test(adUnitId))) {
  throw new Error("激励视频需要正式 WECHAT_APPID 和微信后台的 WECHAT_REWARDED_AD_UNIT_ID。");
}
const subpackages = [
  { name: "art", root: "media/art/" },
  { name: "audio", root: "media/audio/" },
  { name: "fx", root: "media/fx/" },
];

async function filesIn(directory) {
  const files = [];
  const entries = (await readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name, "en"));
  for (const entry of entries) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) files.push(...await filesIn(path));
    else if (entry.isFile()) files.push(path);
  }
  return files;
}

await rm(outputRoot, { recursive: true, force: true });
await mkdir(outputRoot, { recursive: true });
try {
  await build({
    absWorkingDir: projectRoot,
    entryPoints: ["src/wechat.ts"],
    outfile: "dist-wechat/application.js",
    bundle: true,
    platform: "browser",
    format: "cjs",
    target: "es2018",
    minify: true,
    sourcemap: false,
    legalComments: "eof",
    define: {
      "import.meta.env.BASE_URL": '"./"',
      "process.env.NODE_ENV": '"production"',
      __WECHAT_REWARDED_AD_UNIT_ID__: JSON.stringify(adUnitId),
    },
    logLevel: "info",
  });
  const branding = resolve(publicRoot, "art", "branding");
  const favicon = resolve(branding, "avatar.png");
  let hasOtherBranding = false;
  try {
    hasOtherBranding = (await readdir(branding)).some((name) => name !== "avatar.png");
  } catch {
    hasOtherBranding = false;
  }
  const fxDataJson = resolve(publicRoot, "fx", "data.json");
  const fxUnusedCandle = resolve(publicRoot, "fx", "FX_MING_CANDLE.png");
  for (const group of ["art", "audio", "fx"]) {
    await cp(resolve(publicRoot, group), resolve(outputRoot, "media", group), {
      recursive: true,
      filter: group === "art"
        ? (source) => source !== favicon && (source !== branding || hasOtherBranding)
        : group === "fx"
          ? (source) => source !== fxDataJson && source !== fxUnusedCandle
          : undefined,
    });
  }
  await cp(resolve(projectRoot, "licenses"), resolve(outputRoot, "licenses"), { recursive: true });

  // Directory subpackages require game.js even when they contain only resources.
  for (const entry of subpackages) {
    const path = resolve(outputRoot, entry.root, "game.js");
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, '"use strict";\n// Package entry: local resources are activated by wx.loadSubpackage.\n');
  }
  const prelude = await readFile(resolve(projectRoot, "tools/wechat-prelude.cjs"), "utf8");
  const bootstrap = `${prelude}\n
const launchedAt = Date.now();
const packageNames = ${JSON.stringify(subpackages.map((entry) => entry.name))};
function reportStartupError(error) {
  wx.hideLoading();
  console.error("小游戏启动失败", error);
  wx.showModal({ title: "加载失败", content: "本地游戏分包未能加载，请关闭后重新进入。", showCancel: false });
}
if (typeof wx.loadSubpackage !== "function") {
  reportStartupError(new Error("需要支持 wx.loadSubpackage 的微信基础库（2.1.0 或以上）。"));
} else {
  wx.showLoading({ title: "载入时空", mask: true });
  // The mini-game ES2020 runtime does not provide Promise.withResolvers.
  Promise.all(packageNames.map(function(name) {
    return new Promise(function(resolve, reject) {
      wx.loadSubpackage({ name: name, success: resolve, fail: reject });
    });
  })).then(function() {
    wx.hideLoading();
    return require("./application.js").startWechat(launchedAt);
  }).catch(reportStartupError);
}
`;
  await writeFile(resolve(outputRoot, "game.js"), bootstrap);
  await writeFile(resolve(outputRoot, "game.json"), `${JSON.stringify({ deviceOrientation: "portrait", showStatusBar: false, subpackages }, null, 2)}\n`);
  await writeFile(resolve(outputRoot, "project.config.json"), `${JSON.stringify({
    description: "穿越了这次我带大喇叭逆袭 原生 Canvas 小游戏",
    projectname: "穿越了这次我带大喇叭逆袭",
    appid: appId,
    compileType: "game",
    miniprogramRoot: "./",
    libVersion: adUnitId ? "3.7.7" : "3.4.9",
    setting: { urlCheck: false, es6: false, enhance: false, minified: false, postcss: false },
  }, null, 2)}\n`);

  const sizes = new Map([["main", 0], ...subpackages.map((entry) => [entry.name, 0])]);
  let total = 0;
  for (const path of await filesIn(outputRoot)) {
    const name = relative(outputRoot, path).split("\\").join("/");
    const owner = subpackages.find((entry) => name.startsWith(entry.root))?.name ?? "main";
    const bytes = (await stat(path)).size;
    sizes.set(owner, sizes.get(owner) + bytes);
    total += bytes;
  }
  for (const [name, bytes] of sizes) {
    console.info(`${name}: ${bytes} bytes / ${packageLimit} bytes`);
    if (bytes > packageLimit) throw new Error(`${name} 包超过 4MiB：${bytes} 字节，拒绝输出超限小游戏。`);
  }
  if (total > totalLimit) throw new Error(`小游戏总包超过 30MiB：${total} 字节。`);
  const mode = appId === "touristappid" ? "游客本地导入" : "正式账号配置";
  console.info(`微信小游戏已生成：dist-wechat（总计 ${total} 字节，${mode}）。`);
} catch (error) {
  await rm(outputRoot, { recursive: true, force: true });
  throw error;
}
