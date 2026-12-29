import assert from 'node:assert/strict';
import { readdirSync, readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const clientRoot = dirname(fileURLToPath(import.meta.url));
const cliPath = resolve(clientRoot, 'node_modules/@angular/cli/bin/ng.js');
const versionScript = resolve(clientRoot, 'scripts/write-version.mjs');
const outputRoot = mkdtempSync(join(tmpdir(), 'ourlife-build-config-'));
const hostedUrl = 'https://mpywthnrnpuaiircjayd.supabase.co';
const hostedKey = 'sb_publishable_U9UvW8HGB6Zg67naPjpsWA_vIaaPiY1';
const localUrl = 'http://127.0.0.1:54321';
const localKey = 'sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH';

function collectBrowserAssets(directory) {
    return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) return collectBrowserAssets(path);
        return /\.(?:css|html|js|json|map)$/i.test(entry.name) ? [path] : [];
    });
}

function findEmittedFile(directory, fileName) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) {
            const nested = findEmittedFile(path, fileName);
            if (nested) return nested;
        } else if (entry.name === fileName) {
            return path;
        }
    }
    return undefined;
}

function parseTagAttributes(tag) {
    return Object.fromEntries(
        [...tag.matchAll(/([a-zA-Z-]+)="([^"]*)"/g)].map(([, name, value]) => [name, value]),
    );
}

const requiredHeadMetas = [
    ['viewport', 'width=device-width, initial-scale=1, viewport-fit=cover'],
    ['theme-color', '#101713'],
    ['mobile-web-app-capable', 'yes'],
    ['apple-mobile-web-app-capable', 'yes'],
    ['apple-mobile-web-app-title', 'OurLife'],
    ['apple-mobile-web-app-status-bar-style', 'black-translucent'],
];

function verifyInstalledIosHead(outputPath, configuration) {
    const indexPath = findEmittedFile(outputPath, 'index.html');
    assert.ok(indexPath, `${configuration} build emitted no index.html`);
    const html = readFileSync(indexPath, 'utf8');
    const head = html.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i)?.[1] ?? '';

    const metas = [...head.matchAll(/<meta\b[^>]*>/gi)].map(([tag]) => parseTagAttributes(tag));
    for (const [name, content] of requiredHeadMetas) {
        assert.ok(
            metas.some((meta) => meta.name === name && meta.content === content),
            `${configuration} index.html is missing <meta name="${name}" content="${content}">`,
        );
    }

    const links = [...head.matchAll(/<link\b[^>]*>/gi)].map(([tag]) => parseTagAttributes(tag));
    assert.ok(
        links.some((link) => link.rel === 'apple-touch-icon' && link.sizes === '180x180' && link.href?.endsWith('icons/icon-180x180.png')),
        `${configuration} index.html is missing the 180x180 apple-touch-icon link`,
    );
    assert.ok(findEmittedFile(outputPath, 'icon-180x180.png'), `${configuration} build did not emit icons/icon-180x180.png`);

    const manifestPath = findEmittedFile(outputPath, 'manifest.webmanifest');
    assert.ok(manifestPath, `${configuration} build emitted no manifest.webmanifest`);
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    const manifestIcons = manifest.icons ?? [];
    assert.ok(
        manifestIcons.some((icon) => icon.sizes === '180x180' && icon.src?.endsWith('icons/icon-180x180.png')),
        `${configuration} manifest.webmanifest is missing the 180x180 icon`,
    );
    for (const icon of manifestIcons) {
        const fileName = icon.src?.split('/').pop();
        assert.ok(fileName && findEmittedFile(outputPath, fileName), `${configuration} manifest icon ${icon.src} was not emitted`);
    }

    console.log(`Verified ${configuration} installed-iOS head, viewport, and manifest icons.`);
}

function containsServiceRoleJwt(bundle) {
    const jwtPattern = /\b[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\b/g;
    return [...bundle.matchAll(jwtPattern)].some(([token]) => {
        const [, payload] = token.split('.');
        try {
            return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')).role === 'service_role';
        } catch {
            return false;
        }
    });
}

function verifyVersionStamp(outputPath, configuration) {
    const versionPath = findEmittedFile(outputPath, 'version.json');
    assert.ok(versionPath, `${configuration} build emitted no version.json`);
    const versionInfo = JSON.parse(readFileSync(versionPath, 'utf8'));
    const packageVersion = JSON.parse(readFileSync(join(clientRoot, 'package.json'), 'utf8')).version;
    assert.deepEqual(
        versionInfo,
        { version: packageVersion },
        `${configuration} version.json does not match the package.json version`,
    );
}

function verifyBuild(configuration, expectedValues, excludedValues) {
    const outputPath = join(outputRoot, configuration);
    const result = spawnSync(process.execPath, [
        cliPath,
        'build',
        '--configuration',
        configuration,
        '--output-path',
        outputPath,
    ], { cwd: clientRoot, stdio: 'inherit' });

    if (result.error) throw result.error;
    assert.equal(result.status, 0, `Angular ${configuration} build failed`);

    const assets = collectBrowserAssets(outputPath);
    assert.ok(assets.length > 0, `Angular ${configuration} build emitted no browser assets`);
    verifyVersionStamp(outputPath, configuration);
    const bundle = assets.map((asset) => readFileSync(asset, 'utf8')).join('\n');

    for (const value of expectedValues) {
        assert.ok(bundle.includes(value), `${configuration} bundle is missing ${value}`);
    }
    for (const value of excludedValues) {
        assert.ok(!bundle.includes(value), `${configuration} bundle unexpectedly includes ${value}`);
    }
    const containsSecretKey = /sb_secret_[A-Za-z0-9_-]+/.test(bundle);
    assert.ok(!containsSecretKey && !containsServiceRoleJwt(bundle), `${configuration} bundle contains an administrative Supabase credential`);

    verifyInstalledIosHead(outputPath, configuration);
    console.log(`Verified ${configuration} Supabase configuration and browser assets.`);
}

const versionResult = spawnSync(process.execPath, [versionScript], { cwd: clientRoot, stdio: 'inherit' });
if (versionResult.error) throw versionResult.error;
assert.equal(versionResult.status, 0, 'version stamp generation failed');

try {
    verifyBuild('development', [localUrl, localKey, 'Sign in with email', 'current-password'], [hostedUrl, hostedKey]);
    verifyBuild('production', [hostedUrl, hostedKey, 'Continue with Google'], [localUrl, localKey, 'Sign in with email', 'current-password']);
} finally {
    rmSync(outputRoot, { recursive: true, force: true });
}
