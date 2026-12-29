#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { chromium } from 'playwright';
import { EditorCore, type EditorCommand } from '../editor/core/EditorCore';
import { createEmptyDocument, parseDocument, serializeDocument, validateDocument } from '../editor/models/document';
import { renderDocumentToHtml } from '../editor/renderer/SvgRenderer';

interface CliOptions {
  [key: string]: string | boolean | undefined;
}

function parseArgs(argv: string[]): { command: string | undefined; positional: string[]; options: CliOptions } {
  const [command, ...rest] = argv;
  const positional: string[] = [];
  const options: CliOptions = {};
  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = rest[index + 1];
      if (!next || next.startsWith('--')) options[key] = true;
      else {
        options[key] = next;
        index += 1;
      }
    } else {
      positional.push(token);
    }
  }
  return { command, positional, options };
}

function usage(): void {
  console.log(`Wriven Studio design CLI

Usage:
  design create --width 1080 --height 1080 --output poster.design.json
  design inspect poster.design.json
  design validate poster.design.json
  design apply poster.design.json commands.json --output poster.design.json
  design render poster.design.json --output poster.png [--format png|jpeg] [--scale 1]

commands.json can be either an array of commands or:
  { "transaction": true, "name": "Create banner", "commands": [...] }

Asset import commands accept asset.path in addition to asset.dataUrl.
`);
}

function numberOption(options: CliOptions, key: string, fallback: number): number {
  const value = Number(options[key]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function mimeTypeFor(path: string): string {
  const extension = extname(path).toLowerCase();
  if (extension === '.png') return 'image/png';
  if (extension === '.webp') return 'image/webp';
  if (extension === '.jpg' || extension === '.jpeg') return 'image/jpeg';
  return 'application/octet-stream';
}

async function hydrateAssetPaths(commands: EditorCommand[]): Promise<EditorCommand[]> {
  const hydrated: EditorCommand[] = [];
  for (const command of commands) {
    if (command.type !== 'asset.import') {
      hydrated.push(command);
      continue;
    }
    const payload = structuredClone(command.payload ?? {});
    const asset = payload.asset as Record<string, unknown> | undefined;
    if (asset?.path && typeof asset.path === 'string' && !asset.dataUrl) {
      const bytes = await readFile(asset.path);
      asset.mimeType = asset.mimeType ?? mimeTypeFor(asset.path);
      asset.name = asset.name ?? asset.path.split('/').pop();
      asset.dataUrl = `data:${asset.mimeType};base64,${bytes.toString('base64')}`;
      delete asset.path;
    }
    hydrated.push({ ...command, payload });
  }
  return hydrated;
}

async function loadDocument(path: string) {
  return parseDocument(await readFile(path, 'utf8'));
}

async function saveDocument(path: string, core: EditorCore): Promise<void> {
  await writeFile(path, serializeDocument(validateDocument(core.getDocument())), 'utf8');
}

async function renderDocument(inputPath: string, outputPath: string, format: 'png' | 'jpeg', scale: number): Promise<void> {
  const document = await loadDocument(inputPath);
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({
    viewport: {
      width: Math.ceil(document.width * scale),
      height: Math.ceil(document.height * scale),
    },
    deviceScaleFactor: scale,
  });
  await page.setContent(renderDocumentToHtml(document), { waitUntil: 'load' });
  await page.screenshot({
    path: outputPath,
    type: format,
    quality: format === 'jpeg' ? 92 : undefined,
    clip: { x: 0, y: 0, width: document.width, height: document.height },
  });
  await browser.close();
}

async function main(): Promise<void> {
  const { command, positional, options } = parseArgs(process.argv.slice(2));
  if (!command || command === 'help' || options.help) {
    usage();
    return;
  }

  if (command === 'create') {
    const width = numberOption(options, 'width', 1080);
    const height = numberOption(options, 'height', 1080);
    const name = String(options.name ?? 'Untitled Design');
    const output = String(options.output ?? positional[0] ?? 'untitled.design.json');
    const core = new EditorCore(createEmptyDocument(width, height, name));
    await saveDocument(output, core);
    console.log(JSON.stringify({ ok: true, output, width, height }, null, 2));
    return;
  }

  const input = positional[0];
  if (!input) throw new Error(`Missing input document for command "${command}"`);
  const document = await loadDocument(input);
  const core = new EditorCore(document);

  if (command === 'inspect') {
    console.log(JSON.stringify(core.inspect(), null, 2));
    return;
  }

  if (command === 'validate') {
    const checks = typeof options.checks === 'string' ? options.checks.split(',') : undefined;
    const result = core.validate(checks);
    console.log(JSON.stringify(result, null, 2));
    if (!result.valid) process.exitCode = 2;
    return;
  }

  if (command === 'apply') {
    const commandsPath = positional[1];
    if (!commandsPath) throw new Error('Missing commands.json path');
    const raw = JSON.parse(await readFile(commandsPath, 'utf8')) as { transaction?: boolean; name?: string; commands?: EditorCommand[] } | EditorCommand[];
    const isTransaction = !Array.isArray(raw) && Boolean(raw.transaction);
    const commands = Array.isArray(raw) ? raw : raw.commands ?? [];
    if (!commands.length) throw new Error('commands.json does not contain any commands');
    const hydrated = await hydrateAssetPaths(commands);
    const dryRun = Boolean(options['dry-run']);
    const executionCore = dryRun ? new EditorCore(document) : core;
    const result = isTransaction
      ? executionCore.transaction((raw as { name?: string }).name ?? 'CLI transaction', hydrated, false)
      : (() => {
          const results = hydrated.map((item) => executionCore.execute(item));
          return {
            ok: results.every((item) => item.ok),
            name: 'CLI commands',
            revision: executionCore.revision,
            results,
          };
        })();
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) process.exitCode = 2;
    if (!options['dry-run'] && result.ok) {
      const output = String(options.output ?? input);
      await saveDocument(output, core);
    }
    return;
  }

  if (command === 'render') {
    const output = String(options.output ?? 'design.png');
    const formatOption = String(options.format ?? (output.endsWith('.jpg') || output.endsWith('.jpeg') ? 'jpeg' : 'png'));
    if (formatOption !== 'png' && formatOption !== 'jpeg') throw new Error('--format must be png or jpeg');
    const scale = numberOption(options, 'scale', 1);
    await renderDocument(input, output, formatOption, scale);
    console.log(JSON.stringify({ ok: true, output, format: formatOption, scale }, null, 2));
    return;
  }

  throw new Error(`Unknown command: ${command}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
