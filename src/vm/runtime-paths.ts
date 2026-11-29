import { dependencies } from "../../package.json";

// Version the directory so relative JS imports and WASM URLs change together.
export const runtimePaths = {
  unkernel: `vendor/unkernel/${dependencies.unkernel}/`,
  wland: `vendor/wland/${dependencies.wland}/`,
};
