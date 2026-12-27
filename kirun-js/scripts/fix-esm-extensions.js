#!/usr/bin/env node
// TypeScript leaves relative imports as written ('./engine/Repository'), which a
// bundler accepts but a browser or Node loading the files directly does not.
// This adds the file extension to every relative import in the emitted modules:
//
//     node scripts/fix-esm-extensions.js dist/esm
const fs = require('fs');
const path = require('path');

const root = process.argv[2];
if (!root || !fs.existsSync(root)) {
    console.error('Usage: node scripts/fix-esm-extensions.js <folder of emitted modules>');
    process.exit(1);
}

// from './x'   import './x'   import('./x')   export ... from './x'
const SPECIFIER = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])(\.{1,2}\/[^'"]*)\2/g;

function resolve(file, specifier) {
    const target = path.resolve(path.dirname(file), specifier);
    if (fs.existsSync(target + '.js')) return specifier + '.js';
    if (fs.existsSync(path.join(target, 'index.js'))) return specifier.replace(/\/?$/, '/index.js');
    if (fs.existsSync(target) && fs.statSync(target).isFile()) return specifier;
    throw new Error(`${file}: cannot resolve '${specifier}'`);
}

function walk(dir) {
    let fixed = 0;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const file = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            fixed += walk(file);
            continue;
        }
        if (!entry.name.endsWith('.js')) continue;

        const code = fs.readFileSync(file, 'utf8');
        const out = code.replace(
            SPECIFIER,
            (_, lead, quote, specifier) => `${lead}${quote}${resolve(file, specifier)}${quote}`,
        );
        if (out !== code) {
            fs.writeFileSync(file, out);
            fixed++;
        }
    }
    return fixed;
}

console.log(`Added extensions to the relative imports of ${walk(root)} files in ${root}`);
