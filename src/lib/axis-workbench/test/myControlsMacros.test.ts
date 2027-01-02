import { describe, expect, it } from 'vitest';
import { createEmptyWorkbenchDocument, createWorkbenchController, selectVisibleWidgetsByZone, type WorkbenchController } from '../../workbench';
import { axisMacroPlaceOptions, axisPlaceMacroCommands, axisPlacedMacroIds, axisWidgetMacroId } from '../myControlsMacros';
import { AXIS_MY_CONTROLS_ZONE } from '../myControlsPanel';
import { axisMyControlsSectionRemovalIds, axisSectionHeaderLabel, createAxisSectionHeaderWidget } from '../myControlsSections';

/** Gain | # Amp: Master | divider: Room | # Empty */
function seeded() {
  const controller = createWorkbenchController(createEmptyWorkbenchDocument({ profileId: 'profile.test', layoutId: 'layout.test' }));
  const control = (id: string, block: string) => ({ id, type: 'axis.paramControl', zone: AXIS_MY_CONTROLS_ZONE, order: 0, size: 'default' as const, state: { label: id, block } });
  const header = (id: string, label: string) => ({ ...createAxisSectionHeaderWidget(label), id });
  [control('Gain', 'Amp 1'), header('h.amp', 'Amp'), control('Master', 'Amp 1'), header('h.div', ''), control('Room', 'Cab 1'), header('h.empty', 'Empty')]
    .forEach((widget, index) => controller.dispatch({ type: 'widget.add', widget, zone: AXIS_MY_CONTROLS_ZONE, index }));
  return controller;
}
const place = (c: WorkbenchController, id: string, where: string) => c.dispatchMany(axisPlaceMacroCommands(c.document, id, where));
const order = (c: WorkbenchController) =>
  selectVisibleWidgetsByZone(c.document, AXIS_MY_CONTROLS_ZONE).map((w) => axisWidgetMacroId(w) ?? (w.id.startsWith('h.') ? `# ${axisSectionHeaderLabel(w) || '-'}` : w.id));

describe('placing a macro', () => {
  it.each([
    ['start', ['M', 'Gain', '# Amp', 'Master', '# -', 'Room', '# Empty']],
    ['section:h.amp', ['Gain', '# Amp', 'Master', 'M', '# -', 'Room', '# Empty']],
    ['section:h.div', ['Gain', '# Amp', 'Master', '# -', 'Room', 'M', '# Empty']],
    ['after:Gain', ['Gain', 'M', '# Amp', 'Master', '# -', 'Room', '# Empty']],
    ['end', ['Gain', '# Amp', 'Master', '# -', 'Room', '# Empty', 'M']],
    ['section:gone', ['Gain', '# Amp', 'Master', '# -', 'Room', '# Empty', 'M']]
  ])('puts it at %s, from the strip and from anywhere else', (where, expected) => {
    for (const from of ['strip', 'start', 'end']) {
      const c = seeded();
      place(c, 'M', from);
      place(c, 'M', where);
      expect(order(c)).toEqual(expected);
    }
  });

  it('goes back to the strip when removed, and can be placed again', () => {
    const c = seeded();
    place(c, 'M', 'section:h.amp');
    expect([...axisPlacedMacroIds(c.document)]).toEqual(['M']);
    c.dispatch({ type: 'widget.hide', widgetIds: axisMyControlsSectionRemovalIds(c.document, 'h.amp') });
    expect(axisPlacedMacroIds(c.document).size).toBe(0);
    place(c, 'M', 'after:Room');
    expect(order(c)).toEqual(['Gain', '# -', 'Room', 'M', '# Empty']);
    place(c, 'M', 'strip');
    expect(axisPlacedMacroIds(c.document).size).toBe(0);
    expect(axisPlaceMacroCommands(c.document, 'M', 'strip')).toEqual([]);
  });
});

it('offers every section, divider and item except the macro itself', () => {
  const c = seeded();
  place(c, 'M', 'section:h.amp');
  place(c, 'N', 'start');
  const names: Record<string, string> = { M: 'My usual', N: 'Dry' };
  const { sections, after } = axisMacroPlaceOptions(c.document, 'M', (id) => names[id]);
  expect(sections.map((o) => o.label)).toEqual(['Amp', 'Divider above Room (Cab 1)', 'Empty']);
  expect(after.map((o) => o.label)).toEqual(['Dry (macro)', 'Gain (Amp 1)', 'Master (Amp 1)', 'Room (Cab 1)']);
});
