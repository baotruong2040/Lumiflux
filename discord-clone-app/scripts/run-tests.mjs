import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const appRoot = path.resolve(__dirname, '..')
const testsDir = path.join(appRoot, 'tests')
const rolldownCli = path.join(appRoot, 'node_modules', 'rolldown', 'bin', 'cli.mjs')

if (!fs.existsSync(rolldownCli)) {
  console.error(`Missing rolldown CLI at ${rolldownCli}. Run npm install first.`)
  process.exit(1)
}

const testFiles = fs
  .readdirSync(testsDir)
  .filter((name) => name.endsWith('.test.ts'))
  .sort()

if (testFiles.length === 0) {
  console.error(`No *.test.ts files found in ${testsDir}`)
  process.exit(1)
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lumiflux-web-tests-'))

try {
  const bundledFiles = []
  for (const file of testFiles) {
    const inputPath = path.join(testsDir, file)
    const outPath = path.join(tmpDir, file.replace(/\.test\.ts$/, '.test.mjs'))
    execFileSync(
      process.execPath,
      [rolldownCli, inputPath, '--format', 'esm', '--platform', 'node', '--file', outPath],
      {
        cwd: appRoot,
        stdio: 'pipe',
      },
    )
    bundledFiles.push(outPath)
  }

  execFileSync(process.execPath, ['--test', '--test-reporter=spec', ...bundledFiles], {
    cwd: appRoot,
    stdio: 'inherit',
  })
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true })
}
