import { describe, expect, it } from 'vitest';
import {
  createEmptyWorkbenchDocument,
  createWorkbenchController,
  panelWidgetZoneId,
  selectActiveLayout,
  selectVisibleWidgetsByZone,
  serializeWorkbenchParameterSource,
  type WorkbenchParameterSource
} from '../../workbench';
import {
  AXIS_CUSTOM_PANEL_TYPE,
  AXIS_PARAMETER_SOURCE_EDGE_DROP_ACTION,
  AXIS_PIN_SELECTED_PARAMETERS_ACTION,
  createAxisParameterSourceEdgeDropAction,
  createAxisPinSelectedParametersAction
} from '../axisParameterActions';
import { AXIS_PARAM_CONTROL_BINDING } from '../axisWorkbenchBindings';
import { pinActionArgs } from '../../blockEditor/pinDrag';

const source = (id: string, label: string): WorkbenchParameterSource => ({
  id,
  label,
  preferredWidgetType: 'axis.paramControl',
  binding: {
    kind: AXIS_PARAM_CONTROL_BINDING,
    version: 1,
    target: {
      effectId: 10,
      paramId: Number(id),
      block: 'Amp 1',
      param: label,
      label
    }
  }
});

/** The widgets a panel currently holds (its own zone). */
const panelWidgets = (doc: ReturnType<typeof createEmptyWorkbenchDocument>, panelId: string) => selectVisibleWidgetsByZone(doc, panelWidgetZoneId(panelId));

