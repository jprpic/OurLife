import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const clientRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const publicDir = join(clientRoot, 'public');
const VERSION_PATTERN = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;

function readPackageVersion() {
    const packageJson = JSON.parse(readFileSync(join(clientRoot, 'package.json'), 'utf8'));
    const version = typeof packageJson.version === 'string' ? packageJson.version.trim() : '';
    if (!VERSION_PATTERN.test(version)) {
        throw new Error(`package.json version "${version}" is not a semantic version (x.y.z).`);
    }
    return version;
}

const version = readPackageVersion();

mkdirSync(publicDir, { recursive: true });
writeFileSync(join(publicDir, 'version.json'), `${JSON.stringify({ version }, null, 2)}\n`);
console.log(`Wrote public/version.json (version ${version})`);
