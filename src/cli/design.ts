#!/usr/bin/env node
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { EditorCore, type EditorCommand } from '../editor/core/EditorCore';
import { commandRegistrySnapshot } from '../editor/core/commandRegistry';
import { createEmptyDocument } from '../editor/models/document';
import { hydrateAssetPaths, loadDocument, renderDocumentFile, renderDocumentImage, saveDocument } from '../editor/services/HeadlessDesignService';
import { generateVisuallyCheckedDesign } from '../editor/services/VisualGenerationQualityService';
import { nodeVisualCritiqueEnvironment } from '../editor/services/NodeVisualCritiqueService';
import { repairDesignVisually, summarizeVisualCritiqueRepair } from '../editor/visualCritique';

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
  design generate --prompt "Luxury coffee launch poster" --output poster.design.json [--visual] [--max-rounds 3]
  design inspect poster.design.json
  design validate poster.design.json
  design critique poster.design.json [--output repaired.design.json] [--preview-output preview.png] [--max-rounds 3] [--dry-run] [--structural]
  design apply poster.design.json commands.json --output poster.design.json
  design bulk poster.design.json rows.csv --output bulk.design.json
  design bind poster.design.json rows.csv --output bound.design.json
  design render poster.design.json --output poster.png [--format png|jpeg] [--scale 1] [--page-id page_1]
  design render bulk.design.json --all-pages --output-dir exports/pages [--scale 1]

commands.json can be either an array of commands or:
  { "transaction": true, "name": "Create banner", "commands": [...] }

Asset import commands accept asset.path in addition to asset.dataUrl.
`);
}

function numberOption(options: CliOptions, key: string, fallback: number): number {
  const value = Number(options[key]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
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

  if (command === 'commands') {
    console.log(JSON.stringify(commandRegistrySnapshot(), null, 2));
    return;
  }

  if (command === 'generate') {
    const width = numberOption(options, 'width', 1080);
    const height = numberOption(options, 'height', 1080);
    const output = String(options.output ?? positional[0] ?? 'generated.design.json');
    const prompt = String(options.prompt ?? positional.slice(1).join(' ') ?? '');
    const name = options.name === undefined ? undefined : String(options.name);
    if (options.visual) {
      const maxRounds = numberOption(options, 'max-rounds', 3);
      let generated;
      try {
        generated = await generateVisuallyCheckedDesign({ prompt, width, height, name }, { maxRounds });
      } catch (error) {
        console.log(JSON.stringify({
          ok: false,
          command: 'design.generate',
          mode: 'visual',
          error: error instanceof Error ? error.message : String(error),
        }, null, 2));
        process.exitCode = 2;
        return;
      }
      const visualCore = new EditorCore(generated.document);
      console.log(JSON.stringify({
        ok: true,
        command: 'design.generate',
        mode: 'visual',
        revision: visualCore.revision,
        data: { summary: generated.summary, inspection: visualCore.inspect(), visualMetrics: generated.visualMetrics },
      }, null, 2));
      await saveDocument(output, visualCore);
      return;
    }
    const core = new EditorCore(createEmptyDocument(width, height, 'Generated Design'));
    const result = core.execute({ type: 'design.generate', payload: { prompt, width, height, name } });
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) {
      process.exitCode = 2;
      return;
    }
    await saveDocument(output, core);
    return;
  }

  const input = positional[0];
  if (!input) throw new Error(`Missing input document for command "${command}"`);
  const document = await loadDocument(input);
  const core = new EditorCore(document);

  if (command === 'bulk' || command === 'bind') {
    const dataPath = positional[1] ?? (typeof options.data === 'string' ? options.data : undefined);
    if (!dataPath) throw new Error(`Missing CSV/JSON data path for command "${command}"`);
    const rows = await readFile(dataPath, 'utf8');
    const result = core.execute({
      type: command === 'bulk' ? 'bulk.generate' : 'data.apply',
      payload: { rows },
    });
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) {
      process.exitCode = 2;
      return;
    }
    const output = String(options.output ?? input);
    await saveDocument(output, core);
    return;
  }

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

  if (command === 'critique') {
    if (options.structural) {
      const result = core.execute({ type: 'design.critique', payload: {} });
      console.log(JSON.stringify(result, null, 2));
      if (!result.ok) process.exitCode = 2;
      return;
    }
    const maxRounds = numberOption(options, 'max-rounds', 3);
    const result = await repairDesignVisually(document, nodeVisualCritiqueEnvironment, { maxRounds });
    if (typeof options['preview-output'] === 'string' && result.finalAnalysis?.previewDataUrl) {
      await writeFile(String(options['preview-output']), Buffer.from(result.finalAnalysis.previewDataUrl.split(',')[1], 'base64'));
    }
    const output = result.ok && !options['dry-run'] ? String(options.output ?? input) : undefined;
    if (output) await saveDocument(output, new EditorCore(result.document));
    console.log(JSON.stringify({
      ...summarizeVisualCritiqueRepair(result),
      command: 'design.critique',
      output,
      previewOutput: typeof options['preview-output'] === 'string' ? String(options['preview-output']) : undefined,
    }, null, 2));
    if (!result.ok) process.exitCode = 2;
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
      ? executionCore.transaction((raw as { name?: string }).name ?? 'CLI transaction', hydrated, dryRun)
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
    if (options['all-pages']) {
      const outputDir = String(options['output-dir'] ?? `${input.replace(/\.(design\.)?json$/i, '')}-pages`);
      await mkdir(outputDir, { recursive: true });
      const extension = formatOption === 'jpeg' ? 'jpg' : 'png';
      const outputs: string[] = [];
      for (let index = 0; index < document.pages.length; index += 1) {
        const pageInfo = document.pages[index];
        const pageDocument = structuredClone(document);
        pageDocument.activePageId = pageInfo.id;
        const safeName = pageInfo.name.toLowerCase().replace(/[^a-z0-9-_]+/gi, '-').replace(/^-+|-+$/g, '') || 'page';
        const pageOutput = join(outputDir, `${String(index + 1).padStart(2, '0')}-${safeName}.${extension}`);
        await renderDocumentImage(pageDocument, formatOption, scale, pageOutput);
        outputs.push(pageOutput);
      }
      console.log(JSON.stringify({ ok: true, outputDir, format: formatOption, scale, pages: outputs.length, outputs }, null, 2));
      return;
    }
    const pageId = typeof options['page-id'] === 'string' ? String(options['page-id']) : undefined;
    await renderDocumentFile(input, output, formatOption, scale, pageId);
    console.log(JSON.stringify({ ok: true, output, format: formatOption, scale, pageId }, null, 2));
    return;
  }

  throw new Error(`Unknown command: ${command}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