describe('Axis parameter Workbench actions', () => {
  it('pins selected parameter sources into a custom panel through reducer commands', async () => {
    const controller = createWorkbenchController(createEmptyWorkbenchDocument({ profileId: 'profile.test', layoutId: 'layout.test' }));
    const action = createAxisPinSelectedParametersAction(() => [source('1', 'Gain'), source('2', 'Level')]);

    expect(action.id).toBe(AXIS_PIN_SELECTED_PARAMETERS_ACTION);
    await action.run({ controller, source: 'menu' });

    const layout = selectActiveLayout(controller.document)!;
    const panel = Object.values(layout.panels).find((item) => item.type === 'axis.customPanel');
    const widgets = Object.values(layout.widgets);

    expect(panel?.title).toBe('Quick Controls');
    expect(panel ? layout.zones[`panel:${panel.id}`] : undefined).toBeDefined();
    expect(widgets.map((widget) => widget.type)).toEqual(['axis.paramControl', 'axis.paramControl']);
    expect(widgets.map((widget) => widget.binding?.target.paramId)).toEqual([1, 2]);
  });

  it('a plain pin (pinActionArgs, no title) collects; a named pin keeps its own panel', async () => {
    const controller = createWorkbenchController(createEmptyWorkbenchDocument({ profileId: 'profile.test', layoutId: 'layout.test' }));
    const action = createAxisPinSelectedParametersAction(() => [source('1', 'Gain'), source('2', 'Level'), source('3', 'Bass')]);

    // the two plain pins the Block Editor sends (no title): ONE Quick Controls panel
    await action.run({ controller, source: 'menu', args: pinActionArgs({ id: 1 }) });
    await action.run({ controller, source: 'menu', args: pinActionArgs({ id: 2 }) });
    let layout = selectActiveLayout(controller.document)!;
    const custom = () => Object.values(layout.panels).filter((item) => item.type === AXIS_CUSTOM_PANEL_TYPE);
    expect(custom().map((panel) => panel.title)).toEqual(['Quick Controls']);
    expect(Object.values(layout.widgets).map((widget) => widget.binding?.target.paramId)).toEqual([1, 2]);

    // the pin-page path builds its own titled args: a panel of its own
    await action.run({ controller, source: 'host', args: { paramIds: [3], title: 'Amp \u00b7 Speaker' } });
    layout = selectActiveLayout(controller.document)!;
    expect(custom().map((panel) => panel.title).sort()).toEqual(['Amp \u00b7 Speaker', 'Quick Controls']);
  });

  it('a panelId target appends to that live panel (no title needed, no new panel)', async () => {
    const controller = createWorkbenchController(createEmptyWorkbenchDocument({ profileId: 'profile.test', layoutId: 'layout.test' }));
    const action = createAxisPinSelectedParametersAction(() => [source('1', 'Gain'), source('2', 'Level')]);
    await action.run({ controller, source: 'menu', args: pinActionArgs({ id: 1 }) });
    const panelId = Object.values(selectActiveLayout(controller.document)!.panels).find((item) => item.type === AXIS_CUSTOM_PANEL_TYPE)!.id;
    await action.run({ controller, source: 'menu', args: pinActionArgs({ id: 2 }, { panelId }) });
    const layout = selectActiveLayout(controller.document)!;
    expect(Object.values(layout.panels).filter((item) => item.type === AXIS_CUSTOM_PANEL_TYPE)).toHaveLength(1);
    expect(Object.values(layout.widgets).map((widget) => widget.binding?.target.paramId)).toEqual([1, 2]);
  });

  it('a plain pin finds Quick Controls by title, even beside a foreign custom panel', async () => {
    const controller = createWorkbenchController(createEmptyWorkbenchDocument({ profileId: 'profile.test', layoutId: 'layout.test' }));
    const pin = createAxisPinSelectedParametersAction(() => [source('1', 'Gain'), source('2', 'Level')]);
    // a foreign custom panel with one widget of its own
    await createAxisParameterSourceEdgeDropAction().run({
      controller,
      source: 'host',
      args: { source: serializeWorkbenchParameterSource(source('3', 'Bass')), region: 'left', title: 'My panel' }
    });
    // the plain pins collect into Quick Controls (created once), never into the foreign panel
    await pin.run({ controller, source: 'menu', args: pinActionArgs({ id: 1 }) });
    await pin.run({ controller, source: 'menu', args: pinActionArgs({ id: 2 }) });
    const layout = selectActiveLayout(controller.document)!;
    const customs = Object.values(layout.panels).filter((item) => item.type === AXIS_CUSTOM_PANEL_TYPE);
    expect(customs.map((panel) => panel.title).sort()).toEqual(['My panel', 'Quick Controls']);
    const byTitle = (title: string) => customs.find((panel) => panel.title === title)!;
    expect(panelWidgets(controller.document, byTitle('Quick Controls').id).map((widget) => widget.binding?.target.paramId)).toEqual([1, 2]);
    expect(panelWidgets(controller.document, byTitle('My panel').id).map((widget) => widget.binding?.target.paramId)).toEqual([3]);
  });

  it('a plain pin with only a foreign panel creates Quick Controls and leaves the foreign one alone', async () => {
    const controller = createWorkbenchController(createEmptyWorkbenchDocument({ profileId: 'profile.test', layoutId: 'layout.test' }));
    const pin = createAxisPinSelectedParametersAction(() => [source('1', 'Gain')]);
    await createAxisParameterSourceEdgeDropAction().run({
      controller,
      source: 'host',
      args: { source: serializeWorkbenchParameterSource(source('3', 'Bass')), region: 'right', title: 'My panel' }
    });
    await pin.run({ controller, source: 'menu', args: pinActionArgs({ id: 1 }) });
    const layout = selectActiveLayout(controller.document)!;
    const customs = Object.values(layout.panels).filter((item) => item.type === AXIS_CUSTOM_PANEL_TYPE);
    expect(customs.map((panel) => panel.title).sort()).toEqual(['My panel', 'Quick Controls']);
    expect(panelWidgets(controller.document, customs.find((panel) => panel.title === 'My panel')!.id)).toHaveLength(1);
    expect(panelWidgets(controller.document, customs.find((panel) => panel.title === 'Quick Controls')!.id)).toHaveLength(1);
  });

  it('collects a second pin into the existing panel — never a panel per knob', async () => {
    const controller = createWorkbenchController(createEmptyWorkbenchDocument({ profileId: 'profile.test', layoutId: 'layout.test' }));
    const action = createAxisPinSelectedParametersAction(() => [source('4', 'Drive')]);

    await action.run({ controller, source: 'menu' });
    await action.run({ controller, source: 'menu' });

    const layout = selectActiveLayout(controller.document)!;
    expect(Object.values(layout.panels).filter((item) => item.type === AXIS_CUSTOM_PANEL_TYPE)).toHaveLength(1);
    expect(Object.values(layout.widgets).map((widget) => widget.binding?.target.paramId)).toEqual([4, 4]);
  });

  it('supports action args for title and source limit', async () => {
    const controller = createWorkbenchController(createEmptyWorkbenchDocument({ profileId: 'profile.test', layoutId: 'layout.test' }));
    const action = createAxisPinSelectedParametersAction(() => [source('1', 'Gain'), source('2', 'Level')]);

    await action.run({ controller, source: 'menu', args: { title: 'Quick Pin', limit: 1 } });

    const layout = selectActiveLayout(controller.document)!;
    const panel = Object.values(layout.panels).find((item) => item.type === 'axis.customPanel');

    expect(panel?.title).toBe('Quick Pin');
    expect(Object.values(layout.widgets)).toHaveLength(1);
  });

  it('pins a specific parameter source by paramId', async () => {
    const controller = createWorkbenchController(createEmptyWorkbenchDocument({ profileId: 'profile.test', layoutId: 'layout.test' }));
    const action = createAxisPinSelectedParametersAction(() => [source('1', 'Gain'), source('2', 'Level')]);

    await action.run({ controller, source: 'host', args: { paramId: 2 } });

    const widgets = Object.values(selectActiveLayout(controller.document)!.widgets);
    expect(widgets.map((widget) => widget.binding?.target.paramId)).toEqual([2]);
    expect(widgets[0]?.state?.label).toBe('Level');
  });

  it('pins multiple parameter sources in requested paramId order', async () => {
    const controller = createWorkbenchController(createEmptyWorkbenchDocument({ profileId: 'profile.test', layoutId: 'layout.test' }));
    const action = createAxisPinSelectedParametersAction(() => [source('1', 'Gain'), source('2', 'Level'), source('3', 'Bass')]);

    await action.run({ controller, source: 'host', args: { paramIds: [3, 1] } });

    expect(Object.values(selectActiveLayout(controller.document)!.widgets).map((widget) => widget.binding?.target.paramId)).toEqual([3, 1]);
  });

  it('does nothing when no parameter source is available', async () => {
    const controller = createWorkbenchController(createEmptyWorkbenchDocument({ profileId: 'profile.test', layoutId: 'layout.test' }));
    const action = createAxisPinSelectedParametersAction(() => []);

    await action.run({ controller, source: 'menu' });

    expect(Object.values(selectActiveLayout(controller.document)!.panels)).toHaveLength(0);
  });

  it('creates an Axis custom panel from a serialized parameter edge drop', async () => {
    const controller = createWorkbenchController(createEmptyWorkbenchDocument({ profileId: 'profile.test', layoutId: 'layout.test' }));
    const action = createAxisParameterSourceEdgeDropAction();

    expect(action.id).toBe(AXIS_PARAMETER_SOURCE_EDGE_DROP_ACTION);
    await action.run({
      controller,
      source: 'host',
      args: {
        source: serializeWorkbenchParameterSource(source('7', 'Treble')),
        region: 'left'
      }
    });

    const layout = selectActiveLayout(controller.document)!;
    const panel = Object.values(layout.panels).find((item) => item.type === 'axis.customPanel');
    const widgets = Object.values(layout.widgets);

    expect(layout.pages[layout.activePageId].dock.root.left?.kind).toBe('tabs');
    // No tab-per-param: a fresh collect panel gets the generic "Controls" name.
    expect(panel?.title).toBe('Quick Controls');
    expect(widgets).toHaveLength(1);
    expect(widgets[0]?.binding?.target.paramId).toBe(7);
  });

  it('collects a second edge drop into the existing controls panel in the same region', async () => {
    const controller = createWorkbenchController(createEmptyWorkbenchDocument({ profileId: 'profile.test', layoutId: 'layout.test' }));
    const action = createAxisParameterSourceEdgeDropAction();

    await action.run({ controller, source: 'host', args: { source: serializeWorkbenchParameterSource(source('7', 'Treble')), region: 'left' } });
    await action.run({ controller, source: 'host', args: { source: serializeWorkbenchParameterSource(source('8', 'Bass')), region: 'left' } });

    const layout = selectActiveLayout(controller.document)!;
    // one panel, two collected controls — not a second tab
    expect(Object.values(layout.panels).filter((p) => p.type === AXIS_CUSTOM_PANEL_TYPE)).toHaveLength(1);
    expect(Object.values(layout.widgets).map((w) => w.binding?.target.paramId).sort()).toEqual([7, 8]);
  });

  it('makes a NEW Controls tab when a control is dropped on a tab bar (T21 directive #2)', async () => {
    const controller = createWorkbenchController(createEmptyWorkbenchDocument({ profileId: 'profile.test', layoutId: 'layout.test' }));
    const action = createAxisParameterSourceEdgeDropAction();

    // Seed a Controls panel in the left region so a tab stack (with an id) exists.
    await action.run({ controller, source: 'host', args: { source: serializeWorkbenchParameterSource(source('7', 'Treble')), region: 'left' } });
    const leftNode = selectActiveLayout(controller.document)!.pages[selectActiveLayout(controller.document)!.activePageId].dock.root.left;
    expect(leftNode?.kind).toBe('tabs');
    const tabStackId = leftNode && leftNode.kind === 'tabs' ? leftNode.id : '';
    const firstPanelId = leftNode && leftNode.kind === 'tabs' ? leftNode.panelIds[0] : '';

    // Dropping onto that stack's tab bar creates a SECOND custom panel as a new
    // tab at the requested index — not a collect into the first panel.
    await action.run({
      controller,
      source: 'host',
      args: { source: serializeWorkbenchParameterSource(source('8', 'Bass')), region: 'left', tabStackId, index: 0 }
    });

    const layout = selectActiveLayout(controller.document)!;
    expect(Object.values(layout.panels).filter((p) => p.type === AXIS_CUSTOM_PANEL_TYPE)).toHaveLength(2);
    const stack = layout.pages[layout.activePageId].dock.root.left;
    expect(stack?.kind).toBe('tabs');
    if (stack?.kind === 'tabs') {
      expect(stack.panelIds).toHaveLength(2);
      // Inserted at index 0 → the new tab precedes the original.
      expect(stack.panelIds[1]).toBe(firstPanelId);
      expect(stack.activePanelId).toBe(stack.panelIds[0]);
    }
  });

  it('ignores malformed serialized parameter edge drops', async () => {
    const controller = createWorkbenchController(createEmptyWorkbenchDocument({ profileId: 'profile.test', layoutId: 'layout.test' }));
    const action = createAxisParameterSourceEdgeDropAction();

    await action.run({ controller, source: 'host', args: { source: '{ nope', region: 'left' } });

    expect(Object.values(selectActiveLayout(controller.document)!.panels)).toHaveLength(0);
  });
});
