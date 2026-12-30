(() => {
  'use strict';

  // Placeholder plugin: the page renderer comes next. It draws only from data.geo (see engine.js).
  const canvas = document.getElementById('bpmn-canvas');

  registerDiagramPlugin({
    id: 'bpmn',
    defaultTitle: 'BPMN Diagram',
    contentEl: canvas,
    report: { node: '.bpmn-node', label: '.edge-label', labelText: '.edge-label-text', nodeText: '.bpmn-node-title' },
    render() {},
    tidy() {},
    isBackground: (el) => el === canvas,
    clearSelection() {},
    cancelInteraction: () => false,
    deleteSelection() {},
    hasSelection: () => false,
    selectInRect() {},
    selectAll() {},
    searchItems: () => [],
  });
})();
