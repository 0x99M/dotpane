// Writes dist/runtime/{frame.html,sdk.js,dash.d.ts,runtime.json}.
import { buildRuntimeAssets, DIST_RUNTIME_DIR, writeRuntimeAssets } from '../assets.ts';

const assets = await buildRuntimeAssets();
writeRuntimeAssets(assets);
console.log(
  `sdk: runtime ${assets.buildId}, sdk.js ${String(assets.sdkJs.length)} bytes → ${DIST_RUNTIME_DIR.pathname}`,
);
