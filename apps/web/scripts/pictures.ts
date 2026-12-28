// The Gallery's pictures for the app (OQ-116, screen 12). The public site makes one picture per
// Gallery pane from the pane's own code (apps/site/scripts/gallery-sync.ts, in
// apps/site/public/gallery/); the app shows the same files from its own origin, at
// /pane-pictures/<slug>.webp, so no page of the app asks another site for anything.
//
// The web image copies them in (apps/web/Dockerfile). This script is for `next dev`: it links
// public/pane-pictures to the site's folder, so nothing is copied and a new picture shows at once.
import { existsSync, lstatSync, mkdirSync, symlinkSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const web = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = join(web, '../site/public/gallery');
const target = join(web, 'public/pane-pictures');

function linked(): boolean {
  try {
    lstatSync(target);
    return true;
  } catch {
    return false;
  }
}

if (!linked() && existsSync(source)) {
  mkdirSync(dirname(target), { recursive: true });
  symlinkSync(relative(dirname(target), source), target, 'dir');
  console.log('pane pictures: linked public/pane-pictures to the site’s Gallery pictures');
}
