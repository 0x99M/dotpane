// sdk.js entry point (bundled to an IIFE by src/bin/build.ts).
import { installRuntime } from './runtime.ts';

installRuntime(window);
