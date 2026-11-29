/**
 * Génère les illustrations vitrines des annonces sans photo (pictogrammes lucide, licence ISC).
 * Usage : npm run illustrations
 */
import fs from 'fs';
import path from 'path';
import { ILLUSTRATIONS, slugifyAdType } from '../src/utils/adIllustrations';

type IconNode = [string, Record<string, string>][];

const OUTPUT_DIRS = ['public/illustrations', 'admin/public/illustrations'];

async function loadIcon(name: string): Promise<IconNode> {
  const mod = await import(`../node_modules/lucide-react/dist/esm/icons/${name}.js`);
  return mod.__iconNode as IconNode;
}

function renderNode([tag, attrs]: IconNode[number]): string {
  const props = Object.entries(attrs)
    .filter(([key]) => key !== 'key')
    .map(([key, value]) => `${key}="${value}"`)
    .join(' ');
  return `<${tag} ${props}/>`;
}

/** Composition centrée : le motif reste entier même recadré au format carré. */
async function renderSvg(iconName: string, background: string, accent: string): Promise<string> {
  const icon = (await loadIcon(iconName)).map(renderNode).join('');
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" width="800" height="500">',
    `<rect width="800" height="500" fill="${background}"/>`,
    `<circle cx="400" cy="250" r="195" fill="${accent}" opacity="0.07"/>`,
    `<circle cx="400" cy="250" r="140" fill="#FFFFFF" opacity="0.9"/>`,
    `<g transform="translate(316 166) scale(7)" fill="none" stroke="${accent}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${icon}</g>`,
    `<g fill="${accent}" opacity="0.18"><circle cx="150" cy="105" r="14"/><circle cx="668" cy="388" r="22"/><circle cx="630" cy="110" r="8"/><circle cx="178" cy="396" r="9"/></g>`,
    '</svg>',
  ].join('');
}

async function main() {
  const files = new Map<string, string>();
  files.set('annonce.svg', await renderSvg('image', '#DCE3EA', '#475569'));
  for (const category of Object.values(ILLUSTRATIONS)) {
    files.set(`${category.slug}.svg`, await renderSvg(category.icon, category.background, category.accent));
    for (const [type, icon] of Object.entries(category.types)) {
      files.set(`${category.slug}-${slugifyAdType(type)}.svg`, await renderSvg(icon, category.background, category.accent));
    }
  }
  for (const dir of OUTPUT_DIRS) {
    fs.mkdirSync(dir, { recursive: true });
    for (const [name, svg] of files) fs.writeFileSync(path.join(dir, name), `${svg}\n`);
  }
  console.log(`${files.size} illustrations générées dans ${OUTPUT_DIRS.join(' et ')}.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
