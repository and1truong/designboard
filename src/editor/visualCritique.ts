import { EditorCore, type EditorCommand } from './core/EditorCore';
import { validatePayloadForCommand } from './core/commandRegistry';
import { critiqueDocument, type DesignCritiqueFinding, type DesignCritiqueReport } from './critique';
import type { DesignQualityIssue } from './generation';
import { getPageFrame, validateDocument, type DesignDocument, type TextElement } from './models/document';

export interface RasterDesignQualityReport {
  passed: boolean;
  issues: DesignQualityIssue[];
  metrics?: unknown;
}

export interface VisualCritiqueEnvironment {
  renderPreview(document: DesignDocument): Promise<string>;
  evaluateRaster(document: DesignDocument): Promise<RasterDesignQualityReport>;
}

export interface VisualCritiqueAnalysis {
  provider: string;
  passed: boolean;
  critique: DesignCritiqueReport;
  structural: DesignCritiqueReport;
  raster: RasterDesignQualityReport;
  previewDataUrl: string;
}

export interface DesignVisualCritiqueProviderInput {
  document: DesignDocument;
  round: number;
  structural: DesignCritiqueReport;
  raster: RasterDesignQualityReport;
  previewDataUrl: string;
  previousFindings: DesignCritiqueFinding[];
}

export interface DesignVisualCritiqueProviderResult {
  findings: DesignCritiqueFinding[];
  notes?: string[];
}

export interface DesignVisualCritiqueProvider {
  id: string;
  critique(input: DesignVisualCritiqueProviderInput): DesignVisualCritiqueProviderResult | Promise<DesignVisualCritiqueProviderResult>;
}

export interface VisualCritiqueOptions {
  provider?: DesignVisualCritiqueProvider;
  maxRounds?: number;
  maxCommandsPerRound?: number;
}

export interface VisualCritiqueAttempt {
  round: number;
  passed: boolean;
  issueCodes: string[];
  commandCount: number;
}

export interface VisualCritiqueRepairResult {
  ok: boolean;
  provider: string;
  document: DesignDocument;
  changed: boolean;
  rolledBack: boolean;
  rounds: number;
  maxRounds: number;
  attempts: VisualCritiqueAttempt[];
  appliedCommands: EditorCommand[];
  finalAnalysis?: VisualCritiqueAnalysis;
  error?: string;
}

