import assert from 'node:assert/strict';
import { readdirSync, readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const clientRoot = dirname(fileURLToPath(import.meta.url));
const cliPath = resolve(clientRoot, 'node_modules/@angular/cli/bin/ng.js');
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
    const bundle = assets.map((asset) => readFileSync(asset, 'utf8')).join('\n');

    for (const value of expectedValues) {
        assert.ok(bundle.includes(value), `${configuration} bundle is missing ${value}`);
    }
    for (const value of excludedValues) {
        assert.ok(!bundle.includes(value), `${configuration} bundle unexpectedly includes ${value}`);
    }
    const containsSecretKey = /sb_secret_[A-Za-z0-9_-]+/.test(bundle);
    assert.ok(!containsSecretKey && !containsServiceRoleJwt(bundle), `${configuration} bundle contains an administrative Supabase credential`);

    console.log(`Verified ${configuration} Supabase configuration and browser assets.`);
}

try {
    verifyBuild('development', [localUrl, localKey, 'Sign in with email', 'current-password'], [hostedUrl, hostedKey]);
    verifyBuild('production', [hostedUrl, hostedKey, 'Continue with Google'], [localUrl, localKey, 'Sign in with email', 'current-password']);
} finally {
    rmSync(outputRoot, { recursive: true, force: true });
}
