import { cp, rm } from 'node:fs/promises';

// The committed directory is the only source for browser and desktop notices.
await rm(new URL('../dist/third-party-notices/', import.meta.url), { recursive: true, force: true });
await cp(new URL('../third-party-notices/', import.meta.url), new URL('../dist/third-party-notices/', import.meta.url), { recursive: true });
