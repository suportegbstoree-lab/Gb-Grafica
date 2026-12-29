import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newFreePdfProject, fillFreePdfPages, newFreePdfText, validateFreePdfProject } from './freePdf.js';
import { joinManualWorkstations, splitManualWorkstations } from './manualWorkstations.js';

test('estações separam pares legados, preservam páginas adicionais e mantêm divisão ao reabrir', () => {
  const input = newFreePdfProject(), project = fillFreePdfPages(input, input, 5);
  const units = splitManualWorkstations(project, 2);
  assert.deepEqual(units.map(unit => unit.pages.length), [2, 3]);
  const expanded = fillFreePdfPages(units[0], units[0], 3);
  const result = joinManualWorkstations([expanded, units[1]]);
  assert.deepEqual(result.manualUnitPages, [3, 3]);
  validateFreePdfProject(result);
  assert.deepEqual(splitManualWorkstations(result, 2).map(unit => unit.pages.map(page => page.id)), [expanded.pages.map(page => page.id), units[1].pages.map(page => page.id)]);
  assert.throws(() => joinManualWorkstations([{ ...units[0], pages: units[0].pages.slice(0, 1) }, units[1]]), /capa e contracapa/);
});
test('mesmo projeto aberto em duas estações ganha IDs únicos sem alterar as artes', () => {
  const initial = newFreePdfProject();
  const project = fillFreePdfPages(initial, initial, 2);
  project.pages[0].layers.push(newFreePdfText(project.pages[0], 1));
  const result = validateFreePdfProject(joinManualWorkstations([project, project]));
  assert.equal(new Set(result.pages.map(page => page.id)).size, 4);
  assert.notEqual(result.pages[0].layers[0].id, result.pages[2].layers[0].id);
  assert.equal(result.pages[0].layers[0].name, result.pages[2].layers[0].name);
});
