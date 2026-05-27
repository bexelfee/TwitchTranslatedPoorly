import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const packagePath = resolve(rootDir, 'package.json');
const manifestPath = resolve(rootDir, 'manifest.json');
const packageLockPath = resolve(rootDir, 'package-lock.json');

const packageJson = JSON.parse(await readFile(packagePath, 'utf8'));
const manifestJson = JSON.parse(await readFile(manifestPath, 'utf8'));
const packageLockJson = JSON.parse(await readFile(packageLockPath, 'utf8'));

manifestJson.version = packageJson.version;
packageLockJson.version = packageJson.version;

if (packageLockJson.packages?.['']) {
    packageLockJson.packages[''].version = packageJson.version;
}

await writeFile(manifestPath, `${JSON.stringify(manifestJson, null, 4)}\n`, 'utf8');
await writeFile(packageLockPath, `${JSON.stringify(packageLockJson, null, 2)}\n`, 'utf8');

console.log(`Synced extension metadata to ${packageJson.version}`);
