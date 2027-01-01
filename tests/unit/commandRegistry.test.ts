import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { COMMAND_REGISTRY, validatePayloadForCommand } from '../../src/editor/core/commandRegistry';
import { renderCapabilityMatrix } from '../../src/editor/core/capabilityMatrix';
import { EditorCore } from '../../src/editor/core/EditorCore';
import { createEmptyDocument } from '../../src/editor/models/document';

describe('machine-readable command registry', () => {
  it('is complete, synchronized with the core switch, and machine-readable', () => {
    const source = readFileSync('src/editor/core/EditorCore.ts', 'utf8');
    const switchCommands = [...new Set([...source.matchAll(/case '([^']+)'/g)].map((match) => match[1]))];
    expect(COMMAND_REGISTRY).toHaveLength(79);
    expect(new Set(COMMAND_REGISTRY.map((definition) => definition.type))).toEqual(new Set(switchCommands));

    for (const definition of COMMAND_REGISTRY) {
      expect(definition.description.length).toBeGreaterThan(12);
      expect(definition.payloadSchema).toBeTruthy();
      if (Array.isArray(definition.payloadJsonSchema.anyOf)) {
        expect((definition.payloadJsonSchema.anyOf as Record<string, unknown>[]).every((variant) => variant.type === 'object')).toBe(true);
      } else {
        expect(definition.payloadJsonSchema).toMatchObject({ type: 'object' });
      }
      expect(definition.examplePayload ? definition.payloadSchema.safeParse(definition.examplePayload).success : true).toBe(true);
      for (const evidence of [...definition.testEvidence, definition.surfaces.gui.evidence, definition.surfaces.sdk.evidence, definition.surfaces.cli.evidence, definition.surfaces.mcp.evidence]) {
        expect(existsSync(evidence), evidence).toBe(true);
      }
      for (const surface of [definition.surfaces.gui, definition.surfaces.sdk, definition.surfaces.cli, definition.surfaces.mcp]) {
        expect.soft(surface.evidencePattern, `${definition.type} ${surface.evidence} needs a CI-checkable mapping pattern`).toBeTruthy();
        expect.soft(readFileSync(surface.evidence, 'utf8'), `${definition.type} mapping missing in ${surface.evidence}`).toMatch(new RegExp(surface.evidencePattern ?? 'a^'));
      }
    }
  });

  it('validates payloads before mutating and returns structured validation errors', () => {
    expect(validatePayloadForCommand('document.resize', { width: '1080' })).toContain('Invalid command payload');
    const core = new EditorCore(createEmptyDocument(900, 600, 'Registry validation'));
    const before = core.getDocument();
    const result = core.execute({ type: 'document.resize', payload: { width: '1080' } });
    expect(result).toMatchObject({ ok: false, errorCode: 'INVALID_COMMAND_PAYLOAD' });
    expect(core.getDocument()).toEqual(before);

    const transaction = core.transaction('Invalid registry payload', [
      { type: 'element.create', payload: { id: 'valid', type: 'rectangle' } },
      { type: 'document.resize', payload: { width: '1080' } },
    ]);
    expect(transaction).toMatchObject({ ok: false, errorCode: 'INVALID_COMMAND_PAYLOAD', failedCommandIndex: 1 });
    expect(core.getDocument()).toEqual(before);
  });

  it('describes image editing defaults as optional in the machine input schema', () => {
    const create = COMMAND_REGISTRY.find((definition) => definition.type === 'element.create');
    const properties = create?.payloadJsonSchema.properties as Record<string, any>;
    expect(properties.panX).toMatchObject({ type: 'number' });
    expect(properties.panY).toMatchObject({ type: 'number' });
    expect(properties.mask.oneOf[0].required).toEqual(['type']);
    expect(properties.adjustments.required).toBeUndefined();
    expect(properties.adjustments.properties.brightness).toMatchObject({ minimum: -1, maximum: 1 });
  });


  it('exposes stricter transform operation requirements in generated JSON schemas', () => {
    const move = COMMAND_REGISTRY.find((definition) => definition.type === 'transform.move');
    expect(move?.payloadJsonSchema.anyOf).toEqual(expect.arrayContaining([
      expect.objectContaining({ required: expect.arrayContaining(['id', 'x']) }),
      expect.objectContaining({ required: expect.arrayContaining(['id', 'y']) }),
    ]));
    const align = COMMAND_REGISTRY.find((definition) => definition.type === 'layout.align');
    const properties = align?.payloadJsonSchema.properties as Record<string, any>;
    expect(properties.axis.enum).toEqual(properties.edge.enum);
  });

  it('keeps the generated capability matrix fresh', () => {
    expect(readFileSync('CAPABILITY_MATRIX.md', 'utf8')).toBe(renderCapabilityMatrix());
  });
});