function luminanceHex(hex: string): number {
  const raw = hex.replace('#', '');
  const channels = [0, 2, 4].map((index) => Number.parseInt(raw.slice(index, index + 2), 16) / 255);
  if (channels.some((channel) => !Number.isFinite(channel))) return 1;
  const linear = channels.map((channel) => channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrastHex(first: string, second: string): number {
  const firstLuminance = luminanceHex(first);
  const secondLuminance = luminanceHex(second);
  return (Math.max(firstLuminance, secondLuminance) + 0.05) / (Math.min(firstLuminance, secondLuminance) + 0.05);
}

function rasterSuggestions(document: DesignDocument, issue: DesignQualityIssue): EditorCommand[] {
  if (!issue.elementId) return [];
  const element = document.elements.find((item) => item.id === issue.elementId && item.type === 'text') as TextElement | undefined;
  if (!element) return [];

  if (issue.code === 'TEXT_OVERFLOW') {
    const inkWidth = Number(issue.details?.semanticInkWidth ?? issue.details?.inkWidth ?? 0);
    const inkHeight = Number(issue.details?.semanticInkHeight ?? issue.details?.inkHeight ?? 0);
    if (inkWidth && inkHeight && element.fontSize > 10) {
      const scale = Math.min(0.95, element.width / Math.max(1, inkWidth + 4), element.height / Math.max(1, inkHeight + 2));
      const nextSize = Math.max(10, Math.floor(element.fontSize * scale));
      if (nextSize < element.fontSize) return [{ type: 'element.update', payload: { id: element.id, fontSize: nextSize } }];
    }
    const overflowY = Number(issue.details?.overflowYPx ?? 0);
    const frame = getPageFrame(document, element.pageId);
    if (overflowY > 0 && element.y + element.height + overflowY + 2 <= frame.height) {
      return [{ type: 'element.update', payload: { id: element.id, height: Math.ceil(element.height + overflowY + 2) } }];
    }
  }

  if (issue.code === 'LOW_CONTRAST') {
    const background = typeof issue.details?.backgroundColor === 'string' ? issue.details.backgroundColor : undefined;
    if (!background) return [];
    const dark = '#111827';
    const light = '#F8FAFC';
    const next = contrastHex(dark, background) >= contrastHex(light, background) ? dark : light;
    if (contrastHex(next, background) > contrastHex(element.color, background)) {
      return [{ type: 'element.update', payload: { id: element.id, color: next } }];
    }
  }

  return [];
}

function rasterFinding(document: DesignDocument, issue: DesignQualityIssue): DesignCritiqueFinding {
  return {
    id: `raster-${issue.code.toLowerCase().replace(/_/g, '-')}:${issue.elementId ?? 'document'}${issue.otherElementId ? `:${issue.otherElementId}` : ''}`,
    code: issue.code,
    severity: issue.severity,
    elementId: issue.elementId,
    otherElementId: issue.otherElementId,
    message: issue.message,
    source: 'raster',
    evidence: issue.details,
    suggestions: rasterSuggestions(document, issue),
  };
}

function rasterContrastEvaluatedElementIds(raster: RasterDesignQualityReport): Set<string> {
  const metrics = raster.metrics as { texts?: Array<{ elementId?: string; contrastEvaluated?: boolean }> } | undefined;
  return new Set((metrics?.texts ?? [])
    .filter((metric) => metric.contrastEvaluated && typeof metric.elementId === 'string')
    .map((metric) => metric.elementId as string));
}

function mergeFindings(document: DesignDocument, structural: DesignCritiqueReport, raster: RasterDesignQualityReport): DesignCritiqueFinding[] {
  const rasterFindings = raster.issues.map((issue) => rasterFinding(document, issue));
  const rasterKeys = new Set(rasterFindings.map((finding) => `${finding.code}:${finding.elementId ?? ''}`));
  const rasterContrastEvaluated = rasterContrastEvaluatedElementIds(raster);
  const structuralFindings = structural.findings.filter((finding) => {
    if (rasterKeys.has(`${finding.code}:${finding.elementId ?? ''}`)) return false;
    return !(finding.code === 'LOW_CONTRAST' && finding.elementId && rasterContrastEvaluated.has(finding.elementId));
  });
  return [...structuralFindings, ...rasterFindings].sort((first, second) => {
    if (first.severity !== second.severity) return first.severity === 'error' ? -1 : 1;
    return first.id.localeCompare(second.id);
  });
}

function summarize(findings: DesignCritiqueFinding[]): DesignCritiqueReport {
  const errorCount = findings.filter((finding) => finding.severity === 'error').length;
  return {
    passed: errorCount === 0,
    findings,
    summary: {
      errorCount,
      warningCount: findings.length - errorCount,
      suggestionCount: findings.reduce((total, finding) => total + finding.suggestions.length, 0),
    },
  };
}

export const offlineVisualCritiqueProvider: DesignVisualCritiqueProvider = {
  id: 'offline-visual-critique-v1',
  critique(input) {
    return { findings: mergeFindings(input.document, input.structural, input.raster) };
  },
};

export async function analyzeDesignVisually(
  documentInput: DesignDocument,
  environment: VisualCritiqueEnvironment,
  options: VisualCritiqueOptions & { round?: number; previousFindings?: DesignCritiqueFinding[] } = {},
): Promise<VisualCritiqueAnalysis> {
  const document = validateDocument(structuredClone(documentInput));
  const provider = options.provider ?? offlineVisualCritiqueProvider;
  const core = new EditorCore(document);
  const validation = core.validate();
  const structural = critiqueDocument(document, validation.issues);
  const [raster, previewDataUrl] = await Promise.all([
    environment.evaluateRaster(document),
    environment.renderPreview(document),
  ]);
  const providerResult = await provider.critique({
    document,
    round: options.round ?? 1,
    structural,
    raster,
    previewDataUrl,
    previousFindings: options.previousFindings ?? [],
  });
  const critique = summarize(providerResult.findings);
  return {
    provider: provider.id,
    passed: critique.passed,
    critique,
    structural,
    raster,
    previewDataUrl,
  };
}


export function summarizeVisualCritiqueRepair(result: VisualCritiqueRepairResult): Record<string, unknown> {
  const finalAnalysis = result.finalAnalysis;
  return {
    ok: result.ok,
    provider: result.provider,
    changed: result.changed,
    rolledBack: result.rolledBack,
    rounds: result.rounds,
    maxRounds: result.maxRounds,
    attempts: result.attempts,
    appliedCommands: result.appliedCommands,
    error: result.error,
    finalCritique: finalAnalysis?.critique,
    structuralCritique: finalAnalysis?.structural,
    rasterMetrics: finalAnalysis?.raster.metrics,
    rasterPassed: finalAnalysis?.raster.passed,
    preview: finalAnalysis ? {
      dataUrlLength: finalAnalysis.previewDataUrl.length,
      prefix: finalAnalysis.previewDataUrl.slice(0, 22),
    } : undefined,
  };
}

const REPAIR_COMMAND_TYPES = new Set(['element.update', 'transform.move', 'transform.resize']);

function commandSignature(command: EditorCommand): string {
  return JSON.stringify(command);
}

function sanitizeRepairCommands(document: DesignDocument, findings: readonly DesignCritiqueFinding[], maxCommands: number): { commands: EditorCommand[]; rejected: string[] } {
  const commands: EditorCommand[] = [];
  const rejected: string[] = [];
  const elementIds = new Set(document.elements.map((element) => element.id));
  const seen = new Set<string>();
  for (const finding of findings) {
    for (const suggestion of finding.suggestions) {
      const command = suggestion as EditorCommand;
      const signature = commandSignature(command);
      if (seen.has(signature)) continue;
      if (!REPAIR_COMMAND_TYPES.has(command.type)) {
        rejected.push(`${finding.id}:${command.type} is not an allowed visual repair command`);
        continue;
      }
      const payloadError = validatePayloadForCommand(command.type, command.payload ?? {});
      if (payloadError) {
        rejected.push(`${finding.id}:${payloadError}`);
        continue;
      }
      const id = command.payload?.id;
      if (typeof id !== 'string' || !elementIds.has(id)) {
        rejected.push(`${finding.id}:${command.type} does not target an existing element`);
        continue;
      }
      seen.add(signature);
      commands.push(command);
      if (commands.length >= maxCommands) return { commands, rejected };
    }
  }
  return { commands, rejected };
}

export async function repairDesignVisually(
  documentInput: DesignDocument,
  environment: VisualCritiqueEnvironment,
  options: VisualCritiqueOptions = {},
): Promise<VisualCritiqueRepairResult> {
  const original = validateDocument(structuredClone(documentInput));
  const working = new EditorCore(original);
  const provider = options.provider ?? offlineVisualCritiqueProvider;
  const maxRounds = Math.max(1, Math.min(3, Math.round(options.maxRounds ?? 3)));
  const maxCommands = Math.max(1, Math.min(30, Math.round(options.maxCommandsPerRound ?? 12)));
  const attempts: VisualCritiqueAttempt[] = [];
  const appliedCommands: EditorCommand[] = [];
  const usedSignatures = new Set<string>();
  let previousFindings: DesignCritiqueFinding[] = [];
  let finalAnalysis: VisualCritiqueAnalysis | undefined;
  let failure = 'Visual critique did not converge';

  for (let round = 1; round <= maxRounds; round += 1) {
    const analysis = await analyzeDesignVisually(working.getDocument(), environment, {
      provider,
      round,
      previousFindings,
    });
    finalAnalysis = analysis;
    const errorFindings = analysis.critique.findings.filter((finding) => finding.severity === 'error');
    const { commands, rejected } = sanitizeRepairCommands(working.getDocument(), errorFindings, maxCommands);
    attempts.push({
      round,
      passed: analysis.passed,
      issueCodes: analysis.critique.findings.map((finding) => finding.code),
      commandCount: commands.length,
    });
    if (analysis.passed) {
      const changed = appliedCommands.length > 0;
      return {
        ok: true,
        provider: analysis.provider,
        document: working.getDocument(),
        changed,
        rolledBack: false,
        rounds: round,
        maxRounds,
        attempts,
        appliedCommands,
        finalAnalysis,
      };
    }
    if (!commands.length) {
      failure = rejected.length ? `Visual critique produced no safe repair commands: ${rejected[0]}` : 'Visual critique found errors but produced no repair commands';
      break;
    }
    const signatures = commands.map(commandSignature);
    if (signatures.every((signature) => usedSignatures.has(signature))) {
      failure = 'Visual critique repeated the same repair commands without converging';
      break;
    }
    signatures.forEach((signature) => usedSignatures.add(signature));
    const dryRun = working.transaction(`Visual critique dry-run round ${round}`, commands, true);
    if (!dryRun.ok) {
      failure = `Visual critique dry-run failed: ${dryRun.error ?? 'unknown transaction failure'}`;
      break;
    }
    const applied = working.transaction(`Visual critique repair round ${round}`, commands);
    if (!applied.ok) {
      failure = `Visual critique repair failed: ${applied.error ?? 'unknown transaction failure'}`;
      break;
    }
    appliedCommands.push(...commands);
    previousFindings = analysis.critique.findings;
  }

  return {
    ok: false,
    provider: provider.id,
    document: original,
    changed: false,
    rolledBack: true,
    rounds: attempts.length,
    maxRounds,
    attempts,
    appliedCommands,
    finalAnalysis,
    error: failure,
  };
}
