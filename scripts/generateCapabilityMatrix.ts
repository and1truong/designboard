import { writeFile } from 'node:fs/promises';
import { renderCapabilityMatrix } from '../src/editor/core/capabilityMatrix';

await writeFile('CAPABILITY_MATRIX.md', renderCapabilityMatrix(), 'utf8');
console.log('Wrote CAPABILITY_MATRIX.md');
